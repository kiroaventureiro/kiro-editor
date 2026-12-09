import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Fase 1 — o design das sessões em código: beats e cenas editáveis,
// divisão com a regra da cauda da palavra, legendas SRT anexadas aos
// beats, painéis automáticos e presets com dimensões reais.
const dir = await mkdtemp(join(tmpdir(), "kiro-fase1-tests-"));
await build({
  entryPoints: [
    "src/editor/story.ts",
    "src/editor/sessions.ts",
    "src/editor/project.ts",
    "src/editor/exportPresets.ts",
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
});
const story = await import(pathToFileURL(join(dir, "story.js")));
const sessions = await import(pathToFileURL(join(dir, "sessions.js")));
const { createEmptyProject } = await import(
  pathToFileURL(join(dir, "project.js"))
);
const { presetsFor, presetById } = await import(
  pathToFileURL(join(dir, "exportPresets.js"))
);
await rm(dir, { recursive: true, force: true });

const clip = (id, start, duration, type = "video") => ({
  id,
  assetId: "a",
  name: id,
  type,
  start,
  duration,
  sourceIn: 0,
  sourceOut: duration,
  speed: 1,
});

// Projeto com história: 2 cenas, 3 beats de vídeo (10 s, 8 s, 11 s).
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
      clip: clip("c1", 0, 10),
    },
    {
      id: "b2",
      sceneId: scene1.id,
      kind: "reacao",
      text: "",
      required: false,
      hook: false,
      clip: clip("c2", 10, 8),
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
    clip: clip("c3", 18, 11),
  });
  ep.scenes.push(scene2);
  return story.applyStoryToProject(p, s);
};

test("História: adicionar beat sem mídia nasce com placeholder de 3 s e pode ganhar texto", () => {
  const p = storyProject();
  const s = p.story;
  const scene = story.activeEpisode(s).scenes[0];
  const result = story.addBeat(s, scene.id, { kind: "fala" });
  assert.ok(result.beatId);
  const created = story.findBeat(result.story, result.beatId);
  assert.equal(created.beat.clip.duration, 3);
  assert.equal(created.beat.clip.assetId, undefined);
  // O check sinaliza a fala sem texto como aviso — e não como erro.
  const issues = story.checkStory(result.story);
  assert.ok(issues.some((i) => i.beatId === result.beatId && i.level === "aviso"));
});

test("História: adicionar cena e marcar o gancho é exclusivo", () => {
  const p = storyProject();
  const s = p.story;
  const ep = story.activeEpisode(s);
  const added = story.addScene(s, ep.id);
  assert.ok(added.sceneId);
  assert.equal(story.activeEpisode(added.story).scenes.length, 3);
  const hooked = story.setHook(added.story, "b3");
  const hooks = story.allBeats(hooked).filter((b) => b.hook);
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].id, "b3");
  assert.equal(story.activeEpisode(hooked).hookBeatId, "b3");
});

test("Cortes: mover beat dentro da cena e entre cenas preserva a ordem", () => {
  const p = storyProject();
  const s = p.story;
  const moved = story.moveBeat(s, "b1", 1);
  assert.ok(moved.moved);
  assert.equal(story.activeEpisode(moved.story).scenes[0].beats[0].id, "b2");
  const across = story.moveBeatToScene(moved.story, "b2", 1);
  assert.ok(across.moved);
  const ep = story.activeEpisode(across.story);
  assert.equal(ep.scenes[0].beats.length, 1);
  assert.equal(ep.scenes[0].beats[0].id, "b1");
  assert.deepEqual(ep.scenes[1].beats.map((b) => b.id), ["b3", "b2"]);
  assert.equal(ep.scenes[1].beats[1].sceneId, ep.scenes[1].id);
  const blocked = story.moveBeatToScene(across.story, "b2", 1);
  assert.equal(blocked.moved, false);
});

test("Cortes: duplicar o beat copia o clipe com novo id, sem duplicar o gancho", () => {
  const p = storyProject();
  const s = p.story;
  const result = story.duplicateBeat(s, "b1");
  assert.ok(result.beatId);
  const ep = story.activeEpisode(result.story);
  assert.equal(ep.scenes[0].beats.length, 3);
  const copy = story.findBeat(result.story, result.beatId).beat;
  assert.notEqual(copy.clip.id, "c1");
  assert.equal(copy.hook, false);
  assert.equal(copy.text, "Quem ligou essa caixinha?");
});

