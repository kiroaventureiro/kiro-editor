import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const { outputFiles: [bundle] } = await build({
  stdin: { contents: 'export * from "./src/editor/videoSections"; export { applyStoryToProject } from "./src/editor/story"; export { captionBasis } from "./src/editor/timedText";', resolveDir: process.cwd(), loader: "ts" },
  bundle: true, write: false, format: "esm",
});
const { divideVideo, captionBasis, applyStoryToProject } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));
test("divisão preserva o intervalo original e legendas corrigidas", () => {
  const beat = { id: "b", sceneId: "s", kind: "fala", text: "fala", required: true, hook: true, gapBefore: .25,
    speechStart: .2, speechEnd: 3.8,
    clip: { id: "clip", type: "video", start: 0, duration: 4, sourceIn: 10, sourceOut: 16, speed: 1.5, assetId: "vid" } };
  const ep = { id: "e", scenes: [{ id: "s", beats: [beat] }] };
  const cues = [{start: 1, end: 3, id: "c", text: "Correção"}];
  ep.speechCaptions = { basis: captionBasis(ep), cues, kind: "auto" };
  const story = { version: 1, activeEpisodeId: "e", episodes: [ep], cutLog: [] };
  assert.strictEqual(divideVideo(story, "clip", .26).story, story);
  const result = divideVideo(story, "clip", 2.25);
  const [next] = result.story.episodes;
  const [left, right] = next.scenes[0].beats;
  assert.equal(left.clip.id, "clip");
  assert.equal(right.clip.id, result.secondId);
  assert.equal(left.clip.duration + right.clip.duration, 4);
  assert.equal(left.clip.sourceIn, 10);
  assert.equal(left.clip.sourceOut, 13);
  assert.equal(right.clip.sourceIn, 13);
  assert.equal(right.clip.sourceOut, 16);
  assert.equal(right.gapBefore, 0);
  assert.strictEqual(next.speechCaptions.cues, cues);
  assert.equal(next.speechCaptions.basis, captionBasis(next));
  assert.equal(result.story.cutLog.length, 0);
});

test("frase vinculada acompanha a duração e a posição do trecho", () => {
  const clips = [1, 2].map(i => ({ id: `v${i}`, type: "video", name: "vídeo", start: 0, duration: 2, speed: 1.25 }));
  const beats = clips.map((clip, i) => ({ id: `b${i}`, sceneId: "s", kind: "fala", text: "", required: false, hook: false, clip }));
  const episode = { id: "e", scenes: [{ id: "s", beats }],
    manualText: [{ id: "t", sectionId: "v2", start: 2.5, end: 5, text: "Só neste trecho" }] };
  const story = { version: 1, activeEpisodeId: "e", episodes: [episode], cutLog: [] };
  const next = applyStoryToProject({ tracks: [], settings: {} }, story);
  const rendered = next.tracks.flatMap(t => t.clips).find(c => c.id === "manual-overlay-t");
  assert.equal(rendered.start, 2);
  assert.equal(rendered.duration, 2);
});

test("dividir um trecho com foto e vídeo mantém a camada única e todo o tempo coberto", () => {
  const clips = [1, 2].map(i => ({ id: `v${i}`, type: "video", name: "vídeo", start: 0, duration: 4 }));
  const beats = clips.map((clip, i) => ({ id: `b${i}`, sceneId: "s", kind: "fala", text: "", required: false, hook: false, clip }));
  const shared = { sectionId: "v2", name: "Inserção", x: 0, y: 0, scale: .5 };
  const ep = { id: "e", scenes: [{ id: "s", beats }], mediaLayers: [
    { ...shared, id: "photo", assetId: "photo-file", kind: "image" },
    { ...shared, id: "moving", assetId: "moving-file", kind: "video", mediaDuration: 3.5 },
    { ...shared, id: "other", assetId: "other-file", kind: "image", sectionId: "v1" },
  ] };
  const story = { version: 1, activeEpisodeId: "e", episodes: [ep], cutLog: [] };
  const first = divideVideo(story, "v2", 6);
  const second = divideVideo(first.story, first.secondId, 7);
  const third = divideVideo(second.story, "v2", 4.5);
  const output = s => applyStoryToProject({tracks: [], settings: {}}, s).tracks.find(t => t.type === "overlay").clips;
  assert.deepEqual(output(third.story), output(story), "continuous source times and order survive every split");
  assert.equal(third.story.episodes[0].mediaLayers[0].continuedSectionIds.length, 3);
  assert.equal(third.story.episodes[0].mediaLayers[2].continuedSectionIds, undefined);
});
