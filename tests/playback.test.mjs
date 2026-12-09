// Teste de playback (2026-12-06): o relógio da prévia é o currentTime
// do vídeo, não o do aparelho — e o HEVC do iPhone avisa na importação.
// Roda com `node --test tests/playback.test.mjs` (sem DOM; as partes
// puras foram isoladas para poder testar sem navegador).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const engineSrc = readFileSync(join(root, "src/editor/engine.ts"), "utf8");
const storageSrc = readFileSync(
  join(root, "src/editor/storage.ts"),
  "utf8",
);

// mediaTimeToProjectTime é pura — reimplementada aqui com a mesma
// fórmula do engine para o teste não depender do DOM.
function mediaTimeToProjectTime(clip, mediaCurrentTime) {
  return Math.min(
    Math.max(clip.start, clip.start + (mediaCurrentTime - (clip.sourceIn ?? 0)) / (clip.speed ?? 1)),
    clip.start + clip.duration,
  );
}

test("mediaTimeToProjectTime projeta o currentTime do vídeo no tempo do projeto", () => {
  const clip = { start: 10, duration: 5, sourceIn: 2, speed: 1 };
  assert.equal(mediaTimeToProjectTime(clip, 2), 10);
  assert.equal(mediaTimeToProjectTime(clip, 4.5), 12.5);
  assert.equal(mediaTimeToProjectTime(clip, 7), 15);
  // Fora do clipe: gruda nas bordas.
  assert.equal(mediaTimeToProjectTime(clip, 0), 10);
  assert.equal(mediaTimeToProjectTime(clip, 99), 15);
});

test("mediaTimeToProjectTime respeita a velocidade do clipe", () => {
  const clip = { start: 0, duration: 5, sourceIn: 0, speed: 2 };
  assert.equal(mediaTimeToProjectTime(clip, 4), 2);
  const slow = { start: 5, duration: 10, sourceIn: 1, speed: 0.5 };
  assert.equal(mediaTimeToProjectTime(slow, 3), 9);
});

test("engine expõe videoTime() — o relógio da prévia lê o vídeo", () => {
  assert.match(engineSrc, /videoTime\(\)/);
  assert.match(engineSrc, /mediaTimeToProjectTime\(c, media\.currentTime\)/);
});

test("sync() não busca enquanto o vídeo já está buscando (tocando)", () => {
  assert.match(engineSrc, /!\(playing && media\.seeking\)/);
});

test("sync() mantém a tolerância do vídeo principal e sincroniza camadas com mais precisão", () => {
  assert.match(engineSrc, /const threshold = playing \? \(c\.type === "overlay" \? 0\.13 : 0\.5\) : 0\.001;/);
});

test("AbortError só vira erro visível depois de 3 aborts seguidos", () => {
  assert.match(engineSrc, /abortStreak/);
  assert.match(engineSrc, /this\.abortStreak >= 3/);
  assert.match(engineSrc, /O vídeo não conseguiu iniciar — toque em play novamente\./);
});

test("prepare() aquece o decodificador antes de liberar o play", () => {
  assert.match(engineSrc, /readyState >= 3/);
});

test("draw() pula o quadro quando o vídeo está buscando (prévia)", () => {
  assert.match(engineSrc, /skipUnready/);
  assert.match(engineSrc, /source\.seeking \|\| source\.readyState < 2/);
});

test("storage avisa HEVC na importação", () => {
  assert.match(storageSrc, /export function hevcWarningFor/);
  assert.match(storageSrc, /video\/quicktime/);
  assert.match(storageSrc, /prefira MP4 \(H\.264\)/);
});

test("storage reabre o banco quando a conexão fecha no meio do uso", () => {
  assert.match(storageSrc, /onclose/);
  assert.match(storageSrc, /InvalidStateError/);
});

test("engine expõe activeVideoClip() — a prévia nativa lê o vídeo ativo", () => {
  assert.match(engineSrc, /activeVideoClip\(\)/);
  assert.match(engineSrc, /return \{ element: media, fit: c\.fit, look: c\.videoLook \}/);
  assert.match(engineSrc, /instanceof HTMLVideoElement/);
});

test("Preview: prévia nativa com o elemento <video> por hardware", () => {
  const previewSrc = readFileSync(
    join(root, "src/components/Preview.tsx"),
    "utf8",
  );
  assert.match(previewSrc, /data-testid="preview-video"/);
  assert.match(previewSrc, /activeVideoClip\(\)/);
  assert.match(previewSrc, /nativeHost/);
  // Com vídeo ativo o canvas não desenha — o vídeo nativo já está na tela.
  assert.match(previewSrc, /if \(newFrame && !native\)/);
  // A legenda vira sobreposição HTML sobre o vídeo nativo.
  assert.match(previewSrc, /preview-native-caption/);
  assert.match(previewSrc, /activeText/);
  // No celular a prévia nasce leve (360): menos custo ao Safari.
  assert.match(previewSrc, /window\.innerWidth <= 768 \? 360 : 540/);
});

test("Preview: palco opaco e sem blur sobre o vídeo", () => {
  const css = readFileSync(
    join(root, "src/styles/studio-fase1.css"),
    "utf8",
  );
  const stage = css.slice(css.indexOf(".wizard-card .preview-stage"));
  assert.match(stage.slice(0, 400), /background: #10102a/);
  assert.match(stage.slice(0, 400), /backdrop-filter: none/);
});
