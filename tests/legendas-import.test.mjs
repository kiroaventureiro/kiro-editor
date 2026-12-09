// Correção 2026-12-06 (teste do Renato no celular): o passo Escrita
// virou Legendas (o vídeo já está pronto — não se escreve fala), a
// importação já joga o vídeo na montagem (sem selecionar nada) e o
// fluxo segue para a edição, o rodapé nunca corta botão e o card não
// tem barra de rolagem visível. Asserções sobre o código-fonte (o
// comportamento em tela é coberto pelo e2e em tests/browser.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = readFileSync(join(root, "src/App.tsx"), "utf8");
const sessionsSrc = readFileSync(
  join(root, "src/editor/sessions.ts"),
  "utf8",
);
const panelSrc = readFileSync(
  join(root, "src/components/TimedTextPanels.tsx"),
  "utf8",
);
const librarySrc = readFileSync(
  join(root, "src/components/MediaLibrary.tsx"),
  "utf8",
);
const css = readFileSync(
  join(root, "src/styles/studio-fase1.css"),
  "utf8",
);

test("assistente tem 13 passos: Modelos e Efeitos separam Legendas automáticas de Texto", () => {
  assert.match(
    appSrc,
    /\{ id: "importacao", label: "Importação" \},\n  \{ id: "corte-seco", label: "Cortar silêncios" \},\n  \{ id: "dividir", label: "Dividir vídeo" \},\n  \{ id: "transicoes", label: "Transições" \},\n  \{ id: "velocidade", label: "Velocidade" \},\n  \{ id: "volume", label: "Volume" \},\n  \{ id: "audio", label: "Áudio" \},\n  \{ id: "legendas", label: "Legendas automáticas" \},\n  \{ id: "modelos", label: "Modelos" \},\n  \{ id: "efeitos", label: "Efeitos de legenda" \},\n  \{ id: "texto", label: "Texto" \},\n  \{ id: "posicao", label: "Posição na tela" \},\n  \{ id: "inserir-midia", label: "Inserir mídia" \},\n  \{ id: "camadas", label: "Camadas" \},\n  \{ id: "visual", label: "Efeitos do vídeo" \},\n  \{ id: "publicacao", label: "Exportação" \},/,
  );
  assert.ok(!appSrc.includes('"escrita"'), "o passo Escrita não existe mais");
  assert.match(appSrc, /Passo \$\{i \+ 1\} de \$\{WIZARD_STEPS.length\}/);
});

test("sessões v2: Corte seco, Velocidade, Volume, Cortes, Legendas e Publicação — nenhuma automática", () => {
  assert.match(
    sessionsSrc,
    /"corte-seco",\n  "dividir",\n  "transicoes",\n  "velocidade",\n  "volume",\n  "audio",\n  "legendas",\n  "modelos",\n  "efeitos",\n  "texto",\n  "posicao",\n  "inserir-midia",\n  "camadas",\n  "visual",\n  "publicacao",/,
  );
  assert.match(sessionsSrc, /"corte-seco": \{ id: "corte-seco", label: "Cortar silêncios", shortcut: "1", available: true \}/);
  assert.ok(!sessionsSrc.includes('| "escrita"'), "a sessão Escrita não existe mais no modelo");
  assert.match(sessionsSrc, /audio: \{ id: "audio", label: "Áudio"/);
  assert.match(
    sessionsSrc,
    /sessionStatus\(story: Story, session: SessionId\): SessionStatus/,
  );
});

test("legendas da fala ficam separadas de Texto", () => {
  assert.match(panelSrc, /export function SpeechPanel/);
  assert.match(panelSrc, /export function TextPanel/);
  assert.match(panelSrc, /caption-review/);
  assert.ok(!panelSrc.includes("session === \"escrita\""), "o painel Escrita não existe mais");
  assert.ok(!panelSrc.includes("onAddBeat"), "não há mais adicionar beat/cena no painel");
  assert.ok(!panelSrc.includes("onSetHook"), "não há mais marcar gancho no painel");
});

test("importação: o vídeo já entra na montagem e o fluxo segue para Corte seco", () => {
  // Regressão 2026-12-07: o add é verificado — se o vídeo não entrar na
  // montagem, o aviso diz isso em vez de anunciar sucesso (o teste de
  // regex anterior casava só a chamada e não via a falha silenciosa).
  // Correção 2026-12-07 (prévia que não carrega): depois de guardar, o
  // App confere se o blob voltou legível do IndexedDB.
  assert.match(appSrc, /const saved = await getMediaBlob\(assetId\);/);
  assert.match(appSrc, /if \(!add\(asset\)\) throw new Error/);
  assert.match(appSrc, /const landed = current\.current\.tracks\.some/);
  assert.match(appSrc, /não entrou na montagem/);
  assert.match(appSrc, /setStep\(1\);/);
  assert.match(appSrc, /vamos tirar os silêncios/);
  assert.ok(!appSrc.includes("onAddToTimeline"), "a seleção manual saiu do App");
  assert.ok(!librarySrc.includes("onAddToTimeline"), "a seleção manual saiu da Biblioteca");
  assert.ok(!librarySrc.includes("Adicionar ${a.name}"), "não há mais botão + por arquivo");
  assert.match(librarySrc, /já entra na[\s\S]{0,12}montagem sozinho/i);
});

test("rodapé: botões cabem dentro do card, sem corte na borda", () => {
  const footer = css.slice(css.indexOf(".wizard-card-footer {"));
  assert.match(footer.slice(0, 900), /flex-wrap: wrap/);
  assert.match(footer.slice(0, 900), /min-width: 0/);
  assert.match(footer.slice(0, 900), /white-space: normal/);
  // No celular os botões empilham, com o principal em cima e em largura total.
  const mobile = css.slice(css.indexOf("@media (max-width: 640px)"));
  assert.match(mobile, /\.wizard-card-footer \{\n    flex-direction: column;/);
  assert.match(mobile, /\.wizard-card-footer > \.primary \{\n    order: -1;/);
  assert.match(mobile, /\.wizard-card-footer > button \{\n    width: 100%;/);
});

test("sem barra de rolagem: o card não rola; só a lista interna, sem barra visível", () => {
  const card = css.slice(css.indexOf(".wizard-card {"));
  assert.match(card.slice(0, 500), /overflow: hidden/);
  assert.ok(!card.slice(0, 500).includes("overflow-y: auto"), "o card não rola por dentro");
  const body = css.slice(css.indexOf(".wizard-card .session-body {"));
  assert.match(body.slice(0, 400), /overflow-y: auto/);
  assert.match(body.slice(0, 400), /scrollbar-width: none/);
  assert.match(body.slice(0, 400), /::-webkit-scrollbar \{\n  display: none;/);
  const landing = css.slice(css.indexOf(".wizard-landing {"));
  assert.match(landing.slice(0, 400), /overflow: hidden/);
});
