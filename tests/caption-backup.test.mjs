import assert from "node:assert/strict";
import { test } from "node:test";
import "fake-indexeddb/auto";
import { build } from "esbuild";

const { outputFiles: [bundle] } = await build({
  stdin: { contents: `
    export * from "./src/editor/backup";
    export { putMedia } from "./src/editor/storage";
    export { captionBasis } from "./src/editor/timedText";
    export { createEmptyProject } from "./src/editor/project";
    export { applyStoryToProject } from "./src/editor/story";
  `, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, write: false, format: "esm",
});
const { putMedia, buildProjectBackup, openProjectBackup, captionBasis, createEmptyProject, applyStoryToProject } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));

test("complete project copies preserve corrected automatic and SRT cues, without refreshing stale ones", async () => {
  const project = createEmptyProject();
  const assetId = crypto.randomUUID();
  const blob = new Blob(["fixture"], {type:"video/webm"});
  const path = await putMedia(assetId, blob);
  project.assets = [{ id: assetId, name:"teste.webm", type:"video", duration:5, size:blob.size, path }];
  const episodes = ["auto", "srt", "auto"].map((kind,i) => {
    const ep = {
      id: `e${i}`, title:`Episódio ${i}`,
      scenes: [{id:`s${i}`, episodeId:`e${i}`, title:"Cena", purpose:"", beats:[{
        id:`b${i}`, sceneId:`s${i}`, kind:"fala", text:"", required:false, hook:false,
        clip:{id:`v${i}`, assetId, name:"teste", start:0, duration:5, type:"video"},
      }]}],
    };
    ep.speechCaptions = {
      basis: i === 2 ? "previous arrangement" : captionBasis(ep), kind,
      cues: [{id:`q${i}`, start:2, end:4, text:"A Bombom achou a pista."}],
    };
    return ep;
  });
  const story = {...project.story, episodes, activeEpisodeId:episodes[0].id};
  const source = applyStoryToProject(project,story);
  const before = JSON.stringify(source);
  const clone = await openProjectBackup(await buildProjectBackup(source));
  assert.notEqual(clone.id, source.id);
  assert.notEqual(clone.assets[0].id, assetId);
  assert.equal(JSON.stringify(source), before);
  clone.story.episodes.forEach((copied,i) => {
    assert.deepEqual(copied.speechCaptions.cues,episodes[i].speechCaptions.cues);
    assert.equal(copied.speechCaptions.kind,episodes[i].speechCaptions.kind);
    if (i < 2) assert.equal(copied.speechCaptions.basis,captionBasis(copied));
    else assert.equal(copied.speechCaptions.basis,"previous arrangement");
    const edited = applyStoryToProject(clone,{...clone.story,activeEpisodeId:copied.id});
    const cue=edited.tracks.flatMap(track=>track.clips).find(c=>c.id===`speech-caption-q${i}`);
    if (i < 2) assert.deepEqual([cue?.start,cue?.duration,cue?.text],[2,2,"A Bombom achou a pista."]);
    else assert.equal(cue,undefined);
  });
});
