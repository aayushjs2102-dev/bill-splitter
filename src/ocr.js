// Bill-photo OCR via a same-origin /api/scan endpoint.
// In production (Vercel): /api/scan calls OpenRouter with an open-weight VLM.
// In local dev: Vite middleware forwards /api/scan to the local Ollama server.
// The client is identical in both environments.

export const DEFAULT_ENDPOINT = "/api/scan";

// Max longest-edge pixels for the resized image sent to the model.
// Big phone photos (3–5 MB JPEG) get resized to ~400 KB, staying well under
// Vercel's 4.5 MB body limit.
const MAX_IMAGE_EDGE = 1600;
const JPEG_QUALITY = 0.85;

export async function imageFileToBase64(file) {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// Downsize + re-encode as JPEG. Honors EXIF orientation via createImageBitmap.
// Browser-only; tests inject their own encoder.
export async function prepareImageBrowser(file) {
  // Fall back to raw base64 if the file is already small enough to skip resizing.
  if (file.size < 600_000 && /^image\/(jpe?g|png|webp)$/i.test(file.type || "")) {
    const b64 = await imageFileToBase64(file);
    return { imageBase64: b64, mimeType: file.type || "image/jpeg" };
  }

  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
  );
  const b64 = await imageFileToBase64(blob);
  return { imageBase64: b64, mimeType: "image/jpeg" };
}

// Extracts the first {...} JSON object from arbitrary model output.
// Handles plain JSON, fenced code blocks, and prose-wrapped JSON.
export function parseOcrResponse(text) {
  if (!text || typeof text !== "string") throw new Error("Empty OCR response");

  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");

  try {
    return normalizeParsed(JSON.parse(cleaned));
  } catch {
    /* fall through */
  }

  const start = cleaned.indexOf("{");
  if (start === -1) throw new Error("No JSON object in OCR response");
  let depth = 0;
  for (let i = start; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        const candidate = cleaned.slice(start, i + 1);
        return normalizeParsed(JSON.parse(candidate));
      }
    }
  }
  throw new Error("Unbalanced JSON in OCR response");
}

function normalizeParsed(obj) {
  if (!obj || typeof obj !== "object") throw new Error("OCR JSON is not an object");
  const items = Array.isArray(obj.items) ? obj.items : [];
  const cleanItems = items
    .map((it) => ({
      name: String(it?.name ?? "").trim(),
      price: Number(it?.price) || 0,
    }))
    .filter((it) => it.name || it.price > 0);

  return {
    items: cleanItems,
    tax: Number(obj.tax) || 0,
    tip: Number(obj.tip) || 0,
    discount: Number(obj.discount) || 0,
    grandTotal: Number(obj.grand_total ?? obj.grandTotal) || 0,
  };
}

/**
 * Send an image to the scan service and return parsed bill data.
 * Throws on network failure, service error, or unparseable JSON.
 */
export async function scanBillImage(file, opts = {}) {
  const {
    endpoint = DEFAULT_ENDPOINT,
    signal,
    fetchImpl = fetch,
    encoder = prepareImageBrowser,
  } = opts;

  const { imageBase64, mimeType } = await encoder(file);

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageBase64, mimeType }),
      signal,
    });
  } catch (e) {
    throw new Error(`Can't reach the scan service (${e.message}).`);
  }

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Scan service returned ${res.status}: ${txt.slice(0, 300)}`);
  }

  const json = await res.json();
  const content = json?.content ?? "";
  return parseOcrResponse(content);
}
