import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles: [bundle] } = await build({
  entryPoints: ["src/editor/letterStyles.ts"], bundle: true, write: false, format: "esm",
});
const { letterStyle, letterColor, COLOR_MODEL_IDS, LETTER_STYLE_IDS } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64")
);

test("as duas paletas trocam de cor na mesma frase e não aparecem no seletor de texto manual", () => {
  for (const id of COLOR_MODEL_IDS) {
    const style = letterStyle(id);
    assert.equal(new Set(style.palette).size, 3);
    assert.ok(!LETTER_STYLE_IDS.includes(id));
    assert.deepEqual([0, .4, .8].map(t => letterColor(style, t, 1)), style.palette);
    assert.equal(letterColor(style, .4, .5), style.color);
  }
});

test("modelos anteriores não mudam de cor", () => {
  for (const id of LETTER_STYLE_IDS) {
    const style = letterStyle(id);
    assert.equal(letterColor(style, 2, 3), style.color);
  }
});
