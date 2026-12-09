// Estrutura v2 (2026-12-07) — corte seco, velocidade, volume e o fluxo
// inteiro do assistente.
//
// Duas metades, e nenhuma das duas é teste de regex:
// 1) testes puros (drycut/ritmo/sessions/story empacotados com esbuild):
//    energia, silêncios, cauda da palavra, proteção da fala, proposta,
//    aplicação + restauração, velocidade e volume — com números de verdade.
// 2) teste de fluxo real (jsdom + IndexedDB em memória, o App de verdade):
//    importar → Corte seco → pular o corte → Velocidade 1,25× → ver o
//    vídeo (revisão em tela cheia) → aprovar → Volume Alto → Cortes →
//    Legendas → Publicação, e SÓ UMA prévia no DOM (a regressão do
//    .mov que não carregava: três instâncias disputavam o decodificador).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "kiro-estrutura-v2-tests-"));
await build({
  entryPoints: [
    "src/editor/drycut.ts",
    "src/editor/ritmo.ts",
    "src/editor/sessions.ts",
    "src/editor/story.ts",
    "src/editor/project.ts",
    "src/editor/timedText.ts",
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
});
const drycut = await import(pathToFileURL(join(dir, "drycut.js")));
const ritmo = await import(pathToFileURL(join(dir, "ritmo.js")));
const sessions = await import(pathToFileURL(join(dir, "sessions.js")));
const story = await import(pathToFileURL(join(dir, "story.js")));
const timedText = await import(pathToFileURL(join(dir, "timedText.js")));
const projectModule = await import(pathToFileURL(join(dir, "project.js")));
await rm(dir, { recursive: true, force: true });

// ---- energia sintética: fala 0–2 s, silêncio 2–5 s, fala 5–10 s ----
const WINDOW = 0.05;
const energyPattern = () => {
  const e = new Array(200).fill(0.5);
  for (let i = 40; i < 100; i++) e[i] = 0;
  return e;
};
const samplesPattern = () => {
  const sr = 8000;
  const samples = new Float32Array(sr * 10);
  for (let i = 0; i < samples.length; i++) {
    const t = i / sr;
    samples[i] = t >= 2 && t < 5 ? 0 : 0.5;
  }
  return { samples, sr };
};

test("corte seco: o envelope de energia separa fala de silêncio", () => {
  const { samples, sr } = samplesPattern();
  const env = drycut.computeEnergyEnvelope(samples, sr, WINDOW);
  assert.equal(env.length, 200);
  for (let i = 0; i < 40; i++) assert.ok(Math.abs(env[i] - 0.5) < 1e-6);
  for (let i = 40; i < 100; i++) assert.equal(env[i], 0);
  for (let i = 100; i < 200; i++) assert.ok(Math.abs(env[i] - 0.5) < 1e-6);
});

test("corte seco: um silêncio de 3 s preserva um quarto de segundo de cada lado", () => {
  const cuts = drycut.findSilenceIntervals(energyPattern(), WINDOW, 10, []);
  assert.equal(cuts.length, 1);
  assert.deepEqual(
    cuts[0],
    { start: 2.25, end: 4.75 },
    "o corte preserva 0,25 s de respiro antes e depois da fala",
  );
});

test("corte seco: a cauda da palavra refina os limites até a fala confirmada", () => {
  // Com margem pequena (0,1 s), a checagem da cauda nunca amplia o corte
  // para dentro da margem escolhida.
  const opts = { ...drycut.DEFAULT_DRY_CUT_OPTIONS, margin: 0.1 };
  const cuts = drycut.findSilenceIntervals(energyPattern(), WINDOW, 10, [], opts);
  assert.equal(cuts.length, 1);
  assert.ok(cuts[0].start >= 2.1, `início ${cuts[0].start} respeita a margem`);
  assert.ok(cuts[0].end <= 4.9, `fim ${cuts[0].end} respeita a margem`);
  assert.ok(cuts[0].start >= 2, "não comeu a fala do começo");
  assert.ok(cuts[0].end <= 5, "não comeu a fala do fim");
});

test("corte seco: nunca corta dentro de um trecho com fala confirmada", () => {
  // Silêncio de 1–4 s, mas a transcrição confirma fala de 1–3 s: o trecho
  // protegido (com margem) cobre 0,5–3,5 s e não sobra corte.
  const energy = new Array(200).fill(0.5);
  for (let i = 20; i < 80; i++) energy[i] = 0;
  const cuts = drycut.findSilenceIntervals(energy, WINDOW, 10, [
    { start: 1, end: 3 },
  ], { ...drycut.DEFAULT_DRY_CUT_OPTIONS, margin: 0.5 });
  assert.equal(cuts.length, 0);
});

test("corte seco: sem áudio utilizável, não corta nada", () => {
  assert.deepEqual(
    drycut.findSilenceIntervals(new Array(200).fill(0), WINDOW, 10, []),
    [],
  );
  assert.deepEqual(drycut.findSilenceIntervals([], WINDOW, 10, []), []);
});

test("corte seco: a proposta diz quanto sai e quanto fica, sem aplicar nada", () => {
  const p = drycut.proposeDryCut("b1", 10, energyPattern(), WINDOW, []);
  assert.equal(p.beatId, "b1");
  assert.equal(p.silenceCount, 1);
  assert.equal(p.originalDuration, 10);
  assert.equal(p.removedSeconds, 2.5);
  assert.equal(p.newDuration, 7.5);
});

test("cortar silêncios: pausa de 0,9 s com ruído leve é proposta, fundo constante não", () => {
  const energy = new Array(200).fill(0.2);
  energy.fill(0.008, 60, 78);
  const cuts = drycut.findSilenceIntervals(energy, WINDOW, 10, []);
  assert.equal(cuts.length, 1);
  assert.ok(cuts[0].start >= 3.25 && cuts[0].end <= 3.65 + 1e-8);
  energy.fill(0.04, 60, 78);
  assert.deepEqual(drycut.findSilenceIntervals(energy, WINDOW, 10, []), []);
});

// ---- história para aplicar o corte, a velocidade e o volume ----
const clip = (id, start, duration, type = "video", assetId = "a") => ({
  id,
  assetId,
  name: id,
  type,
  start,
  duration,
  sourceIn: 0,
  sourceOut: duration,
  speed: 1,
});
const oneBeatStory = () => {
  const s = story.createStoryProject();
  const ep = story.activeEpisode(s);
  const scene = ep.scenes[0];
  scene.beats.push({
    id: "b1",
    sceneId: scene.id,
    kind: "fala",
    text: "Oi, tudo bem?",
    required: true,
    hook: true,
    speechStart: 0,
    speechEnd: 2,
    caption: { text: "Oi, tudo bem?", startOffset: 0, duration: 2 },
    clip: clip("c1", 0, 10),
  });
  return s;
};

test("legendas da fala e texto manual ficam em camadas independentes", () => {
  const s = oneBeatStory();
  const ep = story.activeEpisode(s);
  const basis = timedText.captionBasis(ep);
  const cues = timedText.captionCues([
    { timestamp: [.5, 1.5], text: " Primeira fala " },
    { timestamp: [3, 4], text: "Segunda fala" },
  ], 10);
  ep.speechCaptions = { basis, cues, kind: "auto" };
  ep.manualText = [{ id: "manual", start: 0, end: 3, text: "Título manual" }];
  const p = projectModule.createEmptyProject();
  const render = (input) => story.generateTimeline(input, p).flatMap(t => t.clips).filter(c => c.type === "text");
  assert.deepEqual(render(s).map(c => [c.text, c.start, c.y]), [
    ["Primeira fala", .5, 31], ["Segunda fala", 3, 31], ["Título manual", 0, -30],
  ]);
  assert.equal(render(ritmo.applyVolumeLevel(s, "150")).length, 3);
  const edited = ritmo.applySpeed(s, 1.25);
  assert.notEqual(timedText.captionBasis(story.activeEpisode(edited)), basis);
  assert.equal(render(edited).some(c => c.id.startsWith("speech-caption-")), false);
  assert.equal(render(edited).some(c => c.id === "manual-overlay-manual"), true);
});

test("marcação manual: seleciona intervalos em tempo do clipe, preserva fala e é reversível", () => {
  const s = oneBeatStory();
  const beat = story.allBeats(s)[0];
  const p = drycut.proposeManualDryCut(beat, [{ start: 3, end: 4 }, { start: 5, end: 6 }]);
  const result = drycut.applyDryCut(s, p);
  assert.equal(result.applied.length, 2);
  assert.equal(story.episodeDuration(result.story), 8);
  assert.match(result.story.cutLog[0].reason, /marcados manualmente/);
  const restored = [...result.cutRecordIds].reverse().reduce((draft, id) => story.restoreCut(draft, id), result.story);
  assert.equal(story.episodeDuration(restored), 10);
  assert.throws(() => drycut.proposeManualDryCut(beat, [{ start: .5, end: 1 }]), /protegida/);
  assert.throws(() => drycut.proposeManualDryCut(beat, [{ start: 3, end: 4 }, { start: 4.1, end: 5 }]), /entre os trechos/);
  const faster = { ...beat, clip: { ...beat.clip, sourceIn: 12, sourceOut: 32, speed: 2 } };
  assert.deepEqual(drycut.proposeManualDryCut(faster, [{ start: 3, end: 4 }]).cuts, [{ start: 18, end: 20 }]);
});

test("corte seco: aplicar tira só o silêncio, a fala fica inteira e o corte volta com Restaurar", () => {
  const s = oneBeatStory();
  const beat = story.allBeats(s)[0];
  const proposal = drycut.proposeDryCut(
    beat.id,
    beat.clip.duration,
    energyPattern(),
    WINDOW,
    drycut.speechSpansFromBeat(beat),
  );
  assert.equal(proposal.silenceCount, 1);
  const result = drycut.applyDryCut(s, proposal);
  assert.equal(result.applied.length, 1);
  assert.equal(result.skipped.length, 0);
  // 10 s − 2,5 s de silêncio = 7,5 s; o primeiro beat continua sendo a fala.
  assert.equal(story.episodeDuration(result.story), 7.5);
  const first = story.allBeats(result.story)[0];
  assert.equal(first.text, "Oi, tudo bem?");
  assert.equal(first.speechEnd, 2);
  assert.equal(first.clip.duration, 2.25);
  // O corte foi registrado (regra 4: nada some em silêncio).
  assert.equal(result.story.cutLog.length, 1);
  assert.match(result.story.cutLog[0].reason, /Corte seco: 2,5 s de silêncio/);
  // Restaurar devolve os 10 s.
  const restored = story.restoreCut(
    result.story,
    result.story.cutLog[0].id,
  );
  assert.equal(story.episodeDuration(restored), 10);
});

test("velocidade: 1,25× encurta a duração e reescala fala e legenda — e 1× volta", () => {
  const s = oneBeatStory();
  const faster = ritmo.applySpeed(s, 1.25);
  assert.equal(story.activeEpisode(faster).speed, 1.25);
  assert.equal(story.episodeDuration(faster), 8);
  const beat = story.allBeats(faster)[0];
  assert.equal(beat.clip.duration, 8);
  assert.equal(beat.speechEnd, 1.6);
  assert.equal(beat.caption.duration, 1.6);
  assert.equal(beat.caption.startOffset, 0);
  // Absoluta, não relativa: voltar para 1× devolve os 10 s exatos.
  const back = ritmo.applySpeed(faster, 1);
  assert.equal(story.episodeDuration(back), 10);
  assert.equal(story.allBeats(back)[0].speechEnd, 2);
  assert.equal(ritmo.episodeDurationAfterSpeed(s, 1.25), 8);
  assert.equal(ritmo.episodeDurationAfterSpeed(s, 2), 5);
});

test("volume: cinco ganhos absolutos, música na metade e compatibilidade de projetos antigos", () => {
  const s = oneBeatStory();
  const ep = story.activeEpisode(s);
  ep.scenes[0].beats.push({
    id: "b2",
    sceneId: ep.scenes[0].id,
    kind: "musica",
    text: "",
    required: false,
    hook: false,
    clip: clip("c2", 10, 5, "audio", "m"),
  });
  assert.deepEqual(ritmo.VOLUME_PRESETS.map(ritmo.volumePercent), [50, 75, 100, 125, 150]);
  let adjusted = s;
  for (const [level, gain] of [["150", 1.5], ["50", .5], ["125", 1.25], ["75", .75], ["normal", 1]]) {
    adjusted = ritmo.applyVolumeLevel(adjusted, level);
    const [video, music] = story.allBeats(adjusted);
    assert.equal(video.clip.volume, gain);
    assert.equal(music.clip.volume, gain * .5);
    assert.equal(ritmo.volumeForClip("video", level), gain);
  }
  assert.equal(ritmo.volumeForClip("audio"), 1);
  const loud = ritmo.applyVolumeLevel(s, "alto");
  assert.equal(story.activeEpisode(loud).volumeLevel, "alto");
  const beats = story.allBeats(loud);
  assert.equal(beats[0].clip.volume, 1.4);
  assert.equal(beats[1].clip.volume, 0.7);
  const low = ritmo.applyVolumeLevel(s, "baixo");
  const lowBeats = story.allBeats(low);
  assert.equal(lowBeats[0].clip.volume, 0.6);
  assert.equal(lowBeats[1].clip.volume, 0.3);
});

test("sessões v2: a ordem é Corte seco → Velocidade → Volume → Cortes → Legendas → Publicação", () => {
  assert.deepEqual(sessions.SESSION_ORDER, [
    "corte-seco",
    "dividir",
    "transicoes",
    "velocidade",
    "volume",
    "audio",
    "legendas",
    "modelos",
    "efeitos",
    "texto",
    "posicao",
    "inserir-midia",
    "camadas",
    "visual",
    "publicacao",
  ]);
  assert.equal(sessions.sessionStatus(oneBeatStory(), "corte-seco"), "em andamento");
  assert.equal(
    sessions.sessionStatus(ritmo.applySpeed(oneBeatStory(), 1.25), "velocidade"),
    "feita",
  );
});

// ---- fluxo real: o App de verdade, em jsdom + IndexedDB em memória ----
// (mesmo harness de tests/autoimport-regressao.test.mjs; o bundle vai para
// dentro do repo para o require("react") resolver no node_modules.)
import { build as esbuild } from "esbuild";
import { rm as rmDir, copyFile as copyFile2 } from "node:fs/promises";
import { pathToFileURL as fileURL } from "node:url";
import "fake-indexeddb/auto";
import { JSDOM } from "jsdom";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    const ok = fn();
    if (ok) return ok;
    if (Date.now() - start > timeout)
      throw new Error(`tempo esgotado esperando: ${label}`);
    await sleep(100);
  }
}

