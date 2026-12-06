import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Mesma convenção de tests/operations.test.mjs: empacota os módulos TS e
// importa o resultado. Para rodar, o script "test" do package.json precisa
// aceitar todos os testes: "node --test tests/*.test.mjs".
const dir = await mkdtemp(join(tmpdir(), "kiro-redesign-tests-"));
await build({
  entryPoints: [
    "src/editor/timeparse.ts",
    "src/editor/exportPresets.ts",
    "src/editor/plan.ts",
    "src/editor/project.ts",
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
});
const { parseTimeInput, parseDecimal } = await import(
  pathToFileURL(join(dir, "timeparse.js"))
);
const { EXPORT_PRESETS, defaultPresetFor } = await import(
  pathToFileURL(join(dir, "exportPresets.js"))
);
const { canExportResolution, currentPlan } = await import(
  pathToFileURL(join(dir, "plan.js"))
);
const { createEmptyProject } = await import(
  pathToFileURL(join(dir, "project.js"))
);

test("campo de tempo aceita ponto e vírgula como decimal", () => {
  assert.equal(parseTimeInput("16.75", 33.5).value, 16.75);
  assert.equal(parseTimeInput("16,75", 33.5).value, 16.75);
  assert.equal(parseTimeInput("1:16.75", 120).value, 76.75);
  assert.equal(parseTimeInput("1:16", 120).value, 76);
  assert.equal(parseTimeInput("90", 120).value, 90);
});

test("campo de tempo avisa quando limita para o fim, em vez de limitar em silêncio", () => {
  const result = parseTimeInput("1675", 33.5);
  assert.equal(result.ok, true);
  assert.equal(result.value, 33.5);
  assert.equal(result.clamped, true);
  assert.equal(parseTimeInput("16.75", 33.5).clamped, false);
});

test("campo de tempo rejeita texto inválido", () => {
  assert.equal(parseTimeInput("abc", 33.5).ok, false);
  assert.equal(parseTimeInput("1:2:3", 120).ok, false);
  assert.equal(parseTimeInput("-5", 33.5).ok, false);
});

test("separador de milhar não vira segundos", () => {
  assert.equal(parseDecimal("1.234,56"), 1234.56);
  assert.equal(parseDecimal("16.75"), 16.75);
  assert.equal(parseDecimal("16,75"), 16.75);
});

test("novo projeto nasce vertical 9:16 (Reel)", () => {
  const p = createEmptyProject();
  assert.equal(p.settings.aspectRatio, "9:16");
  assert.equal(p.settings.width, 1080);
  assert.equal(p.settings.height, 1920);
});

test("preset padrão de exportação segue o formato do projeto", () => {
  const vertical = defaultPresetFor({
    width: 1080,
    height: 1920,
    fps: 30,
    aspectRatio: "9:16",
  });
  assert.equal(vertical.id, "reels-1080");
  assert.equal(vertical.resolution, 1080);
  const wide = defaultPresetFor({
    width: 1920,
    height: 1080,
    fps: 30,
    aspectRatio: "16:9",
  });
  assert.equal(wide.id, "youtube-1080");
  assert.ok(EXPORT_PRESETS.length >= 3);
});

test("plano gratuito exporta até 1080p; 4K é Pro", () => {
  assert.equal(currentPlan(), "free");
  assert.equal(canExportResolution(1080), true);
  assert.equal(canExportResolution(720), true);
  assert.equal(canExportResolution(2160), false);
});

process.on("exit", () => {});
await rm(dir, { recursive: true, force: true });
