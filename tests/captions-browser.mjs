/** Optional real Portuguese-model test. Use a short spoken PT-BR video. */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

const fixture = process.env.KIRO_SPEECH_FIXTURE;
if (!fixture) throw new Error("Set KIRO_SPEECH_FIXTURE to a Portuguese video before running this test.");
const port = process.env.KIRO_SPEECH_PORT ?? "4178";
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", port, "--strictPort"]);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  browser = await chromium.launch({ headless: true,
    ...(process.env.KIRO_BROWSER_PATH ? { executablePath: process.env.KIRO_BROWSER_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const errors = [];
  page.on("worker", w => console.log("Worker:", w.url()));
  page.context().on("request", r => { if (r.url().includes("transcription") || r.url().includes("whisper") || r.url().includes(".wasm")) console.log("Request:", r.url()); });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", m => { if (m.type() === "error") console.log(m.text()); });
  page.on("requestfailed", r => console.log("Request failed:", r.url(), r.failure()));
  const models = process.env.KIRO_SPEECH_MODEL_DIR;
  if (models) await page.context().route("https://huggingface.co/onnx-community/whisper-*/**", async route => {
    const file = new URL(route.request().url()).pathname.split("/").slice(5).join("/");
    const model = new URL(route.request().url()).pathname.split("/")[2];
    const path = join(models, model, file);
    console.log("Model file:", file);
    await access(path);
    await route.fulfill({ path, headers: { "access-control-allow-origin": "*", "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream" } });
  });
  await page.goto(url);
  console.log("At: page");
  await page.getByLabel("Importar mídia", { exact: true }).setInputFiles(fixture);
  console.log("At: file");
  const step = page.locator("section.wizard-card:not(.wizard-hidden)");
  await step.getByRole("button", { name: "Continuar para Dividir vídeo" }).click();
  await step.getByRole("button", { name: "Continuar para Transições" }).click();
  await step.getByRole("button", { name: "Continuar para Velocidade" }).click();
  console.log("At: speed");
  await step.getByRole("button", { name: "Continuar para Volume" }).click();
  console.log("At: volume");
  await step.getByRole("button", { name: "Continuar para Áudio" }).click();
  await step.getByRole("button", { name: "Continuar para Legendas automáticas" }).click();
  console.log("At: captions");
  await step.getByLabel("Modo de transcrição").selectOption(process.env.KIRO_SPEECH_QUALITY ?? "fast");
  await step.getByRole("button", { name: "Gerar legendas", exact: true }).click();
  console.log("At: generate");
  await page.waitForTimeout(2500);
  console.log(await step.innerText());
  try {
    await step.getByText(/legenda\(s\) criada\(s\)/).waitFor({ timeout: 45000 });
  } catch (error) {
    console.error(await step.innerText());
    throw error;
  }
  const caption = step.getByRole("textbox", { name: "Legenda 1", exact: true });
  const original = await caption.inputValue();
  const expectedSnippet = process.env.KIRO_SPEECH_EXPECTED;
  if (expectedSnippet) assert.match(original, new RegExp(expectedSnippet, "i"));
  else assert.ok(original.trim());
  const cueTime = Number((await step.locator(".caption-row-time").first().innerText()).split(" ")[0].replace(",", ".")) + .1;
  await caption.fill("Legenda revisada");
  await step.getByRole("button", { name: "Continuar para Modelos" }).click();
  await step.getByRole("button", { name: "Digital", exact: true }).click();
  await step.getByRole("button", { name: "Continuar para Efeitos de legenda" }).click();
  await step.getByRole("button", { name: "Continuar para Texto" }).click();
  await step.getByLabel("Texto na tela").fill("Título manual");
  await step.getByRole("button", { name: "Adicionar texto" }).click();
  await step.getByRole("button", { name: "Ver o vídeo com texto" }).click();
  const review = page.getByRole("dialog", { name: "Assistir ao vídeo" });
  await review.getByLabel("Posição em segundos").fill(String(cueTime));
  await review.getByText("Legenda revisada", { exact: true }).waitFor();
  await review.getByText("Título manual", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Real local Portuguese transcription:", original);
} finally {
  await browser?.close();
  server.kill();
}
