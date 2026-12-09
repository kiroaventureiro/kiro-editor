/** Real mobile-width wizard: place one photo on a divided section and a video above it. */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
const dir = await mkdtemp(join(tmpdir(), "kiro-layer-cards-"));
const base = join(dir, "base.webm"), insert = join(dir,"inserto.webm"), picture = join(dir,"foto.png");
for (const [file,color,duration] of [[base,"blue",3],[insert,"yellow",2.5]])
  execFileSync("ffmpeg", ["-v","error","-f","lavfi","-i",`color=${color}:s=320x180:r=30:d=${duration}`,"-c:v","libvpx-vp9",file]);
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
  const page=await browser.newPage({viewport:{width:320,height:640}});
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
  await add.getByLabel("Onde aparece?").selectOption({index:0});
  await add.getByLabel("Escolher foto ou vídeo").setInputFiles(insert);
  await add.getByText(/Vídeo · 0,00 s a 2,50 s/).waitFor();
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
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  await page.reload();
  await page.getByRole("button",{name:"Editar um projeto existente",exact:true}).click();
  await page.getByRole("dialog",{name:"Meus projetos"}).locator(".project-list button").first().click();
  await layers.getByRole("button",{name:"Remover fundo verde",exact:true}).waitFor();
  assert.equal(await layers.getByLabel("Qual camada?").inputValue(),selectedId);
  assert.equal(await layers.getByRole("button",{name:"Remover fundo verde",exact:true}).getAttribute("aria-pressed"),"true");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await step.getByRole("button",{name:"Voltar para Inserir mídia"}).click();
  await add.getByRole("button",{name:"Remover foto",exact:true}).click();
  assert.equal(await add.getByRole("listitem").count(),1);
  console.log("Layer cards, split scope, position, order, chroma and reload passed.");
} finally {
  await browser?.close();
  server.kill();
  await rm(dir,{force:true,recursive:true});
}