test("Cortes: dividir o beat no meio reparte o clipe; dentro da fala, recusa", () => {
  const p = storyProject();
  const s = p.story;
  // Marca a fala do primeiro beat entre 1 s e 9 s do clipe.
  const marked = {
    ...s,
    episodes: s.episodes.map((e) => ({
      ...e,
      scenes: e.scenes.map((sc) => ({
        ...sc,
        beats: sc.beats.map((b) =>
          b.id === "b1" ? { ...b, speechStart: 1, speechEnd: 9 } : b,
        ),
      })),
    })),
  };
  const inside = story.splitBeat(marked, "b1", 5);
  assert.ok(inside.reason, "cortar dentro da fala deve ser recusado");
  assert.equal(inside.beatId, "");
  const edge = story.splitBeat(marked, "b1", 9.5);
  assert.ok(edge.beatId, "cortar na margem (depois da fala) deve funcionar");
  const ep = story.activeEpisode(edge.story);
  assert.equal(ep.scenes[0].beats.length, 3);
  const [first, second] = ep.scenes[0].beats;
  assert.equal(first.clip.duration, 9.5);
  assert.equal(second.clip.duration, 0.5);
  assert.equal(second.clip.sourceIn, 9.5);
  assert.equal(second.text, "");
  assert.equal(first.text, "Quem ligou essa caixinha?");
});

test("beatStartTime segue o cursor por tipo de trilha", () => {
  const p = storyProject();
  assert.equal(story.beatStartTime(p.story, "b1"), 0);
  assert.equal(story.beatStartTime(p.story, "b2"), 10);
  assert.equal(story.beatStartTime(p.story, "b3"), 18);
});

test("updateBeatClip muda transformação sem tocar no start gerado", () => {
  const p = storyProject();
  const next = story.updateBeatClip(p.story, "c2", { scale: 1.5, start: 999 });
  const beat = story.findBeatByClip(next, "c2").beat;
  assert.equal(beat.clip.scale, 1.5);
  assert.equal(story.beatStartTime(next, beat.id), 10);
});

test("SRT: a legenda anexa ao beat que ela cobre no tempo e vira fala", () => {
  const p = storyProject();
  const srtClip = {
    id: "srt-1",
    name: "Quem ligou essa caixinha?",
    type: "text",
    start: 1,
    duration: 3,
    text: "Quem ligou essa caixinha?",
  };
  const result = story.attachCaptionClip(p.story, srtClip);
  assert.equal(result.attached, true);
  const beat = story.findBeat(result.story, "b1").beat;
  assert.equal(beat.caption.text, "Quem ligou essa caixinha?");
  assert.equal(beat.speechStart, 1);
  assert.equal(beat.speechEnd, 4);
  // Legenda fora de qualquer beat vira beat de texto.
  const far = story.attachCaptionClip(result.story, {
    ...srtClip,
    id: "srt-2",
    start: 100,
    duration: 2,
    text: "Fim",
  });
  assert.equal(far.attached, false);
  const textBeats = story.allBeats(far.story).filter((b) => b.kind === "texto");
  assert.equal(textBeats.length, 1);
  assert.equal(textBeats[0].text, "Fim");
});

test("Sessões v2: nenhuma automática — Corte seco, Velocidade, Volume, Cortes, Legendas e Publicação são passos de verdade", () => {
  for (const id of [
    "corte-seco",
    "dividir",
    "transicoes",
    "velocidade",
    "volume",
    "audio",
    "legendas",
    "modelos",
    "efeitos",
    "texto",
    "posicao",
    "inserir-midia",
    "camadas",
    "visual",
    "publicacao",
  ]) {
    assert.equal(sessions.SESSION_META[id].available, true);
  }
  assert.deepEqual(sessions.SESSION_ORDER, [
    "corte-seco",
    "dividir",
    "transicoes",
    "velocidade",
    "volume",
    "audio",
    "legendas",
    "modelos",
    "efeitos",
    "texto",
    "posicao",
    "inserir-midia",
    "camadas",
    "visual",
    "publicacao",
  ]);
});

test("Publicação: preset traz dimensões e bitrate reais por destino", () => {
  const reels = presetsFor("9:16");
  assert.ok(reels.length >= 2);
  const p720 = presetById("reels-720");
  assert.equal(p720.width, 720);
  assert.equal(p720.height, 1280);
  assert.equal(p720.resolution, 720);
  assert.ok(p720.videoBitsPerSecond > 0);
  const youtube = presetsFor("16:9");
  assert.ok(youtube.some((p) => p.width === 1920 && p.height === 1080));
  for (const ratio of ["9:16", "16:9", "1:1", "4:5", "2:3", "4:3", "21:9"]) {
    assert.ok(presetsFor(ratio).length >= 1, `sem preset para ${ratio}`);
  }
});

test("Publicação: capa padrão é o primeiro beat obrigatório", () => {
  const p = storyProject();
  const ep = story.activeEpisode(p.story);
  assert.equal(ep.coverBeatId, undefined);
  const beats = story.allBeats(p.story);
  const def = beats.find((b) => b.required) ?? beats[0];
  assert.equal(def.id, "b1");
  const updated = story.updateEpisode(p.story, ep.id, { coverBeatId: "b3" });
  assert.equal(story.activeEpisode(updated).coverBeatId, "b3");
});
