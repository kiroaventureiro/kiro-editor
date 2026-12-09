/**
 * Teste e2e: o assistente tem 16 passos —
 * Importação → Corte seco → Dividir vídeo → Transições → Velocidade → Volume → Áudio → Legendas → Modelos → Efeitos → Texto →
 * Posição na tela → Inserir mídia → Camadas → Efeitos do vídeo → Exportação. A navegação usa os botões do rodapé de cada card
 * ("Continuar para …") e o atalho 0 para ir à Exportação; a
 * exportação abre pelo botão "Exportar vídeo" do último passo.
 * A prévia monta UMA instância por vez: nos cards de edição o vídeo é visto
 * na REVISÃO em tela cheia (botão "Ver o vídeo": só o vídeo + os
 * controles + aprovar); no passo Publicação ela monta dentro do card.
 * A reprodução contínua e o posicionamento de legendas e textos são
 * verificados no vídeo e no arquivo exportado, sem painel de timeline.
 */
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { resolve } from "node:path";
const output = resolve("test-results");
await mkdir(output, { recursive: true });
const video = (color, name, freq) =>
  execFileSync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=640x360:d=2:r=30`,
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=${freq}:duration=2`,
    "-c:v",
    "libvpx-vp9",
    "-c:a",
    "libopus",
    "-shortest",
    `${output}/${name}.webm`,
    "-loglevel",
    "error",
  ]);
