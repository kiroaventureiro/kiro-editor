/** Compare word error on a reference recording; punctuation and accents are ignored. */
import { chromium } from "playwright";
import { readdir } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
const fixture = process.env.KIRO_SPEECH_FIXTURE, reference = process.env.KIRO_SPEECH_REFERENCE;
if (!fixture || !reference) throw new Error("Set KIRO_SPEECH_FIXTURE and the exact KIRO_SPEECH_REFERENCE before running.");
const modelDir = process.env.KIRO_SPEECH_MODEL_DIR;
const port = process.env.KIRO_SPEECH_PORT ?? "4188";
const url = `http://127.0.0.1:${port}`;
const worker = (await readdir("dist/assets")).find(x => /^transcription\.worker-.*\.js$/.test(x));
if (!worker) throw new Error("Run npm run build first.");
const raw = execFileSync("ffmpeg", ["-v","error","-i",fixture,"-ac","1","-ar","16000","-f","f32le","pipe:1"], { maxBuffer: 16 * 1024 * 1024 }).toString("base64");
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", port, "--strictPort"]);
const words = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
const edits = (a,b) => {
  let row = Array.from({ length: b.length + 1 }, (_,i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i+1];
    for (let j = 0; j < b.length; j++) next.push(Math.min(row[j] + Number(a[i] !== b[j]), row[j+1]+1, next[j]+1));
    row = next;
  }
  return row[b.length];
};
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  browser = await chromium.launch({ ...(process.env.KIRO_BROWSER_PATH ? { executablePath: process.env.KIRO_BROWSER_PATH } : {}) });
  const page = await browser.newPage();
  if (modelDir) await page.context().route("https://huggingface.co/onnx-community/whisper-*/resolve/**", async route => {
    const [, , model, , , ...segments] = new URL(route.request().url()).pathname.split("/");
    const file = segments.join("/");
    await route.fulfill({ path: join(modelDir, model, file), headers: {
      "access-control-allow-origin": "*", "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream",
    } });
  });
  await page.goto(url);
  for (const quality of ["fast", "accurate"]) {
    const chunks = await page.evaluate(({ worker, raw, quality }) => new Promise((resolve, reject) => {
      const w = new Worker(`/assets/${worker}`, { type: "module" });
      const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
      const pcm = new Float32Array(bytes.buffer);
      const done = () => { clearTimeout(timer); w.terminate(); };
      const timer = setTimeout(() => { done(); reject(new Error("Worker timed out")); }, 120000);
      w.onerror = e => { done(); reject(new Error(e.message)); };
      w.onmessage = ({ data }) => {
        if (data.status === "done") { done(); resolve(data.chunks); }
        if (data.status === "error") { done(); reject(new Error(`Worker failed during ${data.stage}`)); }
      };
      w.postMessage({ pcm, quality }, [pcm.buffer]);
    }), { worker, raw, quality });
    const transcript = chunks.map(c => c.text).join(" ").trim();
    const referenceWords = words(reference);
    const wordErrors = edits(referenceWords, words(transcript));
    console.log(quality, { transcript, wordErrors, referenceWords: referenceWords.length, wer: wordErrors / referenceWords.length });
  }
} finally {
  await browser?.close();
  server.kill();
}
