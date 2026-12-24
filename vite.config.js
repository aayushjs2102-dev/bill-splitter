import { defineConfig } from "vite";
import { BILL_PROMPT } from "./src/ocr-prompt.js";

const OLLAMA_URL = "http://localhost:11434/api/chat";
const OLLAMA_MODEL = "qwen2.5vl:7b";

// Local dev plugin that mirrors the production Vercel /api/scan function,
// but forwards to the local Ollama server instead of OpenRouter. The client
// hits the same endpoint shape in both environments.
function localScanApi() {
  return {
    name: "local-scan-api",
    configureServer(server) {
      server.middlewares.use("/api/scan", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: "method not allowed" }));
          return;
        }

        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", async () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const { imageBase64 } = body;
            if (!imageBase64) {
              res.statusCode = 400;
              res.setHeader("content-type", "application/json");
              res.end(JSON.stringify({ error: "imageBase64 required" }));
              return;
            }

            const r = await fetch(OLLAMA_URL, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                model: OLLAMA_MODEL,
                stream: false,
                format: "json",
                messages: [
                  { role: "user", content: BILL_PROMPT, images: [imageBase64] },
                ],
                options: { temperature: 0 },
              }),
            });

            if (!r.ok) {
              const text = await r.text().catch(() => "");
              res.statusCode = r.status;
              res.setHeader("content-type", "application/json");
              res.end(JSON.stringify({ error: `Ollama ${r.status}: ${text}` }));
              return;
            }

            const data = await r.json();
            res.statusCode = 200;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ content: data?.message?.content ?? "" }));
          } catch (e) {
            res.statusCode = 500;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: e.message }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  server: { host: true },
  plugins: [localScanApi()],
});
