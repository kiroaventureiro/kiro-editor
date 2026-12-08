import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles: [bundle] } = await build({
  entryPoints: ["src/editor/captionEffects.ts"], bundle: true, write: false, format: "esm",
});
const { captionFrame } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));
const still = { alpha: 1, scale: 1, offsetEm: 0 };

test("legendas existentes e sem efeito continuam estáticas", () => {
  for (const effect of [undefined, "none", "unknown"]) assert.deepEqual(captionFrame(effect, 0, 1), still);
});

test("Suave atenua as duas pontas, até em uma legenda curta", () => {
  for (const duration of [.15, 1, 3]) {
    assert.equal(captionFrame("fade", 0, duration).alpha, 0);
    assert.ok(captionFrame("fade", Math.min(.125, duration / 6), duration).alpha < 1);
    assert.equal(captionFrame("fade", duration / 2, duration).alpha, 1);
    assert.equal(captionFrame("fade", duration, duration).alpha, 0);
  }
});

test("Subida desloca apenas na entrada; Pulso cresce e volta ao tamanho normal", () => {
  assert.equal(captionFrame("rise", 0, 1).offsetEm, .6);
  assert.deepEqual(captionFrame("rise", .3, 1), still);
  assert.ok(captionFrame("pop", 0, 1).scale < 1);
  assert.ok(captionFrame("pop", .128, 1).scale > 1);
  assert.deepEqual(captionFrame("pop", .32, 1), still);
});
