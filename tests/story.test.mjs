import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Fase 0 — a estrutura (história primeiro). Mesma convenção dos outros
// testes do repo: empacota os módulos TS e importa o resultado.
const dir = await mkdtemp(join(tmpdir(), "kiro-fase0-tests-"));
await build({
  entryPoints: [
    "src/editor/story.ts",
    "src/editor/sessions.ts",
    "src/editor/project.ts",
    "src/editor/operations.ts",
    "src/editor/exportPresets.ts",
    "src/editor/plan.ts",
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
const { defaultPresetFor, presetsFor } = await import(
  pathToFileURL(join(dir, "exportPresets.js"))
);
const { canExportResolution, currentPlan } = await import(
  pathToFileURL(join(dir, "plan.js"))
);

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

const legacyProject = () => {
  // Projeto do 0.5 de verdade: sem campo `story`.
  const p = {
    ...createEmptyProject(),
    assets: [{ id: "a", type: "video", name: "Vídeo", path: "", duration: 40 }],
    tracks: [
    {
      id: "video-1",
      name: "Vídeo principal",
      type: "video",
      clips: [clip("c1", 0, 10), clip("c2", 12, 8), clip("c3", 20, 11)],
    },
    { id: "audio-1", name: "Áudio", type: "audio", clips: [] },
    {
      id: "text-1",
      name: "Textos",
      type: "text",
      clips: [
        {
          id: "t1",
          name: "Quem ligou essa caixinha?",
          type: "text",
          start: 1,
          duration: 3,
          text: "Quem ligou essa caixinha?",
          y: 34,
          fontSize: 5,
        },
      ],
    },
    ],
  };
  delete p.story;
  return p;
};

test("migração do 0.5 preserva a timeline (um episódio, uma cena, um beat por clipe)", () => {
  const p = legacyProject();
  const s = story.migrateLegacyProject(p);
  assert.equal(s.episodes.length, 1);
  assert.equal(s.episodes[0].scenes.length, 1);
  assert.equal(s.episodes[0].scenes[0].beats.length, 3);
  const tracks = story.generateTimeline(s, p);
  const video = tracks.find((t) => t.type === "video");
  assert.deepEqual(
    video.clips.map((c) => [c.id, c.start, c.duration]),
    [
      ["c1", 0, 10],
      ["c2", 12, 8],
      ["c3", 20, 11],
    ],
  );
  // A legenda virou a legenda do primeiro beat, com a posição preservada.
  const text = tracks.find((t) => t.type === "text");
  assert.equal(text.clips.length, 1);
  assert.equal(text.clips[0].text, "Quem ligou essa caixinha?");
  assert.equal(text.clips[0].start, 1);
  assert.equal(text.clips[0].duration, 3);
  // E a fala do primeiro beat tem os tempos de fala derivados da legenda.
  const beat = s.episodes[0].scenes[0].beats[0];
  assert.equal(beat.speechStart, 1);
  assert.equal(beat.speechEnd, 4);
});

test("exemplo do documento: o Reel do fantasma de Natal (31 s, 4 cenas)", () => {
  const s = story.createStoryProject();
  const episode = story.activeEpisode(s);
  episode.title = "O fantasma de Natal";
  const scenes = [
    ["Gancho", "Quem ligou essa caixinha?", 2],
    ["Suspense", "A garagem tá mal-assombrada, a caixa tá se mexendo.", 12],
    ["Revelação", "O fantasma é o cachorro de touca de Papai Noel.", 10],
    ["Fecho", "Você entraria nessa garagem?", 7],
  ];
  episode.scenes = [];
  let n = 0;
  for (const [title, text, duration] of scenes) {
    const scene = story.createScene(episode.id, title);
    scene.beats.push({
      id: `b${n}`,
      sceneId: scene.id,
      kind: "fala",
      text,
      required: title === "Gancho" || title === "Revelação",
      hook: title === "Gancho",
      clip: clip(`clip-${n}`, 0, duration),
    });
    n += 1;
    episode.scenes.push(scene);
  }
  const p = createEmptyProject();
  const generated = story.generateTimeline(s, p);
  const video = generated.find((t) => t.type === "video");
  assert.equal(video.clips.length, 4);
  assert.equal(story.episodeDuration(s), 31);
  assert.deepEqual(story.checkStory(s), []);
  // Cortar um beat não obrigatório encolhe a timeline e registra o corte.
  const suspense = episode.scenes[1].beats[0];
  const cut = story.removeBeat(s, suspense.id);
  assert.equal(cut.removed, true);
  assert.equal(cut.story.cutLog.length, 1);
  assert.equal(story.episodeDuration(cut.story), 19);
  // Restaurar devolve tudo.
  const restored = story.restoreCut(cut.story, cut.story.cutLog[0].id);
  assert.equal(story.episodeDuration(restored), 31);
  assert.deepEqual(story.checkStory(restored), []);
});

test("beat obrigatório e gancho exigem confirmação; sem ela, a cena fica incompleta no check", () => {
  const s = story.createStoryProject();
  const episode = story.activeEpisode(s);
  const scene = episode.scenes[0];
  scene.beats.push({
    id: "b1",
    sceneId: scene.id,
    kind: "fala",
    text: "O fantasma é o cachorro.",
    required: true,
    hook: true,
    clip: clip("c1", 0, 5),
  });
  const refused = story.removeBeat(s, "b1");
  assert.equal(refused.removed, false);
  assert.match(refused.needsConfirmation ?? "", /obrigatório/);
  const removed = story.removeBeat(s, "b1", {
    confirmRequired: true,
    confirmHook: true,
  });
  assert.equal(removed.removed, true);
  const issues = story.checkStory(removed.story);
  assert.ok(issues.some((i) => i.message.includes("incompleta")));
});

test("regra da cauda da palavra: aparar o fim não pode passar do fim da fala", () => {
  const s = story.createStoryProject();
  const scene = story.activeEpisode(s).scenes[0];
  scene.beats.push({
    id: "b1",
    sceneId: scene.id,
    kind: "fala",
    text: "Essa foi a foto mais bonita",
    required: false,
    hook: false,
    clip: clip("c1", 0, 10),
    speechStart: 1,
    speechEnd: 8,
  });
  const prev = scene.beats[0].clip;
  // Aparar o fim para 6 s cortaria a palavra (fala até 8 s): bloqueado.
  assert.equal(
    story.validateClipEdit(s, "c1", { ...prev, duration: 6, sourceOut: 6 }, prev)
      .ok,
    false,
  );
  // Aparar para 9 s preserva a fala: permitido.
  assert.equal(
    story.validateClipEdit(s, "c1", { ...prev, duration: 9, sourceOut: 9 }, prev)
      .ok,
    true,
  );
  // Mover o clipe no tempo é reordenar a história: bloqueado na timeline.
  assert.equal(
    story.validateClipEdit(s, "c1", { ...prev, start: 5 }, prev).ok,
    false,
  );
  // Aparar o início além do começo da fala: bloqueado.
  assert.equal(
    story.validateClipEdit(
      s,
      "c1",
      { ...prev, start: 2, duration: 8, sourceIn: 2, sourceOut: 10 },
      prev,
    ).ok,
    false,
  );
});

test("remover cena mostra as dependências, mas não bloqueia", () => {
  const s = story.createStoryProject();
  const episode = story.activeEpisode(s);
  const a = story.createScene(episode.id, "O fragmento no píer");
  const b = story.createScene(episode.id, "A perseguição");
  b.dependsOn = [a.id];
  episode.scenes = [a, b];
  const result = story.removeScene(s, a.id);
  assert.equal(result.removed, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /A perseguição/);
});

test("sessões: Escrita, Cortes e Publicação funcionam; as outras são automáticas", () => {
  assert.deepEqual(
    sessions.SESSION_ORDER,
    ["escrita", "cortes", "transicoes", "legendas", "audio", "publicacao"],
  );
  assert.equal(sessions.SESSION_META.escrita.available, true);
  assert.equal(sessions.SESSION_META.cortes.available, true);
  assert.equal(sessions.SESSION_META.publicacao.available, true);
  assert.equal(sessions.SESSION_META.transicoes.available, false);
  assert.equal(sessions.SESSION_META.legendas.available, false);
  assert.equal(sessions.SESSION_META.audio.available, false);
  // Enter avança pulando as automáticas: Cortes → Publicação.
  assert.equal(sessions.nextSession("cortes"), "publicacao");
  const s = story.createStoryProject();
  assert.equal(sessions.sessionStatus(s, "escrita"), "em andamento");
});

test("novo projeto nasce 9:16 com história (1 episódio, 1 cena)", () => {
  const p = createEmptyProject();
  assert.equal(p.settings.aspectRatio, "9:16");
  assert.equal(p.settings.width, 1080);
  assert.equal(p.settings.height, 1920);
  assert.ok(p.story);
  assert.equal(p.story.episodes.length, 1);
  assert.equal(p.story.episodes[0].scenes.length, 1);
  assert.equal(p.story.cutLog.length, 0);
});

test("presets de exportação cobrem todas as proporções", () => {
  for (const ratio of ["9:16", "16:9", "1:1", "4:5", "2:3", "4:3", "21:9"]) {
    const presets = presetsFor(ratio);
    assert.ok(presets.length >= 1, ratio);
    const def = defaultPresetFor({
      width: 1080,
      height: 1920,
      fps: 30,
      aspectRatio: ratio,
    });
    assert.equal(def.aspectRatio, ratio);
    assert.equal(def.resolution, 1080);
  }
  assert.equal(currentPlan(), "free");
  assert.equal(canExportResolution(1080), true);
  assert.equal(canExportResolution(2160), false);
});

process.on("exit", () => {});
await rm(dir, { recursive: true, force: true });
