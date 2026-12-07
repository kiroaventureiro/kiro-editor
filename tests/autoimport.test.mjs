// Regressão 2026-12-07 (auto-import): o vídeo importado tem que ENTRAR na
// montagem como primeiro beat/clipe, sem nenhum toque extra — e o episódio
// novo e vazio não pode mostrar o clipe do episódio anterior.
//
// O teste anterior (tests/legendas-import.test.mjs) só conferia o código-fonte
// com regex ("existe a linha `for (const asset of imported) add(asset)`") e
// por isso dizia que funcionava enquanto no celular do Renato o vídeo
// importava mas nunca entrava na montagem. Estes testes executam a sequência
// real da importação na camada de estado (as mesmas funções que o App usa)
// e conferem o RESULTADO: beat criado, clipe na trilha, duração certa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "kiro-autoimport-tests-"));
await build({
  entryPoints: [
    "src/editor/story.ts",
    "src/editor/project.ts",
    "src/editor/operations.ts",
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
});
const story = await import(pathToFileURL(join(dir, "story.js")));
const { createEmptyProject } = await import(
  pathToFileURL(join(dir, "project.js"))
);
const { projectDuration } = await import(
  pathToFileURL(join(dir, "operations.js"))
);
await rm(dir, { recursive: true, force: true });

const {
  activeEpisode,
  addBeat,
  addScene,
  applyStoryToProject,
  createEpisode,
  createStoryProject,
  ensureImportTarget,
  generateTimeline,
} = story;

// A sequência exata que o `add` do App executa ao importar um arquivo:
// destino garantido -> beat com o clipe do vídeo -> história aplicada.
function importarVideo(project, asset) {
  const clip = {
    id: "clip-importado",
    assetId: asset.id,
    name: asset.name,
    type: "video",
    start: 0,
    duration: asset.duration,
    sourceIn: 0,
    sourceOut: asset.duration,
    volume: 1,
    speed: 1,
  };
  const base = project.story ?? story.migrateLegacyProject(project);
  const { story: withTarget, sceneId } = ensureImportTarget(base);
  const result = addBeat(withTarget, sceneId, {
    kind: "fala",
    clip,
    text: "",
  });
  assert.ok(result.beatId, "o beat do vídeo importado tem que ser criado");
  return applyStoryToProject(project, result.story);
}

const videoAsset = (id, duration = 22.4) => ({
  id,
  name: `${id}.mov`,
  type: "video",
  size: 1024,
  duration,
  path: `blob:${id}`,
});

test("importar vídeo num projeto novo: entra na montagem como primeiro beat", () => {
  const project = createEmptyProject();
  const next = importarVideo(project, videoAsset("video-novo"));
  const videoTrack = next.tracks.find((t) => t.type === "video");
  assert.equal(videoTrack.clips.length, 1);
  assert.equal(videoTrack.clips[0].assetId, "video-novo");
  assert.equal(videoTrack.clips[0].duration, 22.4);
  assert.equal(projectDuration(next), 22.4);
  assert.equal(activeEpisode(next.story).scenes[0].beats.length, 1);
});

test("ensureImportTarget cria episódio e cena quando não existem", () => {
  const vazio = { ...createStoryProject(), episodes: [], activeEpisodeId: "" };
  const { story: s1, sceneId: c1 } = ensureImportTarget(vazio);
  assert.equal(s1.episodes.length, 1);
  assert.ok(c1, "cena criada para o episódio novo");
  assert.equal(s1.episodes[0].scenes.length, 1);

  const semCena = createStoryProject();
  semCena.episodes[0].scenes = [];
  const { story: s2, sceneId: c2 } = ensureImportTarget(semCena);
  assert.equal(s2.episodes[0].scenes.length, 1);
  assert.equal(s2.episodes[0].scenes[0].id, c2);
});

test("ensureImportTarget numa história normal devolve a última cena", () => {
  const s = createStoryProject();
  const s2 = addScene(s, s.episodes[0].id, "Cena 2").story;
  const { sceneId } = ensureImportTarget(s2);
  assert.equal(sceneId, s2.episodes[0].scenes[1].id);
});

test("episódio novo e vazio não mostra o clipe do episódio anterior", () => {
  // É o que o Renato via: criava "Episódio 2" e a montagem continuava
  // mostrando o vídeo do Episódio 1, como se ainda estivesse editando ele.
  const project = createEmptyProject();
  const comVideo = importarVideo(project, videoAsset("video-1", 10));
  assert.equal(
    generateTimeline(comVideo.story, comVideo).find((t) => t.type === "video")
      .clips.length,
    1,
  );
  const ep2 = createEpisode("Episódio 2");
  ep2.scenes[0].episodeId = ep2.id;
  const story2 = {
    ...comVideo.story,
    episodes: [...comVideo.story.episodes, ep2],
    activeEpisodeId: ep2.id,
  };
  const tracks = generateTimeline(story2, comVideo);
  assert.equal(
    tracks.find((t) => t.type === "video")?.clips.length ?? 0,
    0,
    "episódio vazio tem montagem vazia, não o clipe do episódio anterior",
  );
});

test("importar no 2º episódio: o clipe vai para o episódio ativo", () => {
  const project = createEmptyProject();
  const comVideo = importarVideo(project, videoAsset("video-1", 10));
  const ep2 = createEpisode("Episódio 2");
  ep2.scenes[0].episodeId = ep2.id;
  const project2 = {
    ...comVideo,
    story: {
      ...comVideo.story,
      episodes: [...comVideo.story.episodes, ep2],
      activeEpisodeId: ep2.id,
    },
  };
  const next = importarVideo(project2, videoAsset("video-2", 8));
  const videoTrack = next.tracks.find((t) => t.type === "video");
  assert.equal(videoTrack.clips.length, 1, "só o vídeo do episódio ativo");
  assert.equal(videoTrack.clips[0].assetId, "video-2");
  assert.equal(activeEpisode(next.story).scenes[0].beats.length, 1);
  assert.equal(next.story.episodes[0].scenes[0].beats.length, 1);
});

test("addBeat sem cena devolve beatId vazio (o App não pode depender disso)", () => {
  const s = createStoryProject();
  const result = addBeat(s, "cena-que-nao-existe", { kind: "fala" });
  assert.equal(result.beatId, "");
});
