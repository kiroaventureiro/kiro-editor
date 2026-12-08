/** End-to-end creator safety: review → approve → undo → portable copy. */
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = await mkdtemp(join(tmpdir(), "kiro-creator-test-"));
const clip = join(dir, "duas-frases.webm");
execFileSync("ffmpeg", [
  "-y", "-loglevel", "error",
  "-f", "lavfi", "-i", "color=c=navy:s=360x640:d=6:r=30",
  "-f", "lavfi", "-i", "aevalsrc=if(gte(t\\,1.5)*lte(t\\,4.5)\\,0\\,0.3*sin(2*PI*440*t)):s=48000:d=6",
  "-c:v", "libvpx-vp9", "-c:a", "libopus", "-shortest", clip,
]);
const address = "http://127.0.0.1:4175";
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "4175", "--strictPort"]);
let browser;
try {
  let live = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(address)).ok) { live = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(live, "editor test server starts");
  browser = await chromium.launch({
    headless: true,
    ...(process.env.KIRO_BROWSER_PATH ? { executablePath: process.env.KIRO_BROWSER_PATH } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(address);
  const step = page.locator("section.wizard-card:not(.wizard-hidden)");
  await page.getByLabel("Importar mídia", { exact: true }).setInputFiles(clip);
  await step.getByText(/1 silêncio/).waitFor();
  await step.getByRole("button", { name: "Ver o vídeo", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Assistir ao vídeo" });
  await review.getByRole("button", { name: "Reproduzir montagem" }).click();
  await page.waitForFunction(() => document.querySelector(".review-overlay video")?.currentTime > .4);
  await review.getByRole("button", { name: "Aprovar e continuar" }).click();
  await step.getByRole("button", { name: "Voltar para Corte seco" }).click();
  await step.getByRole("button", { name: "Desfazer o corte seco" }).waitFor();
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  const savedProject = () => page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("kiro-editor", 1);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const result = await new Promise((res, rej) => {
      const r = db.transaction("projects").objectStore("projects").get(localStorage.getItem("kiro-editor-last-project"));
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    db.close();
    return result;
  });
  const posted = await savedProject();
  assert.equal(posted.story.episodes[0].dryCut.applied, true);
  assert.ok(posted.story.episodes[0].dryCut.removedSeconds > 1);
  await step.getByRole("button", { name: "Desfazer o corte seco" }).click();
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  const restored = await savedProject();
  assert.equal(restored.story.episodes[0].dryCut, null);
  assert.ok(restored.story.cutLog.every((c) => c.restored));
  const restoredLength = restored.story.episodes[0].scenes[0].beats.reduce((sum, b) => sum + b.clip.duration, 0);
  assert.ok(Math.abs(restoredLength - 6) < .1);
  await step.getByRole("button", { name: "Voltar para Importação" }).click();
  await step.getByRole("button", { name: "Voltar para Início" }).click();
  await page.getByRole("button", { name: /Editar um projeto existente/ }).click();
  const projects = page.getByRole("dialog", { name: "Meus projetos" });
  const event = page.waitForEvent("download");
  await projects.getByRole("button", { name: "Baixar projeto com mídias" }).click();
  const download = await event;
  const path = join(dir, download.suggestedFilename());
  await download.saveAs(path);
  assert.match(path, /\.kiroproj$/);
  assert.ok((await stat(path)).size > (await stat(clip)).size);
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const cleanPage = await fresh.newPage();
  await cleanPage.goto(address);
  await cleanPage.getByRole("button", { name: "Voltar para Início" }).click();
  await cleanPage.getByRole("button", { name: /Editar um projeto existente/ }).click();
  await cleanPage.getByLabel("Abrir cópia do projeto").setInputFiles(path);
  await cleanPage.getByText("Cópia completa aberta com as mídias", { exact: false }).waitFor();
  assert.equal(await cleanPage.locator(".asset-card").count(), 1);
  assert.equal(await cleanPage.locator(".asset-card.missing").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Corte ouvido e aprovado, desfazer preservado, cópia completa reaberta em um perfil novo.");
} finally {
  await browser?.close();
  server.kill();
  await rm(dir, { recursive: true, force: true });
}
