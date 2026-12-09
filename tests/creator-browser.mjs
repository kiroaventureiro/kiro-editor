/** End-to-end creator safety: review → approve → undo → portable copy. */
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { appendFile, mkdir, mkdtemp, rm, stat, truncate } from "node:fs/promises";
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
const continuous = join(dir, "som-continuo.webm");
execFileSync("ffmpeg", [
  "-y", "-loglevel", "error",
  "-f", "lavfi", "-i", "color=c=teal:s=360x640:d=6:r=30",
  "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6",
  "-c:v", "libvpx-vp9", "-c:a", "libopus", "-shortest", continuous,
]);
// A valid QuickTime free atom makes the small, six-second MOV exceed the old
// 48 MiB cutoff without wasting time encoding a massive video stream.
const bigMov = join(dir, "video-grande.mov");
execFileSync("ffmpeg", [
  "-y", "-loglevel", "error", "-i", clip,
  "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart", bigMov,
]);
const boxLength = 53 * 1024 * 1024;
const box = Buffer.alloc(8);
box.writeUInt32BE(boxLength);
box.write("free", 4);
const bytes = (await stat(bigMov)).size;
await appendFile(bigMov, box);
await truncate(bigMov, bytes + boxLength);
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
  await page.addInitScript(() => {
    const gains = [];
    globalThis.kiroTestGains = gains;
    const nativeGain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function (...args) {
      const node = nativeGain.apply(this, args);
      gains.push(node);
      return node;
    };
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(address);
  const step = page.locator("section.wizard-card:not(.wizard-hidden)");
  await page.getByLabel("Importar mídia", { exact: true }).setInputFiles(clip);
  await step.getByText(/1 pausa sugerida/).waitFor();
  const pauses = step.getByRole("list", { name: "Pausas sugeridas no clipe" });
  assert.match(await pauses.innerText(), /1,\d\d s a 4,\d\d s/);
  const autoReview = step.getByRole("button", { name: "Ver o vídeo com os cortes", exact: true });
  await pauses.getByRole("checkbox").uncheck();
  assert.equal(await autoReview.isDisabled(), true);
  await step.getByText("Nenhum trecho selecionado").waitFor();
  await pauses.getByRole("checkbox").check();
  await autoReview.click();
  const review = page.getByRole("dialog", { name: "Assistir ao vídeo" });
  for (const [width, height] of [[390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({width, height});
    await page.waitForFunction(({ portraitHeight }) => {
      const card = document.querySelector(".review-card");
      const stage = card?.querySelector(".preview-stage")?.getBoundingClientRect();
      const video = card?.querySelector(".preview-native-wrap video")?.getBoundingClientRect();
      const transport = card?.querySelector(".transport")?.getBoundingClientRect();
      const actions = card?.querySelector(".review-overlay-actions")?.getBoundingClientRect();
      const c = card?.getBoundingClientRect();
      return c && stage && video && transport && actions &&
        Math.abs(c.top + c.height / 2 - innerHeight / 2) < 3 &&
        video.height > portraitHeight &&
        transport.top >= stage.bottom - 2 && actions.top >= transport.bottom - 2 &&
        (actions.bottom <= c.bottom + 1 || card.scrollHeight > card.clientHeight);
    }, { portraitHeight: width < height ? height * .33 : 100 }, { timeout: 6000 });
  }
  await page.setViewportSize({width:390, height:844});
  await mkdir("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/mobile-review.png" });
  await review.getByRole("button", { name: "Reproduzir montagem" }).click();
  await page.waitForFunction(() => document.querySelector(".review-overlay video")?.currentTime > .4);
  await review.getByRole("button", { name: "Aprovar e continuar" }).click();
  await step.getByRole("button", { name: "Voltar para Cortar silêncios" }).click();
  await step.getByRole("button", { name: "Desfazer o corte seco" }).waitFor();
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  const savedProject = (target = page) => target.evaluate(async () => {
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

  await step.getByRole("button", { name: "Continuar para Dividir vídeo" }).click();
  await step.getByRole("button", { name: "Continuar para Transições" }).click();
  await step.getByRole("button", { name: "Continuar para Velocidade" }).click();
  await step.getByRole("button", { name: "Continuar para Volume" }).click();
  const volume = step.getByRole("group", { name: "Volume do vídeo" });
  assert.deepEqual(await volume.getByRole("button").allTextContents(), ["50%", "75%", "100%", "125%", "150%"]);
  assert.equal(await volume.getByRole("button", {name:"100%", exact:true}).getAttribute("aria-pressed"), "true");
  await page.setViewportSize({width:320, height:568});
  assert.equal(await volume.getByRole("button").evaluateAll(buttons => {
    const rects = buttons.map(b => b.getBoundingClientRect());
    return rects.length === 5 && rects.every(r => r.width >= 42 && r.height >= 44 && r.top === rects[0].top && r.right <= innerWidth);
  }), true);
  await page.setViewportSize({width:390, height:844});
  for (const percent of [50, 75, 125, 150, 100]) {
    const gain = percent / 100;
    const button = volume.getByRole("button", { name: `${percent}%`, exact: true });
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    await step.getByRole("button", { name: "Ver o vídeo", exact: true }).click();
    await review.getByText(`Volume do vídeo: ${percent}% do original`).waitFor();
    await page.evaluate(() => globalThis.kiroTestGains.length = 0);
    await review.getByRole("button", { name: "Reproduzir montagem" }).click();
    await page.waitForFunction(g => globalThis.kiroTestGains.some(n => Math.abs(n.gain.value - g) < .015), gain, {timeout:6000});
    await review.getByRole("button", { name: "Voltar", exact: true }).click();
  }
  await step.getByRole("button", { name: "Voltar para Velocidade" }).click();
  await step.getByRole("button", { name: "Voltar para Transições" }).click();
  await step.getByRole("button", { name: "Voltar para Dividir vídeo" }).click();
  await step.getByRole("button", { name: "Voltar para Cortar silêncios" }).click();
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
  await cleanPage.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file"; input.id = "test-audio-source";
    document.body.append(input);
  });
  await cleanPage.locator("#test-audio-source").setInputFiles(bigMov);
  const extracted = await cleanPage.evaluate(async () => {
    const media = document.querySelector("#test-audio-source").files[0];
    const { extractDryCutAudio } = await import("/src/editor/drycut-audio.ts");
    const { analyzeVideoAudio, proposeDryCutForBeat } = await import("/src/editor/drycut.ts");
    const { data } = await extractDryCutAudio(media);
    try {
      const audio = await analyzeVideoAudio(media);
      const p = proposeDryCutForBeat({ id: "test", clip: { duration: 6 } }, audio.energy, audio.windowSeconds);
      return { original: media.size, audio: data.byteLength, cuts: p.silenceCount };
    } catch (e) {
      const supportsAAC = Boolean(document.createElement("audio").canPlayType('audio/mp4; codecs="mp4a.40.2"'));
      if (supportsAAC) throw e;
      return { original: media.size, audio: data.byteLength, decoderUnavailable: true };
    }
  });
  assert.ok(extracted.original > 48 * 1024 * 1024);
  assert.ok(extracted.audio < 512 * 1024);
  if (!extracted.decoderUnavailable) assert.equal(extracted.cuts, 1);
  console.log("MOV >48 MiB test:", extracted);
  const manualPage = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  manualPage.on("pageerror", e => errors.push(e.message));
  await manualPage.goto(address);
  const manualStep = manualPage.locator("section.wizard-card:not(.wizard-hidden)");
  await manualPage.getByLabel("Importar mídia", { exact: true }).setInputFiles(continuous);
  await manualStep.getByText(/Não encontrei pausas seguras/).waitFor();
  assert.equal(await manualStep.getByRole("button", {name:"Ver o vídeo com os cortes"}).count(), 0);
  await manualStep.getByRole("button", {name:"Marcar trechos manualmente"}).click();
  const marker = manualPage.getByRole("dialog", {name:"Marcar trechos de silêncio"});
  const mark = async (seconds, button) => {
    await marker.getByLabel("Posição no clipe", {exact:true}).fill(String(Number(seconds)));
    await marker.getByRole("button", {name:button, exact:true}).click();
  };
  const reviewBatch = count => marker.getByRole("button", {name: count === 1 ? "Revisar 1 corte" : `Revisar ${count} cortes`, exact:true});
  const addAnother = marker.getByRole("button", {name:/Adicionar outro corte/});
  assert.equal(await reviewBatch(0).isDisabled(), true);
  await mark("1.5", "Marcar início");
  await mark("1.6", "Marcar fim e adicionar");
  await marker.getByRole("alert").getByText(/pelo menos 0,25 s/).waitFor();
  await mark("2.5", "Marcar fim e adicionar");
  await marker.getByRole("status").getByText("1 corte na lista").waitFor();

  await addAnother.click();
  await mark("3.5", "Marcar início");
  assert.equal(await reviewBatch(1).isDisabled(), true);
  await marker.getByRole("button", {name:"Cancelar marcação"}).click();
  assert.equal(await reviewBatch(1).isEnabled(), true);
  await addAnother.click();
  await mark("3.5", "Marcar início");
  await mark("4.0", "Marcar fim e adicionar");
  await marker.getByText("3,50 s a 4,00 s", {exact:true}).waitFor();
  await reviewBatch(2).click();
  const manualReview = manualPage.getByRole("dialog", {name:"Assistir ao vídeo"});
  await manualReview.getByText(/2 trechos removidos · 1,50 s a menos/).waitFor();
  await manualReview.getByRole("button", {name:"Voltar para os cortes", exact:true}).click();
  await marker.getByText("1,50 s a 2,50 s", {exact:true}).waitFor();
  assert.equal(await marker.getByLabel("Posição no clipe", {exact:true}).inputValue(), "4");
  assert.equal((await savedProject(manualPage)).story.cutLog.length, 0);

  await addAnother.click();
  await mark("4.5", "Marcar início");
  await mark("5", "Marcar fim e adicionar");
  await marker.getByRole("button", {name:"Remover marcação 2", exact:true}).click();
  await marker.getByRole("status").getByText("2 cortes na lista").waitFor();
  await addAnother.click();
  await mark("3.5", "Marcar início");
  await mark("4.0", "Marcar fim e adicionar");
  await marker.getByRole("status").getByText("3 cortes na lista").waitFor();
  await reviewBatch(3).click();
  await manualReview.getByText(/3 trechos removidos · 2,00 s a menos/).waitFor();
  await manualReview.getByRole("button", {name:"Aprovar e continuar"}).click();
  await manualStep.getByRole("button", {name:"Voltar para Cortar silêncios"}).click();
  await manualStep.getByText(/3 trechos removidos/).waitFor();
  await manualPage.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  const manualSaved = await savedProject(manualPage);
  assert.equal(manualSaved.story.episodes[0].dryCut.applied, true);
  assert.equal(manualSaved.story.episodes[0].dryCut.removedSeconds, 2);
  assert.equal(manualSaved.story.cutLog.length, 3);
  await manualStep.getByRole("button", {name:"Desfazer o corte seco"}).click();
  await manualPage.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  const manualRestored = await savedProject(manualPage);
  assert.equal(manualRestored.story.episodes[0].dryCut, null);
  assert.ok(manualRestored.story.cutLog.every(c => c.restored));
  console.log("Som contínuo sem proposta vazia; seleção, revisão e desfazer do corte manual validados.");
  assert.deepEqual(errors, []);
  console.log("Revisão responsiva, ganhos 50/75/100/125/150%, corte aprovado/desfeito e backup validado.");
} finally {
  await browser?.close();
  server.kill();
  await rm(dir, { recursive: true, force: true });
}
