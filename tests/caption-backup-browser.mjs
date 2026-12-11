/** A corrected caption must survive both reopening and editing a complete copy. */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const tmp = await mkdtemp(join(tmpdir(), "kiro-caption-backup-"));
const base = join(tmp,"base.webm"), srt = join(tmp,"legendas.srt"), backup = join(tmp,"edicao.kiroproj");
const fixed = "A Bombom achou a pista.";
execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=black:s=180x320:r=30:d=4","-c:v","libvpx-vp9",base]);
await writeFile(srt,"1\n00:00:02,000 --> 00:00:03,500\nA bombom achou a pista.\n");
const url = "http://127.0.0.1:4193";
const server = spawn(process.execPath,["node_modules/vite/bin/vite.js","--host","127.0.0.1","--port","4193"],{stdio:"ignore"});
let browser;
try {
  for(let i=0;i<100;i++) {
    if(await fetch(url).then(r=>r.ok,()=>false)) break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch({headless:true,...(process.env.KIRO_BROWSER_PATH ? {executablePath:process.env.KIRO_BROWSER_PATH}: {})});
  const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
  await page.goto(url);
  const active=p=>p.locator("section.wizard-card:not(.wizard-hidden)");
  await page.getByLabel("Importar mídia",{exact:true}).setInputFiles(base);
  await active(page).getByRole("button",{name:"Continuar para Dividir vídeo"}).waitFor();
  await page.keyboard.press("4");
  await active(page).getByLabel("Importar legendas SRT").setInputFiles(srt);
  await active(page).getByLabel("Legenda 1",{exact:true}).fill(fixed);
  await active(page).getByRole("heading",{name:"Legendas automáticas",exact:true}).click();
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  for(let i=0;i<8;i++) await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Editar um projeto existente"}).click();
  const storing=page.waitForEvent("download");
  await page.getByRole("button",{name:"Baixar projeto com mídias"}).click();
  await (await storing).saveAs(backup);
  const copy=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
  await copy.goto(url);
  await active(copy).getByRole("button",{name:"Voltar para Início"}).click();
  await copy.getByRole("button",{name:"Editar um projeto existente"}).click();
  await copy.getByLabel("Abrir cópia do projeto").setInputFiles(backup);
  await copy.getByText("Cópia completa aberta com as mídias",{exact:false}).waitFor();
  await copy.keyboard.press("5");
  await active(copy).getByRole("button",{name:"Neon",exact:true}).click();
  await copy.keyboard.press("0");
  const time=active(copy).getByLabel("Posição em segundos",{exact:true});
  await time.fill("2.7");
  await time.press("Enter");
  await active(copy).getByText(fixed,{exact:true}).waitFor({timeout:5000});
  await copy.keyboard.press("4");
  assert.equal(await active(copy).getByLabel("Legenda 1",{exact:true}).inputValue(),fixed);
  await active(copy).getByText("2,00 s a 3,50 s",{exact:true}).waitFor();
  await copy.keyboard.press("0");
  const rendering=copy.waitForEvent("download",{timeout:45000});
  await active(copy).getByRole("button",{name:"Exportar vídeo",exact:true}).click();
  const dl=await rendering, video=join(tmp,dl.suggestedFilename());
  await dl.saveAs(video);
  const lit=(at)=>{
    const rgb=execFileSync("ffmpeg",["-v","error","-ss",String(at),"-i",video,
      "-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1"],{maxBuffer:5e6});
    let count=0;
    for(let i=0;i<rgb.length;i+=3) if(Math.max(rgb[i],rgb[i+1],rgb[i+2])>150) count++;
    return count;
  };
  assert.ok(lit(2.7)>120 && lit(.7)<20,"corrected caption is burnt into the copied export only at its original time");
  console.log("Corrected SRT, cue timing and exported caption survive a fresh-browser project copy and style edit.");
} finally {
  await browser?.close();
  server.kill();
  await rm(tmp,{force:true,recursive:true});
}
