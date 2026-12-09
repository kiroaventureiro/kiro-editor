/** Actual wizard: add at a selected frame, persist, preview and decode audio export. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const dir = await mkdtemp(join(tmpdir(), "kiro-audio-mix-"));
const video = join(dir, "video.webm"), music = join(dir, "música.wav");
execFileSync("ffmpeg", ["-v","error","-f","lavfi","-i","color=c=navy:s=320x180:d=3:r=30",
  "-f","lavfi","-i","sine=frequency=440:duration=3","-c:v","libvpx-vp9","-c:a","libopus","-shortest",video]);
execFileSync("ffmpeg", ["-v","error","-f","lavfi","-i","sine=frequency=220:duration=4",music]);
const url = "http://127.0.0.1:4178";
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js","--host","127.0.0.1","--port","4178"], {stdio:"ignore"});
let browser;
try {
  for (let i = 0; i < 80; i++) {
    if (await fetch(url).then(r => r.ok, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({headless: true,
    ...(process.env.KIRO_BROWSER_PATH ? {executablePath:process.env.KIRO_BROWSER_PATH}: {})});
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, acceptDownloads: true });
  await page.goto(url);
  await page.getByLabel("Importar mídia", { exact: true }).setInputFiles(video);
  const step = page.locator("section.wizard-card:not(.wizard-hidden)");
  await step.getByRole("button", { name: "Continuar para Dividir vídeo" }).waitFor();
  await page.keyboard.press("3");
  await step.getByRole("button", { name: "Continuar para Áudio" }).click();
  const audio = page.getByRole("region", {name:"Áudio", exact:true});
  await audio.getByRole("button", {name:"Escolher ponto no vídeo"}).click();
  let place = page.getByRole("dialog", {name:"Escolher início do áudio"});
  await place.getByRole("slider").fill("1.4");
  await place.getByRole("button", {name:"Usar este ponto"}).click();
  await audio.getByLabel("Importar música").setInputFiles(music);
  const entries = audio.getByRole("region", {name:"Áudios inseridos"});
  await entries.getByText("Música · 1,40 s", {exact:true}).waitFor();
  await audio.getByText("Efeitos sonoros", {exact:true}).click();
  await audio.getByText("Destaques", {exact:true}).click();
  await audio.getByRole("button", {name:"Inserir Brilho"}).click();
  await entries.getByText("Efeito sonoro · 1,40 s", {exact:true}).waitFor();
  await audio.getByRole("button", {name:"Ouvir no vídeo"}).click();
  const review = page.getByRole("dialog", {name:"Ouvir no vídeo"});
  await review.getByRole("button", {name:"Reproduzir montagem"}).click();
  await review.getByRole("button", {name:"Pausar", exact:true}).waitFor();
  await review.getByRole("button", {name:"Voltar", exact:true}).click();
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  await page.reload();
  await page.getByRole("button", {name:"Editar um projeto existente", exact:true}).click();
  await page.getByRole("dialog", {name:"Meus projetos"}).locator(".project-list button").first().click();
  await entries.getByText("Brilho", {exact:true}).waitFor();
  assert.equal(await entries.getByRole("listitem").count(), 2);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press("0");
  const downloading = page.waitForEvent("download", {timeout: 45000});
  await page.getByRole("button", {name:"Exportar vídeo", exact:true}).click();
  const exportPath = join(dir, (await downloading).suggestedFilename());
  await (await downloading).saveAs(exportPath);
  const duration = Number(execFileSync("ffprobe", ["-v","error","-show_entries","format=duration","-of","csv=p=0",exportPath]).toString());
  assert.ok(duration >= 2.9 && duration <= 3.2, `Music must not extend the video: ${duration}`);
  const pcm = execFileSync("ffmpeg", ["-v","error","-i",exportPath,"-vn","-ac","1","-ar","8000","-f","f32le","pipe:1"]);
  const tone = (hz, from, to) => {
    let a=0,b=0;
    for(let i=from*8000;i<to*8000;i++) {
      const v=pcm.readFloatLE(i*4), phase=2*Math.PI*hz*i/8000;
      a+=v*Math.cos(phase); b+=v*Math.sin(phase);
    }
    return 2*Math.hypot(a,b)/((to-from)*8000);
  };
  assert.ok(tone(220,.4,.8) < .003, "music must not start before its insertion point");
  assert.ok(tone(220,2.15,2.65) > .018, "music is audible after its insertion point");
  assert.ok(tone(440,.4,.8) > .05 && tone(440,2.15,2.65) > .05, "original video audio remains audible");
  const unexplained = (from, to) => {
    let sum = 0;
    for(let i=from*8000;i<to*8000;i++) sum += pcm.readFloatLE(i*4)**2;
    return sum/((to-from)*8000) - (tone(440,from,to)**2 + tone(220,from,to)**2)/2;
  };
  assert.ok(unexplained(1.5,1.9) > .0002 && unexplained(2.2,2.6) < .0002, "built-in effect exists only near insertion");
  console.log("Audio placement, reload, playback, and downloaded mix passed.");
} finally {
  await browser?.close();
  server.kill();
  await rm(dir, {recursive:true,force:true});
}
