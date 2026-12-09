/** Real mobile-width wizard: place one photo on a divided section and a video above it. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
const dir = await mkdtemp(join(tmpdir(), "kiro-layer-cards-"));
const base = join(dir, "base.webm"), insert = join(dir,"inserto.webm"), picture = join(dir,"foto.png");
for (const [file,color,duration] of [[base,"blue",3],[insert,"yellow",1.5]])
  execFileSync("ffmpeg", ["-v","error","-f","lavfi","-i",`color=${color}:s=320x180:r=30:d=${duration}`+(file===insert?",drawbox=x=0:y=0:w=iw:h=ih:color=magenta:t=fill:enable=gte(t\\,0.7)":""),"-c:v","libvpx-vp9",file]);
execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=lime:s=80x80:d=1,drawbox=x=22:y=22:w=36:h=36:color=white:t=fill",
  "-frames:v","1","-threads","1",picture]);
const origin="http://127.0.0.1:4179";
const server=spawn(process.execPath,["node_modules/vite/bin/vite.js","--host","127.0.0.1","--port","4179"], {stdio:"ignore"});
let browser;
try {
  for (let i=0;i<100;i++) {
    if (await fetch(origin).then(r=>r.ok,()=>false)) break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch({headless:true,...(process.env.KIRO_BROWSER_PATH ? {executablePath:process.env.KIRO_BROWSER_PATH}: {})});
  const page=await browser.newPage({viewport:{width:320,height:640},acceptDownloads:true});
  await page.goto(origin);
  const step=page.locator("section.wizard-card:not(.wizard-hidden)");
  await page.getByLabel("Importar mídia",{exact:true}).setInputFiles(base);
  await step.getByRole("button",{name:"Continuar para Dividir vídeo"}).click();
  await step.getByRole("button",{name:"Marcar divisões"}).click();
  const split=page.getByRole("dialog",{name:"Marcar ponto de divisão"});
  await split.getByRole("slider").fill("1.5");
  await split.getByRole("button",{name:"Dividir aqui"}).click();
  await split.getByRole("button",{name:"Concluir divisões"}).click();
  await page.keyboard.press("8");
  await step.getByRole("button",{name:"Continuar para Inserir mídia"}).click();
  const add=page.getByRole("region",{name:"Inserir mídia",exact:true});
  await add.getByLabel("Onde aparece?").selectOption({index:2});
  await add.getByLabel("Escolher foto ou vídeo").setInputFiles(picture);
  await add.getByText(/Foto · 1,50 s a 3,00 s/).waitFor();
  await add.getByLabel("Onde aparece?").selectOption({index:2});
  await add.getByLabel("Escolher foto ou vídeo").setInputFiles(insert);
  await add.getByText(/Vídeo · 1,50 s a 3,00 s/).waitFor();
  await step.getByRole("button",{name:"Continuar para Camadas"}).click();
  const layers=page.getByRole("region",{name:"Camadas",exact:true});
  await layers.getByLabel("Qual camada?").selectOption({index:0});
  const selectedId=await layers.getByLabel("Qual camada?").inputValue();
  await layers.getByRole("button",{name:"Em cima",exact:true}).click();
  await layers.getByRole("button",{name:"Grande",exact:true}).click();
  await layers.getByRole("button",{name:"Trazer para frente",exact:true}).click();
  await layers.getByRole("button",{name:"Remover fundo verde",exact:true}).click();
  assert.equal(await layers.getByRole("button",{name:"Remover fundo verde",exact:true}).getAttribute("aria-pressed"),"true");
  await layers.getByRole("button",{name:"Ver camada no vídeo",exact:true}).click();
  const review=page.getByRole("dialog",{name:"Prévia da camada"});
  const host=review.getByTestId("preview-media-layers");
  const rendered=host.locator(`[data-overlay-id="${selectedId}"]`);
  await rendered.waitFor();
  await rendered.locator("canvas").waitFor();
  assert.equal(await host.locator(":scope > :last-child").getAttribute("data-overlay-id"),selectedId);
  assert.equal(await rendered.evaluate(node=>node.style.top),"26%");
  await review.getByRole("button",{name:"Voltar",exact:true}).click();
  await page.keyboard.press("1");
  await step.getByRole("button",{name:"Continuar para Dividir vídeo"}).click();
  await step.getByLabel("Qual trecho?").selectOption({index:1});
  await step.getByRole("button",{name:"Marcar divisões"}).click();
  await split.getByRole("slider").fill("2.25");
  await split.getByRole("button",{name:"Dividir aqui"}).click();
  await split.getByRole("button",{name:"Concluir divisões"}).click();
  await page.keyboard.press("0");
  const checkFrame = async (page, tick, count) => {
    const time = page.getByLabel("Posição em segundos",{exact:true});
    await time.fill(tick);
    await time.press("Enter");
    await page.waitForFunction(count =>
      document.querySelectorAll('[data-testid="preview-media-layers"] [data-overlay-id]').length === count,
      count, {timeout:5000});
  };
  await checkFrame(page,"1.8",2);
  await checkFrame(page,"2.65",2);
  const previewMedia = page.getByTestId("preview-media-layers").locator("video");
  await page.waitForFunction(() => {
    const player=document.querySelector('[data-testid="preview-media-layers"] video');
    return !!player && !player.seeking && player.currentTime>1;
  });
  console.log("Two layer previews remain active and inserted video still advances after the split", await previewMedia.evaluate(v=>v.currentTime));
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  for(let i=0;i<16;i++) await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Editar um projeto existente"}).click();
  const savedFile=page.waitForEvent("download");
  await page.getByRole("button",{name:"Baixar projeto com mídias"}).click();
  const backup=join(dir,"teste.kiroproj");
  await (await savedFile).saveAs(backup);
  const second=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
  await second.goto(origin);
  // Empty profile has its own project storage.
  await second.getByRole("button",{name:"Voltar para Início"}).click();
  await second.getByRole("button",{name:"Editar um projeto existente"}).click();
  await second.getByLabel("Abrir cópia do projeto").setInputFiles(backup);
  await second.getByText("Cópia completa aberta com as mídias", {exact:false}).waitFor();
  await second.keyboard.press("0");
  await checkFrame(second,"2.65",2);
  const render=second.waitForEvent("download",{timeout:45000});
  await second.getByRole("button",{name:"Exportar vídeo",exact:true}).click();
  const dl=await render;
  const renderedFile=join(dir,dl.suggestedFilename());
  await dl.saveAs(renderedFile);
  const rgb=(at,x,y)=>[...execFileSync("ffmpeg",["-v","error","-ss",String(at),"-i",renderedFile,"-vf",`crop=12:12:${x}:${y},scale=1:1`,"-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1"])];
  const before=rgb(1.84,360,950), after=rgb(2.65,360,950), photo=rgb(2.65,360,333);
  console.log({before,after,photo});
  assert.ok(before[0]>140 && before[1]>140 && before[2]<70,"overlay stays yellow before split");
  assert.ok(after[0]>140 && after[1]<100 && after[2]>140,"overlay stays continuous and turns magenta after split");
  assert.ok(Math.min(...photo)>160,"keyed photo stays visible after split");
  console.log("Fresh-profile backup preserves both layers and decoded export after another division.");
} finally {
  await browser?.close();
  server.kill();
  await rm(dir,{force:true,recursive:true});
}
