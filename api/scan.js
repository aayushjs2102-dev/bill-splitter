// Vercel serverless function. POST /api/scan with { imageBase64, mimeType }.
// Calls OpenRouter with a free open-weight vision model and returns { content }.
// Client parses the JSON content with parseOcrResponse().

import { BILL_PROMPT } from "../src/ocr-prompt.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "meta-llama/llama-3.2-11b-vision-instruct:free";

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

  const model = process.env.OPENROUTER_MODEL || DEFAULT_MODEL;
  const dataUrl = `data:${mimeType || "image/jpeg"};base64,${imageBase64}`;
  const referer = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "https://bill-splitter.local";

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
    return res.status(502).json({ error: `OpenRouter unreachable: ${e.message}` });
  }

  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    return res.status(resp.status).json({ error: `OpenRouter ${resp.status}: ${txt.slice(0, 400)}` });
  }

  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content ?? "";
  return res.status(200).json({ content });
}

// Raise the body size limit so phone photos fit.
export const config = {
  api: { bodyParser: { sizeLimit: "4.5mb" } },
};
