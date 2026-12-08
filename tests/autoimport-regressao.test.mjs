// Regressão 2026-12-07 (auto-import): o vídeo importado tem que ENTRAR na
// montagem como primeiro beat/clipe e o fluxo seguir para Corte seco — sem
// nenhum toque extra, sem botão "usar este vídeo".
//
// Por que este teste existe: o teste anterior (tests/legendas-import.test.mjs)
// só conferia o código-fonte com regex e dizia que funcionava, enquanto no
// celular do Renato o vídeo importava mas nunca entrava na montagem. Este
// teste monta o App DE VERDADE (jsdom + IndexedDB em memória) e executa o
// fluxo inteiro: landing -> Começar a editar vídeo -> importar .mov ->
// clipe na montagem + passo Corte seco. Ele roda no `npm test` (o e2e de
// navegador, tests/browser.mjs, cobre o mesmo fluxo no Chromium).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { rm, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import "fake-indexeddb/auto";
import { JSDOM } from "jsdom";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  for (;;) {
    const ok = fn();
    if (ok) return ok;
    if (Date.now() - start > timeout)
      throw new Error(`tempo esgotado esperando: ${label}`);
    await sleep(100);
  }
}

// ---- empacota o App de verdade (mesma convenção dos outros testes) ----
// react e lucide-react ficam EXTERNOS: o bundle usa o mesmo React do teste
// (se embutir, são duas cópias e os hooks quebram). Por isso o bundle vai
// para dentro do repo — o require("react") dele resolve no node_modules.
const dir = join("tests", ".autoimport-tmp");
await rm(dir, { recursive: true, force: true });
await build({
  entryPoints: ["src/App.tsx"],
  bundle: true,
  format: "cjs",
  platform: "node",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"development"' },
  outfile: join(dir, "app.cjs"),
  external: ["canvas", "react", "react/*", "lucide-react"],
  logLevel: "warning",
});
// O jsdom resolve o worker de XHR síncrono ao lado do bundle.
await copyFile(
  join("node_modules/jsdom/lib/jsdom/living/xhr/xhr-sync-worker.js"),
  join(dir, "xhr-sync-worker.js"),
);
const bundle = await import(pathToFileURL(join(dir, "app.cjs")));
// Bundle CJS: namespace.default é o module.exports, que carrega o App em .default.
const App = bundle.default.default ?? bundle.default;

// ---- janela de navegador falsa (jsdom) + stubs de mídia/canvas ----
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
  return rm(dir, { recursive: true, force: true });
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
  // A importação é assíncrona (ler metadados, gravar no IndexedDB): espera
  // FORA do act, como o app faz na vida real — os estados assentam sozinhos.
  await waitFor(
    () => qa(scope, ".asset-card").some((c) => (c.textContent ?? "").includes(name)),
    `arquivo ${name} aparecer na biblioteca`,
  );
}

test("importar vídeo entra na montagem e o fluxo vai para Corte seco (projeto novo)", async () => {
  const { root, scope } = mount("root-regressao-1");
  await act(async () => {
    root.render(React.createElement(App));
    await sleep(1200);
  });
  await waitFor(
    () => qa(scope, "button").some((b) => /Começar a editar vídeo/i.test(b.textContent ?? "")),
    "landing carregar",
  );
  await clickButton(scope, /Começar a editar vídeo/i, "Começar a editar vídeo");
  await importVideo(scope, "video-novo.mov");
  await waitFor(
    () =>
      qa(scope, ".clip").length === 1 && /Cortar silêncios/.test(visibleStep(scope)),
    "vídeo na montagem + passo Corte seco",
  );
  assert.equal(qa(scope, ".asset-card").length, 1, "o vídeo aparece na biblioteca");
  assert.equal(qa(scope, ".clip").length, 1, "o vídeo entrou na montagem como clipe");
  assert.match(visibleStep(scope), /Cortar silêncios/, "o fluxo seguiu sozinho para Corte seco");
  assert.match(
    q(scope, ".notice span")?.textContent ?? "",
    /já na montagem/,
    "o aviso confirma que o vídeo entrou na montagem",
  );
  // A montagem tem duração: o vídeo está editável, não é um card vazio.
  // (A duração aparece no clipe da timeline, "22.4 s"; a prévia, que
  // mostrava "22,40 s", não monta mais neste passo — só na revisão.)
  assert.match(scope.textContent, /22[,.]4 s/, "a montagem tem 22,4 s de vídeo");
});

test("importar vídeo entra na montagem (projeto salvo + novo episódio)", async () => {
  // Segunda instância do App na mesma janela: carrega o projeto salvo do
  // teste anterior (IndexedDB + localStorage compartilhados), como o
  // celular do Renato ao reabrir o editor.
  const { root, scope } = mount("root-regressao-2");
  await act(async () => {
    root.render(React.createElement(App));
    await sleep(1200);
  });
  await waitFor(
    () => qa(scope, ".asset-card").length === 1,
    "projeto salvo carregar com o vídeo anterior",
  );
  await clickButton(scope, /Começar a editar vídeo/i, "Começar a editar vídeo");
  await waitFor(
    () => (q(scope, ".notice span")?.textContent ?? "").includes("Novo episódio criado"),
    "novo episódio criado",
  );
  // Episódio novo e vazio: a montagem NÃO pode mostrar o clipe do episódio anterior.
  assert.equal(
    qa(scope, ".clip").length,
    0,
    "episódio novo começa com a montagem vazia",
  );
  await importVideo(scope, "video-segundo.mov");
  await waitFor(
    () =>
      qa(scope, ".asset-card").length === 2 &&
      qa(scope, ".clip").length === 1 &&
      /Cortar silêncios/.test(visibleStep(scope)),
    "segundo vídeo na montagem + passo Corte seco",
  );
  assert.equal(qa(scope, ".asset-card").length, 2, "dois vídeos na biblioteca");
  assert.equal(qa(scope, ".clip").length, 1, "só o vídeo do episódio ativo na montagem");
  const cards = qa(scope, ".asset-card").map((c) => c.textContent ?? "");
  assert.ok(
    cards.some((t) => t.includes("video-segundo.mov") && t.includes("em uso em 1 clipe(s)")),
    "o vídeo importado agora está em uso na montagem",
  );
  assert.ok(
    cards.some((t) => t.includes("video-novo.mov") && !t.includes("em uso")),
    "o vídeo do episódio anterior não está na montagem atual",
  );
  assert.match(visibleStep(scope), /Cortar silêncios/, "o fluxo seguiu sozinho para Corte seco");
});