video("red", "cena-1", 440);
video("green", "cena-2", 660);
video("blue", "cena-3", 880);
execFileSync("ffmpeg", [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=220:duration=6",
  `${output}/musica.wav`,
  "-loglevel",
  "error",
]);
await writeFile(
  `${output}/legendas.srt`,
  "1\n00:00:00,500 --> 00:00:01,500\nHistória KIRO\n",
);
const server = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "4173"],
  { stdio: "pipe" },
);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch("http://127.0.0.1:4173")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.KIRO_BROWSER_PATH
      ? { executablePath: process.env.KIRO_BROWSER_PATH }
      : {}),
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:4173");
  // Perfil novo: o assistente abre direto no passo Importação — só o
  // card com a zona de importação.
  await page.getByText("Importar vídeo", { exact: true }).waitFor();
  await page
    .getByLabel("Importar mídia", { exact: true })
    .setInputFiles(
      ["cena-1.webm", "cena-2.webm", "cena-3.webm", "musica.wav"].map(
        (f) => `${output}/${f}`,
      ),
    );
  await page.waitForFunction(
    () => document.querySelectorAll(".asset-card").length === 4,
  );
  // Importar já joga os 4 arquivos na montagem (um beat cada) e o
  // fluxo segue sozinho para o passo Corte seco — o rodapé dele é a
  // prova de que a importação automática aconteceu.
  await page
    .getByRole("button", { name: "Continuar para Dividir vídeo", exact: true })
    .waitFor();
  // Corte seco: tons constantes não têm silêncio — a análise propõe 0
  // cortes e o teste segue por "Não cortar os silêncios".
  await page
    .getByRole("button", { name: "Não cortar os silêncios", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Não cortar os silêncios", exact: true })
    .click();
  const divide = async (several = false) => {
    await page.getByRole("button", {name: "Marcar divisões"}).click();
    const marker = page.getByRole("dialog", {name: "Marcar ponto de divisão"});
    const needle = marker.getByRole("slider", {name: "Ponto de divisão"});
    const split = marker.getByRole("button", {name: "Dividir aqui"});
    await needle.fill("1.5");
    await split.click();
    await marker.getByRole("status").getByText("2 trechos", {exact: true}).waitFor();
    assert.ok(await split.isDisabled(), "the same boundary cannot be added again");
    if (several) {
      const box = await needle.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.height >= 44);
      // A tap to the left, then drag to a point on the other side of
      // the original division, all without leaving the open decoder.
      const x = fraction => box.x + box.width * fraction;
      const y = box.y + box.height / 2;
      await page.mouse.click(x(.33), y);
      assert.ok(Number(await needle.inputValue()) > .5 && Number(await needle.inputValue()) < .8);
      await split.click();
      await marker.getByRole("status").getByText("3 trechos", {exact: true}).waitFor();
      await page.mouse.move(x(.33), y);
      await page.mouse.down();
      await page.mouse.move(x(.89), y, {steps: 6});
      await page.mouse.up();
      assert.ok(Number(await needle.inputValue()) > 1.6 && Number(await needle.inputValue()) < 1.95);
      await split.click();
      await marker.getByRole("status").getByText("4 trechos", {exact: true}).waitFor();
      assert.equal(await page.getByLabel("Qual trecho?", {exact: true}).locator("option").count(), 6);
      const undoSplit = marker.getByRole("button", {name: "Desfazer última divisão"});
      await undoSplit.click();
      await marker.getByRole("status").getByText("3 trechos", {exact: true}).waitFor();
      await undoSplit.click();
      await marker.getByRole("status").getByText("2 trechos", {exact: true}).waitFor();
    }
    await marker.getByRole("button", {name: "Concluir divisões"}).click();
    await marker.waitFor({state: "detached"});
  };
  await page.getByLabel("Qual trecho?", {exact: true}).waitFor();
  const splitOptions = page.getByLabel("Qual trecho?", {exact: true}).locator("option");
  assert.equal(await splitOptions.count(), 3);
  await page.setViewportSize({width: 390, height: 844});
  await divide(true);
  assert.equal(await splitOptions.count(), 4);
  await page.getByRole("button", {name: "Desfazer última divisão"}).click();
  assert.equal(await splitOptions.count(), 3);
  await divide();
  assert.equal(await page.getByRole("button", {name: /Frase neste trecho|Visual deste trecho/}).count(), 0);
  await page.getByRole("button", {name: "Ver só este trecho"}).click();
  const sectionReview = page.getByRole("dialog", {name: "Prévia do trecho"});
  const sectionPosition = sectionReview.getByLabel("Posição em segundos");
  await sectionPosition.fill("0.2");
  await sectionPosition.press("Enter");
  assert.equal(Number((await sectionPosition.inputValue()).replace(",", ".")), 1.5);
  await sectionReview.getByRole("button", {name: "Reproduzir montagem"}).click();
  await sectionReview.getByRole("button", {name: "Pausar", exact: true}).waitFor();
  await sectionReview.getByRole("button", {name: "Reproduzir montagem", exact: true}).waitFor({timeout: 6000});
  const sectionEnd = Number((await sectionPosition.inputValue()).replace(",", "."));
  assert.ok(sectionEnd >= 1.91 && sectionEnd <= 2.01, `review should stop inside the current segment: ${sectionEnd}`);
  await sectionReview.getByRole("button", {name: "Voltar", exact:true}).click();
  await page.getByRole("button", {name: "Continuar para Transições"}).click();
  const transition = page.getByRole("group", {name: "Tipo de transição"});
  await transition.getByRole("button", {name: "Escurecer"}).click();
  await page.getByRole("button", {name: "Ver a passagem"}).click();
  const transitionReview = page.getByRole("dialog", {name: "Prévia da transição"});
  const seamTime = transitionReview.getByLabel("Posição em segundos");
  await seamTime.fill("1.5");
  await seamTime.press("Enter");
  const matte = transitionReview.getByTestId("video-transition-matte");
  await matte.waitFor();
  assert.equal(await matte.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(0, 0, 0)");
  await transitionReview.getByRole("button", {name: "Voltar", exact:true}).click();
  await page.keyboard.press("7");
  await page.getByLabel("Colocar frase em", {exact:true}).selectOption({index:2});
  assert.equal(await page.getByLabel("Início (s)").inputValue(), "1.5");
  assert.ok(Math.abs(Number(await page.getByLabel("Fim (s)").inputValue()) - 2) < .03);
  await page.getByLabel("Texto na tela").fill("Trecho especial");
  await page.getByRole("button", {name: "Adicionar texto"}).click();
  await page.keyboard.press("9");
  await page.getByLabel("Aplicar efeitos em").selectOption({index:2});
  assert.match(await page.getByLabel("Aplicar efeitos em").locator("option:checked").innerText(), /Trecho 2/);
  await page.getByRole("button", {name: "Preto e branco"}).click();
  await page.getByRole("button", {name: "Ver ajustes no vídeo"}).click();
  const scopedReview = page.getByRole("dialog", {name: "Assistir ao vídeo"});
  await scopedReview.locator(".preview-manual-text").getByText("Trecho especial").waitFor();
  const scopedVideo = scopedReview.getByTestId("preview-video");
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.review-overlay [data-testid="preview-video"]')).filter.includes("saturate(0)"));
  await scopedReview.getByLabel("Posição em segundos").fill("0.7");
  await scopedReview.getByLabel("Posição em segundos").press("Enter");
  await scopedReview.locator(".preview-manual-text").waitFor({state: "detached"});
  assert.equal(await scopedVideo.evaluate(el => getComputedStyle(el).filter), "none");
  await scopedReview.getByRole("button", {name: "Voltar", exact: true}).click();
  await page.setViewportSize({width: 1440, height: 900});
  await page.keyboard.press("1");
  await page.getByRole("button", {name: "Continuar para Dividir vídeo"}).click();
  await page.getByRole("button", {name: "Continuar para Transições"}).click();
  await page.getByRole("button", {name: "Continuar para Velocidade"}).click();
  await page
    .getByRole("button", { name: "Continuar para Volume", exact: true })
    .waitFor();
  // Velocidade: 1× (o ritmo original — a exportação tem que continuar
  // com 5,8–7,5 s). A linha do card mostra 6,0 s → 6,0 s.
  await page.getByRole("button", { name: "1×", exact: true }).click();
  await page
    .getByRole("button", { name: "Ver o vídeo", exact: true })
    .first()
    .waitFor();
  await page
    .getByRole("button", { name: "Continuar para Volume", exact: true })
    .click();
  // Volume: Normal — a música continua mais baixa que a voz.
  await page.getByRole("button", { name: "100%", exact: true }).click();
  // Muting the second half of the first clip is reversible and survives
  // changing the overall percentage. Check the controls on a narrow screen.
  await page.setViewportSize({ width: 320, height: 640 });
  const audioClip = page.getByLabel("Clipe para silenciar");
  await audioClip.selectOption({index: 1});
  const mute = page.getByRole("button", {name: "Silenciar clipe", exact: true});
  const unmute = page.getByRole("button", {name: "Reativar som do clipe", exact: true});
  const muteBox = await mute.boundingBox();
  const selectBox = await audioClip.boundingBox();
  assert.ok(muteBox.x >= 0 && muteBox.x + muteBox.width <= 320 && muteBox.height >= 44);
  assert.ok(selectBox.x >= 0 && selectBox.x + selectBox.width <= 320);
  await mute.click();
  assert.match(await audioClip.locator("option:checked").innerText(), /Trecho 2.*sem som/);
  await audioClip.selectOption({index: 0});
  await mute.waitFor();
  await audioClip.selectOption({index: 1});
  await unmute.click();
  assert.doesNotMatch(await audioClip.locator("option:checked").innerText(), /sem som/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole("button", { name: "Ver o vídeo", exact: true })
    .first()
    .waitFor();
  await page.getByRole("button", {name: "Continuar para Áudio", exact: true}).click();
  await page
    .getByRole("button", { name: "Continuar para Legendas automáticas", exact: true })
    .click();
  await page.getByLabel("Importar legendas SRT").setInputFiles(`${output}/legendas.srt`);
  await page.getByLabel("Legenda 1", { exact: true }).waitFor();
  assert.equal(await page.getByText("Montagem avançada (opcional)", { exact: true }).count(), 0);
  assert.equal(await page.getByText("Ver timeline", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Ver o vídeo com legendas", exact: true }).click();
  await page.locator(".review-overlay").waitFor();
  await page
    .getByRole("button", { name: "Reproduzir montagem", exact: true })
    .waitFor();
  await page.waitForFunction(
    () =>
      !document.querySelector('button[aria-label="Reproduzir montagem"]')
        .disabled,
  );
  // A prévia é uma instância por passo; a amostra de cor lê a
  // superfície visível — o vídeo nativo (data-testid="preview-video")
  // quando há vídeo ativo, o canvas nos trechos sem vídeo.
  const pixel = () =>
    page.evaluate(() => {
      const video = document.querySelector(
        '[data-testid="preview-video"] video',
      );
      if (video && video.readyState >= 2 && video.videoWidth) {
        const c = document.createElement("canvas");
        c.width = video.videoWidth;
        c.height = video.videoHeight;
        c.getContext("2d").drawImage(video, 0, 0);
        return Array.from(
          c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1)
            .data,
        );
      }
      const c = document.querySelector(".review-overlay canvas");
      return Array.from(
        c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data,
      );
    });
  for (const [time, channel] of [
    [0.5, 0],
    [2.5, 1],
    [4.5, 2],
  ]) {
    await page.getByLabel("Posição em segundos").fill(String(time));
    await page.getByLabel("Posição em segundos").press("Enter");
    await page.waitForFunction((ch) => {
      const video = document.querySelector(
        '[data-testid="preview-video"] video',
      );
      let p;
      if (video && video.readyState >= 2 && video.videoWidth) {
        const c = document.createElement("canvas");
        c.width = video.videoWidth;
        c.height = video.videoHeight;
        c.getContext("2d").drawImage(video, 0, 0);
        p = c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1)
          .data;
      } else {
        const c = document.querySelector(
          ".review-overlay canvas",
        );
        if (!c) return false;
        p = c
          .getContext("2d")
          .getImageData(c.width / 2, c.height / 2, 1, 1).data;
      }
      return p[ch] > 90 && p[ch] > p[(ch + 1) % 3] * 1.5;
    }, channel);
    console.log("Scrub frame", time, await pixel());
  }
  await page.getByLabel("Posição em segundos").fill("0");
  await page.getByLabel("Posição em segundos").press("Enter");
  await page
    .getByRole("button", { name: "Reproduzir montagem", exact: true })
    .click();
  await page.waitForFunction(
    () =>
      Number(
        // Fase 0: o campo exibe o tempo em pt-BR ("4,50"), então a vírgula
        // precisa virar ponto antes do Number — Number("4,50") é NaN.
        document
          .querySelector('input[aria-label="Posição em segundos"]')
          .value.replace(",", "."),
      ) > 4.5,
    {},
    { timeout: 15000 },
  );
  await page.getByRole("button", { name: "Pausar", exact: true }).click();
  console.log("Continuous playback passed");
  // Fecha a revisão (o overlay cobre a tela) e volta ao card de Cortes.
  await page
    .getByRole("button", { name: "Voltar", exact: true })
    .click();
  await page.locator(".review-overlay").waitFor({ state: "detached" });
  await page.getByLabel("Posição em segundos").waitFor({ state: "detached" });
  await page.screenshot({ path: `${output}/desktop.png` });
  await page.getByRole("button", { name: "Continuar para Modelos", exact: true }).click();
  const styles = page.getByRole("group", { name: "Estilos de legenda" });
  assert.equal(await styles.getByRole("button").count(), 4);
  await page.setViewportSize({ width: 390, height: 844 });
  await styles.getByRole("button", { name: "Digital", exact: true }).click();
  assert.equal(await styles.getByRole("button", { name: "Digital", exact: true }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "Ver modelo no vídeo", exact: true }).click();
  const captionSample = page.locator(".review-overlay .preview-native-caption span");
  await captionSample.getByText("História KIRO").waitFor();
  assert.equal(await captionSample.evaluate(e => getComputedStyle(e).color), "rgb(127, 255, 212)");
  assert.match(await captionSample.evaluate(e => getComputedStyle(e).fontFamily), /monospace/i);
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  const palettes = page.getByRole("group", { name: "Cores que mudam" });
  assert.equal(await palettes.getByRole("button").count(), 2);
  await palettes.getByRole("button", { name: "Neon", exact: true }).click();
  await page.getByRole("button", { name: "Ver modelo no vídeo", exact: true }).click();
  for (const [sec, color] of [[.6, "rgb(255, 134, 223)"], [1, "rgb(89, 238, 255)"], [1.3, "rgb(196, 161, 255)"]]) {
    const position = page.getByLabel("Posição em segundos");
    await position.fill(String(sec));
    await position.press("Enter");
    await captionSample.getByText("História KIRO").waitFor();
    assert.equal(await captionSample.evaluate(e => getComputedStyle(e).color), color);
  }
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  await page.getByRole("button", { name: "Continuar para Efeitos de legenda", exact: true }).click();
  const effects = page.getByRole("group", { name: "Movimento da legenda" });
  assert.equal(await effects.getByRole("button").count(), 4);
  assert.equal(await effects.getByRole("button", { name: "Sem efeito", exact: true }).getAttribute("aria-pressed"), "true");
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const clipped = await effects.getByRole("button").evaluateAll(buttons => buttons.flatMap(button => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const rects = [...button.querySelectorAll("strong, span, svg")].flatMap(child => {
        if (child.tagName.toLowerCase() === "svg") return [child.getBoundingClientRect()];
        const range = document.createRange();
        range.selectNodeContents(child);
        return [...range.getClientRects()];
      });
      return rects.some(r => r.left < left - 1 || r.right > right + 1 || r.top < top - 1 || r.bottom > bottom + 1)
        ? [button.textContent] : [];
    }));
    assert.deepEqual(clipped, [], `effect text must fit within its own button at ${width}px`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${output}/mobile-effects.png` });
  await effects.getByRole("button", { name: "Suave", exact: true }).click();
  await page.getByRole("button", { name: "Ver efeito no vídeo" }).click();
  const caption = page.locator(".review-overlay .preview-native-caption:not(.preview-manual-text)");
  const seekCaption = async (seconds) => {
    await page.getByLabel("Posição em segundos").fill(String(seconds));
    await page.getByLabel("Posição em segundos").press("Enter");
    await caption.getByText("História KIRO").waitFor();
    return await caption.evaluate(e => Number(getComputedStyle(e).opacity));
  };
  assert((await seekCaption(.55)) < .2, "caption visibly fades in at the cue boundary");
  assert.equal(await seekCaption(1), 1);
  assert((await seekCaption(1.45)) < .2, "caption visibly fades out before the end");
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Continuar para Texto", exact: true }).click();
  await page.getByLabel("Texto na tela").fill("Título manual");
  await page.getByLabel("Início (s)").fill("0");
  await page.getByLabel("Fim (s)").fill("1.4");
  await page.getByLabel("Letra do texto").selectOption("editorial");
  await page.getByRole("button", { name: "Adicionar texto" }).click();
  await page.getByRole("button", { name: "Ver o vídeo com texto" }).click();
  await page.getByLabel("Posição em segundos").fill("1");
  await page.locator(".review-overlay .preview-manual-text").getByText("Título manual").waitFor();
  assert.match(await page.locator(".review-overlay .preview-manual-text span").evaluate(e => getComputedStyle(e).fontFamily), /Georgia/i);
  await page.locator(".review-overlay .preview-native-caption:not(.preview-manual-text)").getByText("História KIRO").waitFor();
  await page.getByRole("button", { name: "Aprovar e continuar" }).click();
  const captionPosition = page.getByRole("group", { name: "Posição das legendas" });
  const textPosition = page.getByRole("group", { name: "Posição do texto manual" });
  assert.equal(await captionPosition.getByRole("button", { name: "Embaixo" }).getAttribute("aria-pressed"), "true");
  assert.equal(await textPosition.getByRole("button", { name: "Em cima" }).getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await captionPosition.getByRole("button", { name: "Em cima" }).click();
  await textPosition.getByRole("button", { name: "No meio" }).click();
  await page.screenshot({ path: `${output}/mobile-positions.png` });
  await page.getByRole("button", { name: "Ver posição da legenda" }).click();
  await caption.getByText("História KIRO").waitFor();
  assert.equal(await caption.evaluate(e => e.style.top), "20%");
  const manualOverlay = page.locator(".review-overlay .preview-manual-text");
  await manualOverlay.getByText("Título manual").waitFor();
  assert.equal(await manualOverlay.evaluate(e => e.style.top), "50%");
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  await page.getByRole("button", { name: "Voltar para Texto" }).click();
  await page.getByRole("listitem").filter({hasText: "Título manual"}).getByRole("button", { name: "Editar", exact: true }).click();
  await page.getByLabel("Texto na tela").fill("Título revisado");
  await page.getByRole("button", { name: "Salvar texto" }).click();
  await page.getByRole("button", { name: "Continuar para Posição na tela" }).click();
  assert.equal(await textPosition.getByRole("button", { name: "No meio" }).getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.wizard-shell[data-save-state="saved"]').waitFor();
  await page.reload();
  // Projeto com conteúdo abre na landing mínima.
  await page
    .getByRole("button", { name: "Começar a editar vídeo", exact: true })
    .waitFor();
  assert.equal(await page.locator(".asset-card").count(), 4);
  assert.equal(await page.locator(".missing").count(), 0);
  assert.equal(await page.locator(".clip").count(), 0, "timeline is absent");
  console.log("Media persistence after reload passed");
  await page.keyboard.press("8");
  assert.equal(await captionPosition.getByRole("button", { name: "Em cima" }).getAttribute("aria-pressed"), "true");
  assert.equal(await textPosition.getByRole("button", { name: "No meio" }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", {name:"Continuar para Inserir mídia"}).click();
  await page.getByRole("button", {name:"Continuar para Camadas"}).click();
  await page.getByRole("button", { name: "Continuar para Efeitos do vídeo" }).click();
  const looks = page.getByRole("group", { name: "Estilos do vídeo" });
  assert.equal(await looks.getByRole("button", { name: "Original" }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "Continuar para Exportação" }).click();
  const exportButton = page.getByRole("button", { name: "Exportar vídeo", exact: true });
  assert.equal(await exportButton.count(), 1);
  assert.equal(await page.getByRole("combobox").count(), 0);
  assert.equal(await page.getByText("Capa do episódio", { exact: true }).count(), 0);
  assert.equal(await page.getByText("Hashtags", { exact: true }).count(), 0);
  await page.locator("section.wizard-card:not(.wizard-hidden) [data-testid=preview-video]").waitFor();
  const downloaded = page.waitForEvent("download", { timeout: 90000 });
  await exportButton.click();
  const download = await downloaded,
    file = `${output}/${download.suggestedFilename()}`;
  await download.saveAs(file);
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", file],
      { encoding: "utf8" },
    ),
  );
  console.log("Export metadata", JSON.stringify(probe));
  await writeFile(`${output}/export-probe.json`, JSON.stringify(probe, null, 2));
  // Fase 0: o projeto novo nasce 9:16 e a exportação padrão (720p) é 720×1280.
  // (Antes da Fase 0 o padrão era 16:9 e a exportação era 1280×720.)
  assert(
    probe.streams.some(
      (s) => s.codec_type === "video" && s.width === 720 && s.height === 1280,
    ),
  );
  assert(probe.streams.some((s) => s.codec_type === "audio"));
  assert(
    Number(probe.format.duration) > 5.8 && Number(probe.format.duration) < 7.5,
  );
  // Fase 0: o vídeo 16:9 é desenhado com "fit" dentro do quadro 9:16
  // (720×1280), com barras pretas acima e abaixo — por isso a amostra de cor
  // é um recorte do centro da imagem (200×200 em 260,540), e não a média
  // do quadro inteiro, que seria diluída pelo preto das barras.
  for (const [time, ch] of [
    [0.25, 0],
    [2.5, 1],
    [4.5, 2],
  ]) {
    const rgb = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      String(time),
      "-i",
      file,
      "-vf",
      "crop=200:200:260:540,scale=1:1",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "pipe:1",
    ]);
    assert(
      rgb[ch] > 80 && rgb[ch] > rgb[(ch + 1) % 3] * 1.5,
      `Export color at ${time}: ${[...rgb]}`,
    );
  }
  // MediaRecorder encodes at real time: a delayed frame can land a little late in the container.
  const boundary = [1.46, 1.49, 1.52, 1.55, 1.60, 1.65, 1.70, 1.75].map(at => execFileSync("ffmpeg", [
    "-v", "error", "-ss", String(at), "-i", file, "-vf", "crop=60:60:200:550,scale=1:1",
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ])).filter(rgb => rgb.length === 3);
  assert.ok(boundary.some(rgb => Math.max(...rgb) < 28), "fade black renders at the chosen division");
  const scopedGray = [1.75, 1.85, 1.95].map(at => execFileSync("ffmpeg", [
    "-v", "error", "-ss", String(at), "-i", file, "-vf", "crop=60:60:200:570,scale=1:1",
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ]));
  assert.ok(scopedGray.some(rgb => Math.max(...rgb) - Math.min(...rgb) < 10 && rgb[0] > 20));
  const countInk = (at, isInk, y = 200) => {
    const captionPixels = execFileSync("ffmpeg", [
    "-v", "error", "-ss", String(at), "-i", file, "-vf", `crop=720:112:0:${y}`,
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ]);
    let mint = 0;
    for (let i = 0; i < captionPixels.length; i += 3)
      if (isInk(captionPixels[i], captionPixels[i + 1], captionPixels[i + 2])) mint++;
    return mint;
  };
  const pink = (r, g, b) => r > 185 && b > 165 && r > g + 40;
  const cyan = (r, g, b) => r < 155 && g > 170 && b > 175;
  const lilac = (r, g, b) => r > 150 && b > 200 && b > r + 23 && b > g + 35;
  const middle = countInk(1, cyan);
  const white = (r,g,b) => r > 220 && g > 220 && b > 220;
  assert.ok([1.75, 1.85, 1.95].some(at => countInk(at, white, 200) > 40) && countInk(2.4, white, 200) < 10,
    "the added phrase is exported only during its selected segment");
  assert.ok(countInk(1, cyan, 985) < middle / 10, "caption no longer appears at the bottom");
  assert.ok(countInk(1, (r,g,b) => r > 220 && g > 205 && b > 185, 584) > 40, "manual title renders in the middle");
  const paletteCounts = [countInk(.79, pink), middle, countInk(1.29, lilac)];
  assert.ok(paletteCounts.every(n => n > 40), `Neon palette encoded across the phrase: ${paletteCounts}`);
  assert.ok(countInk(.55, pink) < paletteCounts[0] / 10);
  assert.ok([1.43, 1.49, 1.55].some(at => countInk(at, lilac) < paletteCounts[2] / 10));
  console.log("Three Neon colors and Suave fade verified in encoded frames:", paletteCounts);
  const pcm = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "8000",
    "-f",
    "f32le",
    "pipe:1",
  ]);
  for (let sec = 0; sec < 6; sec++) {
    let sum = 0,
      count = 0;
    for (
      let i = sec * 8000 * 4;
      i < Math.min(pcm.length, (sec + 1) * 8000 * 4);
      i += 4
    ) {
      sum += pcm.readFloatLE(i) ** 2;
      count++;
    }
    assert(Math.sqrt(sum / count) > 0.005, `Audio silent at second ${sec}`);
  }
  console.log(
    "Export has three scenes and audible audio through all six seconds",
    probe.format.duration,
  );
  // Decode the exported waveform twice to verify the gain is in the
  // actual downloaded file, not only in the review UI.
  await page.keyboard.press("3");
  await audioClip.selectOption({index: 1});
  await mute.click();
  await page.getByRole("button", { name: "150%", exact: true }).click();
  await unmute.waitFor();
  await page.getByRole("button", {name: "Ver o vídeo", exact: true}).click();
  const volumeReview = page.getByRole("dialog", {name: "Assistir ao vídeo"});
  await volumeReview.getByText("Volume do vídeo: 150% do original · 1 clipe sem som").waitFor();
  await volumeReview.getByRole("button", {name: "Voltar", exact: true}).click();
  await page.keyboard.press("6");
  assert.equal(await effects.getByRole("button", { name: "Suave", exact: true }).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("9");
  await page.setViewportSize({ width: 390, height: 844 });
  await looks.getByRole("button", { name: "Preto e branco" }).click();
  assert.equal(await looks.getByRole("button", { name: "Preto e branco" }).getAttribute("aria-pressed"), "true");
  await page.getByRole("slider", { name: "Nitidez" }).fill("65");
  await page.getByRole("button", { name: "Ver ajustes no vídeo" }).click();
  const videoHost = page.locator(".review-overlay [data-testid=preview-video]");
  assert.match(await videoHost.evaluate(el => getComputedStyle(el).filter), /saturate\(0\)/);
  assert.match(await videoHost.evaluate(el => getComputedStyle(el).filter), /url\(/);
  await page.getByLabel("Posição em segundos").fill("1");
  await page.getByLabel("Posição em segundos").press("Enter");
  const stillColor = page.locator(".review-overlay .preview-native-caption:not(.preview-manual-text) span");
  await stillColor.waitFor();
  assert.equal(await stillColor.evaluate(el => getComputedStyle(el).color), "rgb(89, 238, 255)");
  await page.getByRole("button", { name: "Aprovar e continuar" }).click();
  const boostedEvent = page.waitForEvent("download", { timeout: 90000 });
  await exportButton.click();
  const boostedPath = `${output}/volume-150.${file.split(".").at(-1)}`;
  await (await boostedEvent).saveAs(boostedPath);
  const monochromePixel = execFileSync("ffmpeg", [
    "-v", "error", "-ss", "0.7", "-i", boostedPath, "-vf", "crop=80:80:200:550,scale=1:1",
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ]);
  assert.ok(Math.max(...monochromePixel) - Math.min(...monochromePixel) < 10 && monochromePixel[0] > 20,
    `exported source is grayscale (not black): ${[...monochromePixel]}`);
  const retainedCaption = execFileSync("ffmpeg", [
    "-v", "error", "-ss", "1", "-i", boostedPath, "-vf", "crop=720:112:0:200",
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ]);
  assert.ok(retainedCaption.some((_, i, arr) => i % 3 === 0 && cyan(arr[i], arr[i + 1], arr[i + 2])),
    "color adjustments must not desaturate captions");
  const boostedPCM = execFileSync("ffmpeg", [
    "-v", "error", "-i", boostedPath, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "pipe:1",
  ]);
  const rms = (samples) => {
    let sum = 0;
    let n = 0;
    for (const [a, b] of [[.35, 1.2], [2.35, 3.65], [4.35, 5.65]]) {
      for (let i = Math.round(a * 8000) * 4; i < Math.min(samples.length, Math.round(b * 8000) * 4); i += 4) {
        sum += samples.readFloatLE(i) ** 2;
        n++;
      }
    }
    return Math.sqrt(sum / n);
  };
  const ratio = rms(boostedPCM) / rms(pcm);
  assert.ok(ratio > 1.36 && ratio < 1.64, `150% export should measure roughly 1.5× the 100% waveform, got ${ratio}`);
  console.log("150% export waveform ratio:", ratio.toFixed(3));
  // Tone separation proves the video became silent only in its second
  // segment (440 Hz), while the separate music (220 Hz) stayed audible.
  const tone = (samples, hz, start, end) => {
    let sine = 0, cosine = 0;
    for (let n = start * 8000; n < end * 8000; n++) {
      const phase = 2 * Math.PI * hz * n / 8000;
      const sample = samples.readFloatLE(n * 4);
      sine += sample * Math.sin(phase);
      cosine += sample * Math.cos(phase);
    }
    return Math.hypot(sine, cosine) * 2 / ((end - start) * 8000);
  };
  const mutedVoice = tone(boostedPCM, 440, 1.72, 1.88);
  const originalVoice = tone(pcm, 440, 1.72, 1.88);
  assert.ok(originalVoice > .02 && mutedVoice < originalVoice * .08,
    `muted section should remove the video audio: ${originalVoice} -> ${mutedVoice}`);
  assert.ok(tone(boostedPCM, 220, 1.72, 1.88) > .02, "separate music remains in the muted clip range");
  assert.ok(tone(boostedPCM, 440, .7, 1.2) > .02, "adjacent clip retains its video audio");
  console.log("Selected clip mute, adjacent clip, and separate music verified in exported audio.");
  // Cancellation must not create a false successful download.
  await exportButton.click();
  await page.getByRole("button", { name: "Cancelar exportação" }).click();
  await page.getByText("Exportação cancelada.", { exact: true }).waitFor();
  await page.getByRole("dialog", { name: "Exportando vídeo" }).waitFor({ state: "detached" });
  // Mobile layout remains usable without overflowing the viewport —
  // no passo Publicação e no passo Importação (a tela reclamada).
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  for (let k = 0; k < 15; k++) await page.keyboard.press("Escape");
  await page.getByText("Importar vídeo", { exact: true }).waitFor();
  await page.screenshot({ path: `${output}/mobile.png` });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log("Mobile and runtime error checks passed");
  await writeFile(
    `${output}/verification.json`,
    JSON.stringify(
      {
        result: "passed",
        checks: [
          "minimal import card",
          "import auto-adds media to montage and advances to Corte seco",
          "dry cut proposes 0 cuts on constant tones, skip advances",
          "speed 1x keeps duration",
          "100% keeps the original video gain",
          "150% export measures roughly 1.5× the 100% waveform",
          "SRT captions in Legendas step (step 5)",
          "Neon palette and Suave fade in preview and encoded frames",
          "effect labels fit within their mobile buttons from 320px to 430px",
          "scrub across three scenes in Cortes review overlay (native video)",
          "continuous playback",
          "independent caption and title positions in mobile preview and export, timeline absent",
          "persistent media after reload",
          "single-click 720p video export",
          "split and undo without losing duration; bounded section and transition previews",
          "transition and scoped phrase/visual verified in rendered file",
          "grayscale video, with original caption colors and sound",
          "all scenes in export",
          "audible mixed audio",
          "cancel export",
          "390px mobile layout (Publicação and Importação)",
        ],
        export: probe,
      },
      null,
      2,
    ),
  );
} catch (e) {
  if (browser) {
    for (const context of browser.contexts())
      for (const p of context.pages()) {
        await p.screenshot({ path: `${output}/failure.png` }).catch(() => {});
        await writeFile(`${output}/failure.html`, await p.content()).catch(
          () => {},
        );
      }
  }
  throw e;
} finally {
  await browser?.close();
  server.kill();
}
