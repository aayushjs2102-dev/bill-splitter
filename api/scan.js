// Vercel serverless function. POST /api/scan with { imageBase64, mimeType }.
// Calls Google's Gemini API (free tier) and returns { content }.
// Client parses the JSON content with parseOcrResponse().

import { BILL_PROMPT } from "../src/ocr-prompt.js";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

// Gemini's free tier has per-key limits (not a shared pool), so a single key
// usually suffices. We keep a small fallback chain in case the primary model
// is briefly overloaded or you want to swap models via env.
const DEFAULT_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.1-flash",
  "gemini-2.0-flash",
];

// 404 included so "model not found / retired" falls through to the next model.
const TRANSIENT_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504]);

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method not allowed" });
  }

  const { imageBase64, mimeType } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== "string") {
    return res.status(400).json({ error: "imageBase64 (string) required" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY not configured on server" });
  }

  const models = modelList();
  const attempts = [];

  for (const model of models) {
    const result = await callGemini({ apiKey, model, imageBase64, mimeType });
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
  const multi = process.env.GEMINI_MODELS;
  if (multi) return multi.split(",").map((s) => s.trim()).filter(Boolean);
  const single = process.env.GEMINI_MODEL;
  if (single) return [single.trim()];
  return DEFAULT_MODELS;
}

async function callGemini({ apiKey, model, imageBase64, mimeType }) {
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [
      {
        parts: [
          { text: BILL_PROMPT },
          {
            inline_data: {
              mime_type: mimeType || "image/jpeg",
              data: imageBase64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
    },
  };

  let resp;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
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
  const content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "";
  if (!content && data?.error) {
    const code = data.error.code || 500;
    return {
      ok: false,
      transient: TRANSIENT_STATUSES.has(Number(code)),
      status: code,
      snippet: JSON.stringify(data.error).slice(0, 200),
    };
  }
  return { ok: true, content };
}

export const config = {
  api: { bodyParser: { sizeLimit: "4.5mb" } },
  maxDuration: 60,
};
