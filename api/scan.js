// Vercel serverless function. POST /api/scan with { imageBase64, mimeType }.
// Calls Groq (OpenAI-compatible) with an open-weight Llama vision model and
// returns { content }. Client parses the JSON content with parseOcrResponse().

import { BILL_PROMPT } from "../src/ocr-prompt.js";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

// Groq hosts open-weight Llama models with per-key rate limits (not a shared
// pool), so a free personal key is generally reliable. On transient errors
// we fall through to the next model in the chain.
const DEFAULT_MODELS = [
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "meta-llama/llama-4-maverick-17b-128e-instruct",
];

const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method not allowed" });
  }

  const { imageBase64, mimeType } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== "string") {
    return res.status(400).json({ error: "imageBase64 (string) required" });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GROQ_API_KEY not configured on server" });
  }

  const models = modelList();
  const dataUrl = `data:${mimeType || "image/jpeg"};base64,${imageBase64}`;

  const attempts = [];
  for (const model of models) {
    const result = await callModel({ apiKey, model, dataUrl });
    if (result.ok) {
      return res.status(200).json({ content: result.content, modelUsed: model });
    }
    attempts.push(`${model} → ${result.status} ${result.snippet}`);
    if (!result.transient) break;
  }

  return res.status(502).json({
    error: `All models failed. Tried:\n${attempts.join("\n")}`,
  });
}

function modelList() {
  const multi = process.env.GROQ_MODELS;
  if (multi) return multi.split(",").map((s) => s.trim()).filter(Boolean);
  const single = process.env.GROQ_MODEL;
  if (single) return [single.trim()];
  return DEFAULT_MODELS;
}

async function callModel({ apiKey, model, dataUrl }) {
  let resp;
  try {
    resp = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: BILL_PROMPT },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
    });
  } catch (e) {
    return { ok: false, transient: true, status: 0, snippet: `network: ${e.message}` };
  }

  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    return {
      ok: false,
      transient: TRANSIENT_STATUSES.has(resp.status),
      status: resp.status,
      snippet: txt.slice(0, 200),
    };
  }

  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content ?? "";
  if (!content && data?.error) {
    const errCode = data.error.code || data.error.status || 500;
    return {
      ok: false,
      transient: TRANSIENT_STATUSES.has(Number(errCode)),
      status: errCode,
      snippet: JSON.stringify(data.error).slice(0, 200),
    };
  }
  return { ok: true, content };
}

export const config = {
  api: { bodyParser: { sizeLimit: "4.5mb" } },
  maxDuration: 60,
};