const appDir = join("tests", ".estrutura-v2-tmp");
await rmDir(appDir, { recursive: true, force: true });
await esbuild({
  entryPoints: ["src/App.tsx"],
  bundle: true,
  format: "cjs",
  platform: "node",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"development"' },
  outfile: join(appDir, "app.cjs"),
  external: ["canvas", "react", "react/*", "lucide-react"],
  logLevel: "warning",
});
await copyFile2(
  join("node_modules/jsdom/lib/jsdom/living/xhr/xhr-sync-worker.js"),
  join(appDir, "xhr-sync-worker.js"),
);
const bundle = await import(fileURL(join(appDir, "app.cjs")));
const App = bundle.default.default ?? bundle.default;

const dom = new JSDOM(
  `<!DOCTYPE html><html><head></head><body><div id="root"></div></body></html>`,
  { url: "http://localhost/", pretendToBeVisual: true },
);
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.localStorage = window.localStorage;
globalThis.sessionStorage = window.sessionStorage;
globalThis.HTMLElement = window.HTMLElement;
globalThis.HTMLVideoElement = window.HTMLVideoElement;
globalThis.HTMLAudioElement = window.HTMLAudioElement;
globalThis.HTMLCanvasElement = window.HTMLCanvasElement;
globalThis.HTMLImageElement = window.HTMLImageElement;
globalThis.HTMLMediaElement = window.HTMLMediaElement;
globalThis.SVGElement = window.SVGElement;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.MouseEvent = window.MouseEvent;
// IndexedDB structured clone needs native byte-backed Blobs, not jsdom wrappers.
window.File = globalThis.File;
window.Blob = globalThis.Blob;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = () => ({
  matches: false,
  media: "",
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {
    return false;
  },
});

