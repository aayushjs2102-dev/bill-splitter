# Bill Splitter

Mobile-friendly bill splitter with bill-photo scanning. Split math is in whole paise; shares round once at the end and sum exactly to the total.

## Dev

```bash
npm install
npm run dev
```

Open the Local URL on your laptop, or the Network URL on your phone (same Wi-Fi).

For scanning in dev, see **Local Ollama** below.

## Tests

```bash
npm test
```

---

## Deploying for free (Vercel + OpenRouter)

End result: a public HTTPS URL you can open on any device, with scanning powered by an open-weight vision model served by OpenRouter — all on free tiers.

### 1. Get a free OpenRouter API key

1. Sign up at **https://openrouter.ai** (no credit card for free models).
2. Create a key at **https://openrouter.ai/keys**.
3. Copy it — you'll paste it into Vercel in step 3.

### 2. Push the code to GitHub

```bash
git init
git add -A
git commit -m "Initial commit"
# create a new empty repo on github.com, then:
git remote add origin git@github.com:<you>/bill-splitter.git
git branch -M main
git push -u origin main
```

### 3. Deploy on Vercel

1. Go to **https://vercel.com/new** and import the GitHub repo.
2. Framework preset: **Vite** (auto-detected).
3. Under **Environment Variables**, add:
   - `OPENROUTER_API_KEY` = (the key from step 1)
   - `OPENROUTER_MODEL` = `meta-llama/llama-3.2-11b-vision-instruct:free` *(optional; this is the default)*
4. Click **Deploy**. You'll get a URL like `https://bill-splitter-xxx.vercel.app`.

That's it — open the URL on your phone and Scan bill will work from anywhere.

### Switching the model

Any free vision model from [OpenRouter](https://openrouter.ai/models?modality=text%2Bimage) works — set `OPENROUTER_MODEL` in Vercel to its ID (e.g. `qwen/qwen-2.5-vl-72b-instruct:free` if available). Prompt and parser stay the same.

---

## Local Ollama (optional, for dev without using OpenRouter quota)

The dev server implements `/api/scan` by forwarding to a locally-running Ollama + Qwen2.5-VL. Nothing leaves your machine.

```bash
brew install ollama             # or download the .dmg from ollama.com
brew services start ollama      # starts on http://localhost:11434
ollama pull qwen2.5vl:7b        # ~6 GB, one-time download
```

Then `npm run dev` and the Scan bill button will use the local model. No API key needed.

---

## Files

- `src/split.js` + `split.test.js` — pure split logic, paise-based, largest-remainder rounding.
- `src/ocr.js` + `ocr.test.js` — client-side image resize, POST to `/api/scan`, parse JSON response.
- `src/ocr-prompt.js` — the bill-parsing prompt (shared by dev and prod).
- `src/main.js`, `style.css`, `icons.js`, `index.html` — UI.
- `api/scan.js` — Vercel serverless function (OpenRouter).
- `vite.config.js` — dev middleware that mirrors `/api/scan` using local Ollama.
