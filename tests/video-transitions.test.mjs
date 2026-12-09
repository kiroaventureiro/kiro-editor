import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const { outputFiles: [bundle] } = await build({
  entryPoints: ["src/editor/videoTransitions.ts"], bundle: true, write: false, format: "esm",
});
const { videoJoins, transitionWindows, transitionFrame } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));
const clip = (id, start, duration) => ({ type: "video", name: id, id, start, duration });
const track = clips => [{ type: "video", clips }];

test("transitions only attach to chronologically adjacent clips", () => {
  const a = clip("a", 0, 2), b = clip("b", 2.001, 1), c = clip("c", 3.4, 2);
  assert.deepEqual(videoJoins([c, b, a]).map(j => [j.id, j.at, j.leftNumber, j.rightNumber]), [["b", 2.001, 1, 2]]);
});
test("black and white matte are perfectly localized around each join", () => {
  const clips = [clip("a", 0, 1), clip("b", 1, 1), clip("c", 2, 1)];
  const windows = transitionWindows(track(clips), { a: "white", b: "black", c: "white" });
  assert.equal(windows.length, 2);
  assert.deepEqual(transitionFrame(windows, 1), { color: "#000", opacity: 1 });
  assert.deepEqual(transitionFrame(windows, 2), { color: "#fff", opacity: 1 });
  assert.ok(Math.abs(transitionFrame(windows, .83).opacity - .5) < 1e-8);
  assert.equal(transitionFrame(windows, 1.5), undefined);
  assert.deepEqual(transitionWindows(track(clips), { b: "none" }), []);
});
test("short sections cannot run into the adjacent transition window", () => {
  const clips = [clip("a", 0, 1), clip("b", 1, .1), clip("c", 1.1, 1)];
  const windows = transitionWindows(track(clips), { b: "black", c: "white" });
  assert.equal(windows[0].half, .05);
  assert.equal(windows[1].half, .05);
  assert.equal(transitionFrame(windows, 1.05), undefined);
});