let blobN = 0;
URL.createObjectURL = () => `blob:fake-${++blobN}`;
URL.revokeObjectURL = () => {};
window.URL.createObjectURL = URL.createObjectURL;
window.URL.revokeObjectURL = () => {};

const ctxStub = new Proxy(
  {},
  {
    get(_t, p) {
      if (p === "measureText") return () => ({ width: 0 });
      if (p === "getImageData")
        return () => ({ data: new Uint8ClampedArray(4) });
      if (p === "createLinearGradient" || p === "createPattern")
        return () => ({ addColorStop() {} });
      return () => {};
    },
    set() {
      return true;
    },
  },
);
window.HTMLCanvasElement.prototype.getContext = function (kind) {
  return kind === "2d" ? ctxStub : null;
};

// Vídeo .mov de iPhone (22,4 s): metadados falsos mas realistas.
const origCreateElement = document.createElement.bind(document);
function stubMedia(el) {
  let ct = 0;
  let paused = true;
  let src = "";
  Object.defineProperty(el, "duration", { get: () => 22.4, configurable: true });
  Object.defineProperty(el, "readyState", { get: () => 4, configurable: true });
  Object.defineProperty(el, "videoWidth", { get: () => 720, configurable: true });
  Object.defineProperty(el, "videoHeight", { get: () => 1280, configurable: true });
  Object.defineProperty(el, "seeking", { get: () => false, configurable: true });
  Object.defineProperty(el, "paused", { get: () => paused, configurable: true });
  Object.defineProperty(el, "currentTime", {
    get: () => ct,
    set: (v) => {
      ct = v;
      setTimeout(() => {
        el.dispatchEvent(new window.Event("seeked"));
        el.onseeked?.(new window.Event("seeked"));
      }, 0);
    },
    configurable: true,
  });
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (v) => {
      src = v;
      setTimeout(() => {
        el.dispatchEvent(new window.Event("loadedmetadata"));
        el.onloadedmetadata?.(new window.Event("loadedmetadata"));
        el.dispatchEvent(new window.Event("loadeddata"));
        el.onloadeddata?.(new window.Event("loadeddata"));
        el.dispatchEvent(new window.Event("canplay"));
        el.oncanplay?.(new window.Event("canplay"));
      }, 0);
    },
    configurable: true,
  });
  el.play = () => {
    paused = false;
    return Promise.resolve();
  };
  el.pause = () => {
    paused = true;
  };
  el.load = () => {};
  el.canPlayType = () => "";
}
document.createElement = function (tag, options) {
  const el = origCreateElement(tag, options);
  if (tag === "video" || tag === "audio") stubMedia(el);
  return el;
};

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");

