import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Fase 1 (revisão do assistente) — exclusão de vídeo da biblioteca:
// assetUsage / canDeleteAsset (src/editor/assets.ts). Segue o padrão dos
// demais testes: empacota os módulos TS com esbuild e importa o resultado.
const dir = await mkdtemp(join(tmpdir(), "kiro-fase1-wizard-tests-"));
await build({
  entryPoints: [
    "src/editor/assets.ts",
    "src/editor/story.ts",
    "src/editor/project.ts",
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
});
const assets = await import(pathToFileURL(join(dir, "assets.js")));
const story = await import(pathToFileURL(join(dir, "story.js")));
const { createEmptyProject } = await import(
  pathToFileURL(join(dir, "project.js"))
);
await rm(dir, { recursive: true, force: true });

const clip = (id, start, duration, assetId = "a", type = "video") => ({
  id,
  assetId,
  name: id,
  type,
  start,
  duration,
  sourceIn: 0,
  sourceOut: duration,
  speed: 1,
});

// Projeto com história: 2 cenas, 3 beats — b1 e b2 usam o asset "a",
// b3 usa o asset "b". Mesmo padrão de tests/fase1.test.mjs.
const storyProject = () => {
  const p = createEmptyProject();
  const s = story.createStoryProject();
  const ep = story.activeEpisode(s);
  const scene1 = ep.scenes[0];
  scene1.title = "Garagem";
  scene1.beats.push(
    {
      id: "b1",
      sceneId: scene1.id,
      kind: "fala",
      text: "Quem ligou essa caixinha?",
      required: true,
      hook: true,
      clip: clip("c1", 0, 10, "a"),
    },
    {
      id: "b2",
      sceneId: scene1.id,
      kind: "reacao",
      text: "",
      required: false,
      hook: false,
      clip: clip("c2", 10, 8, "a"),
    },
  );
  const scene2 = story.createScene(ep.id, "Árvore");
  scene2.beats.push({
    id: "b3",
    sceneId: scene2.id,
    kind: "fala",
    text: "Essa foi a foto mais bonita.",
    required: false,
    hook: false,
    clip: clip("c3", 18, 11, "b"),
  });
  ep.scenes.push(scene2);
  return story.applyStoryToProject(p, s);
};

test("assetUsage: asset sem uso não tem clipe nem beat", () => {
  const p = storyProject();
  assert.deepEqual(assets.assetUsage(p, "z"), {
    assetId: "z",
    clipIds: [],
    beatIds: [],
  });
  assert.equal(assets.canDeleteAsset(p, "z").inUse, false);
});

test("assetUsage: asset usado por dois beats aparece nos clipes e nos beats", () => {
  const p = storyProject();
  const usage = assets.assetUsage(p, "a");
  assert.deepEqual(usage.clipIds, ["c1", "c2"]);
  assert.deepEqual(usage.beatIds, ["b1", "b2"]);
  assert.equal(assets.canDeleteAsset(p, "a").inUse, true);
});

test("assetUsage: asset usado por um beat só aparece uma vez", () => {
  const p = storyProject();
  const usage = assets.assetUsage(p, "b");
  assert.deepEqual(usage.clipIds, ["c3"]);
  assert.deepEqual(usage.beatIds, ["b3"]);
  assert.equal(assets.canDeleteAsset(p, "b").inUse, true);
});

test("assetUsage: sem história, vale só a timeline (projeto 0.5)", () => {
  const p = createEmptyProject();
  p.story = undefined;
  p.tracks[0].clips.push(clip("c1", 0, 4, "a"), clip("c2", 4, 4, "a"));
  p.tracks[1].clips.push(clip("c9", 0, 6, "musica", "audio"));
  const usage = assets.assetUsage(p, "a");
  assert.deepEqual(usage.clipIds, ["c1", "c2"]);
  assert.deepEqual(usage.beatIds, []);
  assert.equal(assets.canDeleteAsset(p, "a").inUse, true);
  assert.equal(assets.canDeleteAsset(p, "ausente").inUse, false);
});

test("assetUsage: beat de episódio não ativo também conta como em uso", () => {
  const p = storyProject();
  const s = p.story;
  // Segundo episódio, com um beat usando o asset "c" — a timeline só
  // reflete o episódio ativo, então o clipe não aparece nos tracks, mas
  // o beat continua apontando para o asset e não pode ser órfão.
  const ep2 = story.createEpisode("Episódio 2");
  ep2.scenes[0].episodeId = ep2.id;
  ep2.scenes[0].beats.push({
    id: "b9",
    sceneId: ep2.scenes[0].id,
    kind: "fala",
    text: "Episódio dois.",
    required: false,
    hook: false,
    clip: clip("c9", 0, 5, "c"),
  });
  const next = story.applyStoryToProject(p, {
    ...s,
    episodes: [...s.episodes, ep2],
  });
  const usage = assets.assetUsage(next, "c");
  assert.deepEqual(usage.clipIds, []);
  assert.deepEqual(usage.beatIds, ["b9"]);
  assert.equal(assets.canDeleteAsset(next, "c").inUse, true);
});

test("assetUsage: clipe de texto (sem assetId) nunca conta como uso", () => {
  const p = createEmptyProject();
  p.story = undefined;
  p.tracks[2].clips.push({
    id: "text-b1",
    name: "Legenda",
    type: "text",
    start: 0,
    duration: 2,
    text: "Quem ligou essa caixinha?",
  });
  assert.equal(assets.canDeleteAsset(p, "a").inUse, false);
});
