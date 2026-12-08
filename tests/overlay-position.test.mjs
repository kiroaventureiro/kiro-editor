import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const { outputFiles: [bundle] } = await build({
  entryPoints: ["src/editor/timedText.ts"], bundle: true, write: false, format: "esm",
});
const { timedTextClip } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));
const title = { id: "title", start: 0, end: 2, text: "Título" };
const subtitle = { ...title, id: "subtitle", text: "Legenda" };
test("defaults preserve the prior layout and the two layers remain independent", () => {
  assert.equal(timedTextClip(title, true).y, -30);
  assert.equal(timedTextClip(subtitle, false).y, 31);
  const topSubtitle = timedTextClip(subtitle, false, "neon", "fade", "top");
  assert.equal(topSubtitle.y, -30);
  assert.equal(topSubtitle.captionEffect, "fade");
  assert.equal(topSubtitle.letterStyle, "neon");
  const middleTitle = timedTextClip({ ...title, position: "middle" }, true, "neon", "fade", "top");
  assert.equal(middleTitle.y, 0);
  assert.equal(middleTitle.captionEffect, undefined);
  assert.equal(timedTextClip({ ...title, id: "second", position: "bottom" }, true).y, 31);
});