const roots = [];
after(() => {
  for (const r of roots) r.unmount();
  return rmDir(appDir, { recursive: true, force: true });
});

function mount(id) {
  let container = document.getElementById(id);
  if (!container) {
    container = document.createElement("div");
    container.id = id;
    document.body.append(container);
  }
  const root = createRoot(container);
  roots.push(root);
  return { root, scope: container };
}

const q = (scope, sel) => scope.querySelector(sel);
const qa = (scope, sel) => [...scope.querySelectorAll(sel)];
const visibleStep = (scope) =>
  q(scope, "section.wizard-card:not(.wizard-hidden)")?.getAttribute(
    "aria-label",
  ) ?? "nenhuma";
// Todos os cards ficam montados (os demais ocultos): o botão tem que ser
// o do card VISÍVEL, senão o teste clica no botão de um passo escondido.
const visibleCard = (scope) =>
  q(scope, "section.wizard-card:not(.wizard-hidden)");
async function clickVisibleButton(scope, re, label) {
  const card = visibleCard(scope);
  assert.ok(card, "há um card visível");
  const btn = [...card.querySelectorAll("button")].find((b) =>
    re.test(b.textContent ?? ""),
  );
  assert.ok(btn, `botão ${label} existe no card visível`);
  await act(async () => {
    btn.click();
    await sleep(500);
  });
}
async function clickButton(scope, re, label) {
  const btn = qa(scope, "button").find((b) => re.test(b.textContent ?? ""));
  assert.ok(btn, `botão ${label} existe`);
  await act(async () => {
    btn.click();
    await sleep(500);
  });
}

