// Vercel serverless function. POST /api/scan with { imageBase64, mimeType }.
// Calls OpenRouter with a free open-weight vision model and returns { content }.
// Client parses the JSON content with parseOcrResponse().

import { BILL_PROMPT } from "../src/ocr-prompt.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

// Fallback chain. Free-tier models get rate-limited or temporarily lose
// their upstream provider; if the first one fails with a transient error,
// we automatically try the next. Override by setting OPENROUTER_MODELS
// (comma-separated) or OPENROUTER_MODEL (single) in env.
const DEFAULT_MODELS = [
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
  "particle-ai/particle-1:free",
  "nvidia/nemotron-3.5-super-vl:free",
];

// HTTP statuses we treat as "try next model" rather than hard failure.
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

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "OPENROUTER_API_KEY not configured on server" });
  }

  const models = modelList();
  const dataUrl = `data:${mimeType || "image/jpeg"};base64,${imageBase64}`;
  const referer = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "https://bill-splitter.local";

  const attempts = [];
  for (const model of models) {
    const result = await callModel({ apiKey, model, dataUrl, referer });
    if (result.ok) {
      return res.status(200).json({ content: result.content, modelUsed: model });
    }
    attempts.push(`${model} → ${result.status} ${result.snippet}`);
    if (!result.transient) break; // non-transient (e.g. 400 bad request) — stop.
  }

  return res.status(502).json({
    error: `All models failed. Tried:\n${attempts.join("\n")}`,
  });
}

function modelList() {
  const multi = process.env.OPENROUTER_MODELS;
  if (multi) {
    return multi.split(",").map((s) => s.trim()).filter(Boolean);
  }
  const single = process.env.OPENROUTER_MODEL;
  if (single) return [single.trim()];
  return DEFAULT_MODELS;
}

async function callModel({ apiKey, model, dataUrl, referer }) {
  let resp;
  try {
    resp = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": referer,
        "X-Title": "Bill Splitter",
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
  // OpenRouter sometimes returns 200 with an error payload for free-tier models.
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

// Raise the body size limit so phone photos fit, and give the function
// enough headroom for the fallback chain (free-tier VLMs can be slow).
export const config = {
  api: { bodyParser: { sizeLimit: "4.5mb" } },
  maxDuration: 60,
};
