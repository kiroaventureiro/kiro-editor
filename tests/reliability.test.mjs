import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import "fake-indexeddb/auto";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { openProjectBackup, buildProjectBackup } from "./src/editor/backup";
      export { deleteProject, saveProject, getProject, listProjects, putMedia, getMediaBlob, mediaTypeFor } from "./src/editor/storage";
      export { createEmptyProject } from "./src/editor/project";
      export { activeEpisode, applyStoryToProject, restoreCut, removeBeat } from "./src/editor/story";
      export { proposeDryCutForBeat, applyDryCut, DEFAULT_DRY_CUT_OPTIONS } from "./src/editor/drycut";
      export { Composition } from "./src/editor/engine";
    `,
    resolveDir: process.cwd(),
  },
  write: false, bundle: true, format: "esm", platform: "node",
});
const app = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const local = new Map();
Object.defineProperty(globalThis, "localStorage", {
  value: { setItem: (k,v) => local.set(k,v), getItem: k => local.get(k), removeItem: k => local.delete(k) },
});
const video = (duration = 10, sourceIn = 0, speed = 1) => ({
  id: "clip", assetId: "sample", name: "fala.mov", type: "video", start: 0, duration, sourceIn, sourceOut: sourceIn + duration * speed, speed,
});
function projectWithBeat() {
  const p = app.createEmptyProject();
  p.assets = [{ id: "sample", type: "video", name: "fala.mov", path: "", duration: 20 }];
  const scene = app.activeEpisode(p.story).scenes[0];
  scene.beats.push({ id: "beat", sceneId: scene.id, kind: "fala", text: "", required: false, hook: false, clip: video() });
  return app.applyStoryToProject(p, p.story);
}

test("MOV without a supplied MIME is still passed to native decoding", () => {
  assert.equal(app.mediaTypeFor({ name: "Fala.MOV", type: "" }), "video");
  assert.equal(app.mediaTypeFor({ name: "Fala.mov", type: "application/octet-stream" }), "video");
  assert.equal(app.mediaTypeFor({ name: "desconhecido.txt", type: "" }), undefined);
  assert.equal(app.mediaTypeFor({ name: "desconhecido.mov", type: "text/plain" }), undefined);
});

test("a complete backup round-trips bytes, clip ranges, and archived cuts as an independent copy", async () => {
  let p = projectWithBeat();
  p.name = "Reel principal";
  const media = new Blob([new Uint8Array([3, 9, 14, 21])], { type: "video/quicktime" });
  await app.putMedia("sample", media);
  p = app.applyStoryToProject(p, app.removeBeat(p.story, "beat").story);
  p.assets[0].archived = true;
  await app.saveProject(p);
  const backup = await app.buildProjectBackup(p);
  const reopened = await app.openProjectBackup(backup);
  const fromDisk = await app.getProject(reopened.id);
  assert.notEqual(fromDisk.id, p.id);
  assert.notEqual(fromDisk.assets[0].id, p.assets[0].id);
  assert.equal(fromDisk.assets[0].archived, true);
  assert.equal(fromDisk.story.cutLog[0].beat.clip.assetId, fromDisk.assets[0].id);
  const restored = app.restoreCut(fromDisk.story, fromDisk.story.cutLog[0].id);
  assert.equal(app.activeEpisode(restored).scenes[0].beats[0].clip.duration, 10);
  await app.deleteProject(p.id);
  assert.equal(await app.getMediaBlob("sample"), undefined);
  const copied = await app.getMediaBlob(fromDisk.assets[0].id);
  assert.deepEqual(new Uint8Array(await copied.arrayBuffer()), new Uint8Array([3, 9, 14, 21]));
  assert.equal(copied.type, "video/quicktime");
  const count = (await app.listProjects()).length;
  await assert.rejects(() => app.openProjectBackup(backup.slice(0, backup.size - 1)), /incompleta/i);
  assert.equal((await app.listProjects()).length, count);
  await app.deleteProject(fromDisk.id);
});

test("deleting a legacy copy does not erase media another project still uses", async () => {
  const p = projectWithBeat();
  const twin = { ...p, id: crypto.randomUUID() };
  await app.putMedia("sample", new Blob(["media"]));
  await app.saveProject(p);
  await app.saveProject(twin);
  await app.deleteProject(twin.id);
  assert.equal(await (await app.getMediaBlob("sample")).text(), "media");
  await app.deleteProject(p.id);
  assert.equal(await app.getMediaBlob("sample"), undefined);
});

test("dry cut maps only the remaining source range and measures savings after speed", () => {
  const p = projectWithBeat();
  const beat = app.activeEpisode(p.story).scenes[0].beats[0];
  beat.clip = video(5, 4, 2);
  beat.speechStart = 3.5;
  beat.speechEnd = 5;
  const e = Array(300).fill(.6);
  e.fill(0, 0, 60);         // First 3 seconds already trimmed out.
  e.fill(0, 120, 200);      // Source silence from 6 to 10.
  const q = app.proposeDryCutForBeat(beat, e, .05, { ...app.DEFAULT_DRY_CUT_OPTIONS, margin: .5 });
  assert.equal(q.silenceCount, 1);
  assert.ok(Math.abs(q.cuts[0].start - 7) < .001);
  assert.ok(Math.abs(q.cuts[0].end - 9) < .001);
  assert.ok(Math.abs(q.removedSeconds - 1) < .001);
  const patched = app.applyDryCut(p.story, { ...q, cuts: [
    { start: 0, end: 3 }, ...q.cuts, { start: 12, end: 14 },
  ]});
  assert.equal(patched.applied.length, 1);
  assert.equal(patched.skipped.length, 2);
  const beats = app.activeEpisode(patched.story).scenes[0].beats;
  assert.equal(beats[0].clip.sourceIn, 4);
  assert.ok(Math.abs(beats.reduce((s,b) => s+b.clip.duration,0) - 4) < .001);
  const restored = app.restoreCut(patched.story, patched.cutRecordIds[0]);
  assert.ok(Math.abs(app.activeEpisode(restored).scenes[0].beats.reduce((s,b) => s+b.clip.duration,0) - 5) < .001);
});

test("pressing play again clears a previous failure; pausing ignores a canceled start", async () => {
  class Media {
    currentTime = 0;
    duration = 10;
    paused = true;
    seeking = false;
    fail = true;
    play() {
      if (this.fail) return Promise.reject(new DOMException("recusado", "NotAllowedError"));
      this.paused = false;
      return Promise.resolve();
    }
    pause() { this.paused = true; }
  }
  globalThis.HTMLMediaElement = Media;
  const c = new app.Composition(projectWithBeat(), {});
  const media = new Media();
  c.resources.set("clip", media);
  c.sync(0, true);
  await new Promise(r => setImmediate(r));
  assert.throws(() => c.sync(0, true), /Reprodução interrompida/);
  c.retryPlayback();
  media.fail = false;
  c.sync(0, true);
  await new Promise(r => setImmediate(r));
  assert.equal(media.paused, false);
  media.pause();
  media.fail = true;
  c.sync(0, true);
  c.pause();
  await new Promise(r => setImmediate(r));
  assert.doesNotThrow(() => c.sync(0, false));
});