async function importVideo(scope, name) {
  const file = new window.File([new Uint8Array(1024)], name, {
    type: "video/quicktime",
  });
  const input = q(scope, 'input[aria-label="Importar mídia"]');
  assert.ok(input, "input de importação existe");
  await act(async () => {
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
    await sleep(500);
  });
  await waitFor(
    () => qa(scope, ".asset-card").some((c) => (c.textContent ?? "").includes(name)),
    `arquivo ${name} aparecer na biblioteca`,
  );
}

test("fluxo v2: importar → Corte seco → pular → Velocidade → Volume → Cortes → Legendas → Publicação, com uma prévia só", async () => {
  const { root, scope } = mount("root-estrutura-v2");
  await act(async () => {
    root.render(React.createElement(App));
    await sleep(1200);
  });
  await waitFor(
    () =>
      qa(scope, "button").some((b) =>
        /Começar a editar vídeo/i.test(b.textContent ?? ""),
      ),
    "landing carregar",
  );
  await clickButton(scope, /Começar a editar vídeo/i, "Começar a editar vídeo");
  await importVideo(scope, "video-v2.mov");
  // O vídeo entrou na montagem e o fluxo seguiu sozinho para Corte seco.
  await waitFor(
    () =>
      qa(scope, ".asset-card").some(c => /em uso em 1 clipe/.test(c.textContent ?? "")) && /Cortar silêncios/.test(visibleStep(scope)),
    "vídeo na montagem + passo Corte seco",
  );
  assert.match(visibleStep(scope), /Cortar silêncios/);
  // No jsdom não há AudioContext: a análise falha e o card oferece o
  // caminho de pular o corte (o erro nunca é uma tela morta).
  await waitFor(
    () => /Não cortar os silêncios/.test(scope.textContent ?? ""),
    "o card de Corte seco mostra a opção de não cortar",
  );
  await clickVisibleButton(
    scope,
    /Não cortar os silêncios/,
    "Não cortar os silêncios",
  );
  await waitFor(
    () => /Dividir vídeo/.test(visibleStep(scope)),
    "pular o corte avança para Dividir vídeo",
  );
  await clickVisibleButton(scope, /Continuar para Transições/, "Continuar para Transições");
  await clickVisibleButton(scope, /Continuar para Velocidade/, "Continuar para Velocidade");

  // Velocidade: 1,25× encurta 22,4 s para 17,9 s (a linha do card mostra).
  await clickVisibleButton(scope, /1,25×/, "1,25×");
  await waitFor(
    () => /22,4 s → 17,9 s/.test(scope.textContent ?? ""),
    "a linha do card mostra 22,4 s → 17,9 s",
  );
  // Revisão em tela cheia: SÓ o vídeo + os controles + aprovar. E uma
  // prévia só no DOM inteiro (a regressão do .mov que não carregava).
  await clickVisibleButton(scope, /Ver o vídeo/, "Ver o vídeo");
  await waitFor(
    () => q(scope, ".review-overlay") !== null,
    "a revisão em tela cheia abre",
  );
  assert.equal(
    qa(scope, '[data-testid="preview-video"]').length,
    1,
    "só uma prévia no DOM (a do overlay)",
  );
  assert.ok(
    q(scope, '.review-overlay [data-testid="preview-video"]'),
    "a prévia está dentro da revisão",
  );
  // O elemento <video> entra no contêiner quando a composição fica pronta.
  await waitFor(
    () => q(scope, ".review-overlay video") !== null,
    "o vídeo está lá de verdade na revisão",
    10000,
  );
  assert.ok(
    [...q(scope, ".review-overlay").querySelectorAll("button")].some((b) =>
      /Reproduzir montagem|Pausar/.test(b.getAttribute("aria-label") ?? ""),
    ),
    "a revisão tem o botão de play",
  );
  await clickButton(scope, /Aprovar e continuar/, "Aprovar e continuar");
  await waitFor(
    () => /Volume/.test(visibleStep(scope)),
    "aprovar a velocidade avança para Volume",
  );

  // Volume: a opção máxima é 150%, e o cartão mostra o ganho ativo.
  await clickVisibleButton(scope, /^150%$/, "150%");
  await waitFor(
    () => /Volume do vídeo: 150%/.test(scope.textContent ?? ""),
    "a linha do card mostra o resultado do volume em 150%",
  );
  assert.equal(
    [...visibleCard(scope).querySelectorAll("button")]
      .find((b) => /150%/.test(b.textContent ?? ""))
      ?.getAttribute("aria-pressed"),
    "true",
    "150% está selecionado",
  );
  await clickVisibleButton(scope, /Ver o vídeo/, "Ver o vídeo");
  await waitFor(
    () => q(scope, ".review-overlay") !== null,
    "a revisão do volume abre",
  );
  await clickButton(scope, /Aprovar e continuar/, "Aprovar e continuar");
  await waitFor(() => /Áudio/.test(visibleStep(scope)), "aprovar o volume avança para Áudio");
  await clickVisibleButton(scope, /Continuar para Legendas automáticas/, "Continuar para Legendas automáticas");
  await waitFor(
    () => /Legendas automáticas/.test(visibleStep(scope)),
    "Áudio avança para Legendas automáticas",
  );
  assert.ok(q(scope, 'input[aria-label="Importar legendas SRT"]'));
  await clickVisibleButton(scope, /Continuar para Modelos/, "Continuar para Modelos");
  await waitFor(() => /Modelos/.test(visibleStep(scope)), "Modelos é um passo separado");
  await clickVisibleButton(scope, /Continuar para Efeitos de legenda/, "Continuar para Efeitos de legenda");
  await clickVisibleButton(scope, /Continuar para Texto/, "Continuar para Texto");
  await waitFor(() => /Texto/.test(visibleStep(scope)), "Texto é um passo separado");
  assert.ok(q(scope, 'textarea[placeholder="Ex.: Episódio novo!"]'));
  await clickVisibleButton(scope, /Continuar para Posição na tela/, "Continuar para Posição na tela");
  assert.equal(qa(scope, ".timeline").length, 0);
  await clickVisibleButton(scope, /Continuar para Inserir mídia/, "Continuar para Inserir mídia");
  await clickVisibleButton(scope, /Continuar para Camadas/, "Continuar para Camadas");
  await clickVisibleButton(scope, /Continuar para Efeitos do vídeo/, "Continuar para Efeitos do vídeo");
  await clickVisibleButton(scope, /Continuar para Exportação/, "Continuar para Exportação");
  await waitFor(
    () => /Exportação/.test(visibleStep(scope)),
    "chegou na Publicação",
  );
  assert.equal(qa(scope, 'select[aria-label="Preset de exportação"]').length, 0);
  // Na Exportação a prévia monta dentro do card — e continua sendo UMA só.
  assert.equal(
    qa(scope, '[data-testid="preview-video"]').length,
    1,
    "só uma prévia no DOM (a da Publicação)",
  );
});
