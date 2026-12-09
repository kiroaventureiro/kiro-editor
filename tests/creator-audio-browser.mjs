/**
 * Local fake microphone, audio preview, insertion and cleanup checks.
 * Run with node tests/creator-audio-browser.mjs (KIRO_BROWSER_PATH optional).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright";

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    sourcefile: "audio-harness.tsx",
    loader: "tsx",
    contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { CreatorAudio, type CreatorAudioItem } from "./src/components/CreatorAudio";
      const streamTracks: MediaStreamTrack[] = [];
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async opts => {
        const stream = await getMedia(opts);
        streamTracks.push(...stream.getTracks());
        return stream;
      };
      Object.assign(window, { streamTracks, inserted: [] });
      function Harness() {
        const [items, setItems] = useState<CreatorAudioItem[]>([]);
        return <CreatorAudio position={1.25} items={items} onChoosePosition={() => undefined}
          onRemove={id => setItems(list => list.filter(item => item.id !== id))}
          onImport={async (file, kind) => {
            const url = URL.createObjectURL(file);
            const audio = new Audio();
            try {
              await new Promise<void>((resolve, reject) => {
                audio.onloadedmetadata = () => resolve();
                audio.onerror = () => reject(new Error("Áudio inválido"));
                audio.src = url;
              });
              window.inserted.push({ kind, name: file.name, duration: audio.duration });
            } finally {
              URL.revokeObjectURL(url);
            }
            setItems(list => [...list, { id: String(list.length), name: file.name, kind, start: 1.25 }]);
          }} />;
      }
      createRoot(document.querySelector("#app")!).render(<Harness />);
    `,
  },
  outfile: "audio-harness.js", write: false, bundle: true, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
});
const files = Object.fromEntries(outputFiles.map(file => [file.path.split("/").at(-1), file.text]));
const server = createServer((req, res) => {
  if (req.url === "/audio-harness.js") res.writeHead(200, {"Content-Type": "text/javascript"}).end(files["audio-harness.js"]);
  else if (req.url === "/audio-harness.css") res.writeHead(200, {"Content-Type": "text/css"}).end(files["audio-harness.css"]);
  else res.writeHead(200, {"Content-Type": "text/html; charset=utf-8"}).end('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div><link rel="stylesheet" href="/audio-harness.css"><script defer src="/audio-harness.js"></script>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.KIRO_BROWSER_PATH,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  const page = await browser.newPage({ viewport: {width: 320, height: 620}, permissions: ["microphone"] });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByText("Efeitos sonoros", { exact: true }).click();
  await page.getByText("Destaques", { exact: true }).click();
  await page.getByRole("button", { name: "Ouvir Brilho" }).click();
  await page.getByRole("button", { name: "Parar Brilho" }).waitFor();
  await page.getByRole("button", { name: "Ouvir Brilho" }).waitFor();
  await page.getByRole("button", { name: "Inserir Brilho" }).click();
  await page.getByText("Brilho.wav", {exact: true}).waitFor();
  await page.getByRole("button", { name: "Remover Brilho.wav" }).click();
  assert.equal(await page.getByText("Brilho.wav", {exact: true}).count(), 0);
  await page.getByRole("button", { name: "Gravar narração" }).click();
  await page.getByRole("button", { name: "Parar gravação" }).waitFor();
  await page.waitForTimeout(650);
  await page.getByRole("button", { name: "Parar gravação" }).click();
  await page.getByRole("button", { name: "Ouvir gravação" }).waitFor();
  assert.deepEqual(await page.evaluate(() => streamTracks.map(track => track.readyState)), ["ended"]);
  await page.getByRole("button", { name: "Inserir narração" }).click();
  await page.getByText("Narração inserida em 1,25 s.", { exact: true }).waitFor();
  const inserted = await page.evaluate(() => window.inserted);
  assert.equal(inserted[0].kind, "efeito");
  assert.ok(Math.abs(inserted[0].duration - .62) < .01);
  assert.equal(inserted[1].kind, "narracao");
  assert.ok(inserted[1].duration >= .45 && inserted[1].duration < 4, JSON.stringify(inserted));
  assert.deepEqual(errors, []);
  console.log("Efeito local previsualizado e inserido; narração real gravada com microfone simulado e duração finita.", inserted);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
