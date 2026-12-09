/**
 * A estrutura do KIRO Editor — história primeiro, timeline depois.
 *
 * Fase 0: a estrutura mínima funcionando, por cima do motor 0.5.
 *
 * Hierarquia: Projeto → Episódio → Cena → Beat → Clipe.
 * A timeline é uma VISÃO gerada a partir da história (cenas → beats →
 * clipes em ordem). Editar a história regenera a timeline; um ajuste na
 * timeline escreve de volta no beat correspondente, e só dentro dos
 * limites do beat.
 *
 * Regras de proteção da história (§4 do documento da estrutura):
 * 1. O beat é indivisível — corta-se um beat inteiro, nunca metade.
 * 2. A cauda da palavra — aparar nunca corta o fim da última palavra.
 * 3. O arco da cena — beats obrigatórios não saem sem confirmação.
 * 4. Nada é cortado silenciosamente — todo corte é registrado e reversível.
 * 5. O gancho (2 primeiros segundos) é protegido.
 * 6. Dependência entre cenas — remover cena mostra do que a próxima precisa.
 * 7. Verificação antes de publicar — o check da história lista o que falta.
 *
 * Tudo aqui é função pura (sem DOM, sem IndexedDB): dá para testar com
 * `node --test`. A persistência continua sendo o `KiroProject` do 0.5,
 * com a história guardada no campo opcional `project.story`.
 */
import type { Clip, KiroProject, Track, TrackType } from "./types";
import type { VolumeLevel } from "./ritmo";
import { audioLayerClip, type AudioLayer } from "./audioMix";
import { mediaLayerClip, type MediaLayer } from "./mediaLayers";
import { captionBasis, timedTextClip, type SpeechCaptions, type TimedText } from "./timedText";
import { overlayY, type OverlayPosition } from "./overlayPosition";
import type { CaptionEffectId } from "./captionEffects";
import { DEFAULT_LETTER_STYLE, type LetterStyleId } from "./letterStyles";

export type BeatKind =
  | "fala"
  | "reacao"
  | "piada"
  | "silencio"
  | "musica"
  | "texto";

/** Ficha de personagem — vive no projeto, compartilhada entre episódios. */
export interface CharacterSheet {
  id: string;
  name: string;
  traits?: string;
  color?: string;
  captionStyleId?: string;
}

/**
 * Beat — a menor unidade narrativa: uma fala, uma reação, uma piada.
 * O clipe de mídia vive dentro do beat; `clip.start` é recalculado pela
 * geração da timeline. `speechStart`/`speechEnd` são offsets em segundos
 * dentro do clipe (tempo de timeline), usados pela regra 2 (cauda da
 * palavra). `gapBefore` é a pausa antes do beat (preserva o layout de
 * projetos migrados do 0.5).
 */
export interface BeatCaption {
  text: string;
  styleId: string;
  /** Offset em segundos dentro do beat (preserva a posição original da legenda migrada). */
  startOffset?: number;
  /** Duração da legenda dentro do beat (quando diferente da duração do beat). */
  duration?: number;
}

export interface Beat {
  id: string;
  sceneId: string;
  kind: BeatKind;
  text: string;
  speakerId?: string;
  required: boolean;
  hook: boolean;
  clip: Clip;
  gapBefore?: number;
  speechStart?: number;
  speechEnd?: number;
  caption?: BeatCaption | null;
  suppressGeneratedCaption?: boolean;
}

export interface Scene {
  id: string;
  episodeId: string;
  title: string;
  purpose: string;
  transitionIn?: string;
  transitionOut?: string;
  /** Cenas das quais esta depende (regra 6). */
  dependsOn?: string[];
  beats: Beat[];
}

export interface Episode {
  id: string;
  title: string;
  hookBeatId?: string;
  scenes: Scene[];
  exportPresetId?: string;
  videoLook?: import("./videoLooks").VideoLook;
  videoTransitions?: Record<string, import("./videoTransitions").VideoTransitionId>;
  caption?: string;
  hashtags?: string;
  /** Beat cuja imagem é a capa do episódio (Publicação, Fase 1). */
  coverBeatId?: string;
  /**
   * Estrutura v2 — as decisões de ritmo do episódio, guardadas para o
   * card mostrar o que está selecionado:
   * - speed: a velocidade escolhida (undefined = ainda não escolhida).
   * - volumeLevel: o nível de volume (undefined = ainda não escolhido).
   * - dryCut: o corte seco — aplicado (com quanto tempo saiu) ou
   *   ignorado (o usuário optou por não cortar os silêncios).
   * - transitionMode: como as cenas emendam — corte seco ou com
   *   transição (o tipo fica em transitionType; só "fade" existe nesta
   *   fase, os outros vêm na Fase 2).
   */
  speed?: number;
  volumeLevel?: VolumeLevel;
  speechCaptions?: SpeechCaptions;
  captionLetterStyle?: LetterStyleId;
  captionEffect?: CaptionEffectId;
  captionPosition?: OverlayPosition;
  manualText?: TimedText[];
  audioLayers?: AudioLayer[];
  mediaLayers?: MediaLayer[];
  dryCut?: {
    applied: boolean;
    removedSeconds: number;
    silenceCount: number;
    at: string;
  } | null;
  transitionMode?: "corte-seco" | "com-transicao";
  transitionType?: string;
}

export interface CutRecord {
  id: string;
  beatId: string;
  sceneId: string;
  text: string;
  wasRequired: boolean;
  wasHook: boolean;
  /** Posição do beat na cena, para restaurar no lugar certo. */
  index: number;
  /** Cópia do beat removido, para restaurar com um clique. */
  beat: Beat;
  reason?: string;
  at: string;
  restored: boolean;
}

export interface Story {
  version: 1;
  episodes: Episode[];
  activeEpisodeId: string;
  characters: CharacterSheet[];
  cutLog: CutRecord[];
}

export interface StoryIssue {
  level: "erro" | "aviso";
  episodeId: string;
  sceneId?: string;
  beatId?: string;
  message: string;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function createScene(
  episodeId: string,
  title: string,
  purpose = "",
): Scene {
  return {
    id: newId(),
    episodeId,
    title,
    purpose,
    beats: [],
  };
}

export function createEpisode(title: string): Episode {
  return {
    id: newId(),
    title,
    scenes: [createScene("", title)],
  };
}

export function createStoryProject(): Story {
  const episode = createEpisode("Episódio 1");
  episode.scenes[0].episodeId = episode.id;
  episode.scenes[0].title = "Cena 1";
  return {
    version: 1,
    episodes: [episode],
    activeEpisodeId: episode.id,
    characters: [],
    cutLog: [],
  };
}

export function activeEpisode(story: Story): Episode {
  return (
    story.episodes.find((e) => e.id === story.activeEpisodeId) ??
    story.episodes[0]
  );
}

/**
 * Regressão 2026-12-07 (auto-import): garante um destino para o vídeo
 * importado — episódio ativo + última cena. Antes, o `add` do App
 * desistia em silêncio (`if (!lastScene) return`) quando o episódio
 * ativo não tinha cenas (ou nem existia episódio): o arquivo entrava
 * na biblioteca, o aviso dizia "já na montagem", mas não havia beat
 * nenhum e o usuário não conseguia editar — sem nenhum botão para
 * incluir o vídeo depois. Agora o destino é criado quando falta, e o
 * App verifica que o clipe pousou na montagem.
 */
export function ensureImportTarget(story: Story): {
  story: Story;
  episodeId: string;
  sceneId: string;
} {
  let next = story;
  if (!next.episodes.length) {
    const fresh = createStoryProject();
    next = {
      ...next,
      episodes: fresh.episodes,
      activeEpisodeId: fresh.activeEpisodeId,
    };
  }
  let episode = activeEpisode(next);
  if (!episode) {
    const fresh = createStoryProject();
    next = {
      ...next,
      episodes: fresh.episodes,
      activeEpisodeId: fresh.activeEpisodeId,
    };
    episode = activeEpisode(next);
  }
  let scene = episode.scenes[episode.scenes.length - 1];
  if (!scene) {
    const added = addScene(next, episode.id);
    next = added.story;
    scene = next.episodes
      .find((e) => e.id === episode.id)!
      .scenes.find((s) => s.id === added.sceneId)!;
  }
  return { story: next, episodeId: episode.id, sceneId: scene.id };
}

export function allBeats(story: Story, episode?: Episode): Beat[] {
  const ep = episode ?? activeEpisode(story);
  return ep.scenes.flatMap((s) => s.beats);
}

export function findBeat(
  story: Story,
  beatId: string,
): { episode: Episode; scene: Scene; beat: Beat; index: number } | undefined {
  for (const episode of story.episodes)
    for (const scene of episode.scenes) {
      const index = scene.beats.findIndex((b) => b.id === beatId);
      if (index >= 0) return { episode, scene, beat: scene.beats[index], index };
    }
  return undefined;
}

export function findScene(
  story: Story,
  sceneId: string,
): { episode: Episode; scene: Scene } | undefined {
  for (const episode of story.episodes) {
    const scene = episode.scenes.find((s) => s.id === sceneId);
    if (scene) return { episode, scene };
  }
  return undefined;
}

/**
 * Gera as trilhas (a timeline) a partir da história do episódio ativo.
 * Percorre cenas → beats em ordem; cada beat coloca seu clipe na trilha
 * do tipo do clipe. Textos de legenda viram clipes de texto na trilha de
 * textos, no mesmo intervalo do beat. As trilhas atuais do projeto são
 * reutilizadas (id, nome, mudo, travado) quando existirem.
 */
export function generateTimeline(story: Story, project: KiroProject): Track[] {
  const episode = activeEpisode(story);
  const byType = new Map<TrackType, Track>();
  const keep = new Map<TrackType, Track>();
  for (const t of project.tracks) if (!keep.has(t.type)) keep.set(t.type, t);
  const trackFor = (type: TrackType, name: string): Track => {
    let track = byType.get(type);
    if (!track) {
      const old = keep.get(type);
      track = {
        id: old?.id ?? newId(),
        name: old?.name ?? name,
        type,
        muted: old?.muted,
        locked: old?.locked,
        clips: [],
      };
      byType.set(type, track);
    }
    return track;
  };
  const cursor = new Map<TrackType, number>();
  // Estrutura v2 — transição entre cenas: com o modo "com-transicao", a
  // última cena de cada cena (menos a última) ganha fade de saída e a
  // primeira da cena seguinte ganha fade de entrada (0,3 s). O fade
  // funciona na exportação (o canvas desenha com o envelope) e no áudio
  // da prévia (o volume segue o envelope); na prévia nativa de vídeo o
  // quadro não desvanece — só o som. O padrão é corte seco (sem fade).
  const withTransition = episode.transitionMode === "com-transicao";
  const currentCaptions = episode.speechCaptions?.basis === captionBasis(episode) ? episode.speechCaptions : undefined;
  for (let si = 0; si < episode.scenes.length; si++) {
    const scene = episode.scenes[si];
    for (let bi = 0; bi < scene.beats.length; bi++) {
      const beat = scene.beats[bi];
      const type = beat.clip.type;
      const track = trackFor(type, trackName(type));
      const gap = beat.gapBefore ?? 0;
      const start = (cursor.get(type) ?? 0) + gap;
      const clip: Clip = { ...beat.clip, start };
      if (
        withTransition &&
        (type === "video" || type === "audio")
      ) {
        const isLastOfScene = bi === scene.beats.length - 1;
        const isFirstOfScene = bi === 0;
        if (isLastOfScene && si < episode.scenes.length - 1 && clip.fadeOut === undefined)
          clip.fadeOut = 0.3;
        if (isFirstOfScene && si > 0 && clip.fadeIn === undefined)
          clip.fadeIn = 0.3;
      }
      track.clips.push(clip);
      cursor.set(type, start + clip.duration);
      const caption = currentCaptions ? null : (beat.caption ?? defaultCaptionFor(beat));
      if (caption) {
        const textTrack = trackFor("text", "Textos");
        const captionStart = start + (caption.startOffset ?? 0);
        textTrack.clips.push({
          id: `text-${beat.id}`,
          name: caption.text.slice(0, 40),
          type: "text",
          start: captionStart,
          duration: caption.duration ?? clip.duration,
          text: caption.text,
          y: episode.captionPosition ? overlayY(episode.captionPosition, false) : 34,
          fontSize: 5,
          letterStyle: episode.captionLetterStyle ?? DEFAULT_LETTER_STYLE,
          captionEffect: episode.captionEffect,
          color: "#ffe14d",
        });
      }
    }
  }
  const videoEnd = cursor.get("video") ?? 0;
  const baseVideo = byType.get("video")?.clips ?? [];
  for (const layer of episode.mediaLayers ?? []) {
    const clip = mediaLayerClip(layer, baseVideo, videoEnd);
    if (clip) trackFor("overlay", "Camadas").clips.push(clip);
  }
  for (const layer of episode.audioLayers ?? []) {
    const clip = audioLayerClip(layer, videoEnd);
    if (clip) trackFor("audio", "Áudio").clips.push(clip);
  }
  for (const [cues, manual] of [[currentCaptions?.cues, false], [episode.manualText, true]] as const) {
    if (!Array.isArray(cues)) continue;
    for (const cue of cues) {
      const clip = timedTextClip(cue, manual, episode.captionLetterStyle, episode.captionEffect, episode.captionPosition);
      if (!clip || clip.start >= videoEnd) continue;
      trackFor("text", "Textos").clips.push({ ...clip, duration: Math.min(clip.duration, videoEnd - clip.start) });
    }
  }
  // Ordem estável das trilhas: vídeo, áudio, texto — como no 0.5.
  const order: TrackType[] = ["video", "audio", "text", "overlay"];
  const tracks = [...byType.values()].sort(
    (a, b) => order.indexOf(a.type) - order.indexOf(b.type),
  );
  // Sem beats, a montagem do episódio ativo é vazia.
  // Regressão 2026-12-07: antes devolvia `project.tracks` como estavam —
  // num episódio novo e vazio a montagem mostrava o clipe do episódio
  // ANTERIOR, como se o vídeo antigo ainda estivesse sendo editado (e,
  // depois de importar o vídeo novo, não dava para saber qual vídeo
  // estava na montagem). Só um projeto sem clipe nenhum mantém as
  // trilhas originais (projeto vazio novo).
  if (!tracks.length) {
    if (project.tracks.some((t) => t.clips.length > 0))
      return project.tracks.map((t) => ({ ...t, clips: [] }));
    return project.tracks;
  }
  return tracks;
}

function trackName(type: TrackType): string {
  return type === "video"
    ? "Vídeo principal"
    : type === "audio"
      ? "Áudio"
      : type === "text"
        ? "Textos"
        : "Camada";
}

/** A legenda nasce da fala do beat (regra do documento: legenda = fala na tela). */
export function defaultCaptionFor(beat: Beat): BeatCaption | null {
  if (beat.caption) return beat.caption;
  if (beat.suppressGeneratedCaption) return null;
  if (beat.kind === "fala" && beat.text.trim())
    return { text: beat.text.trim(), styleId: "reel" };
  return null;
}

/**
 * Aplica a história ao projeto: guarda a história e regenera as trilhas.
 * É o único caminho pelo qual a timeline muda quando há história.
 */
export function applyStoryToProject(
  project: KiroProject,
  story: Story,
): KiroProject {
  const episode = activeEpisode(story);
  const scoped = episode?.manualText?.filter(cue => cue.sectionId) ?? [];
  if (scoped.length && episode) {
    const bounds = new Map<string, { start: number; end: number }>();
    let cursor = 0;
    for (const scene of episode.scenes) for (const beat of scene.beats) {
      if (beat.clip.type !== "video") continue;
      const start = cursor + (beat.gapBefore ?? 0);
      const end = start + beat.clip.duration;
      bounds.set(beat.clip.id, { start, end });
      cursor = end;
    }
    const original = episode.manualText!;
    const manualText = original.map(cue => {
      const range = cue.sectionId && bounds.get(cue.sectionId);
      return range && (range.start !== cue.start || range.end !== cue.end) ? { ...cue, ...range } : cue;
    });
    if (manualText.some((cue, index) => cue !== original[index]))
      story = { ...story, episodes: story.episodes.map(e => e.id === episode.id ? { ...e, manualText } : e) };
  }
  return {
    ...project,
    story,
    settings: { ...project.settings, videoLook: episode?.videoLook, videoTransitions: episode?.videoTransitions },
    tracks: generateTimeline(story, project),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Valida um ajuste feito direto na timeline contra o beat do clipe.
 * Regra 2 (cauda da palavra): aparar o fim não pode passar do fim da
 * última palavra. Mover o clipe no tempo não é permitido pela timeline —
 * a ordem é da história (mova o beat na sessão Cortes).
 */
export function validateClipEdit(
  story: Story,
  clipId: string,
  next: Clip,
  prev: Clip,
): { ok: true } | { ok: false; reason: string } {
  const found = findBeatByClip(story, clipId);
  if (!found)
    return {
      ok: false,
      reason: "Este clipe não pertence a nenhum beat da história.",
    };
  const { beat } = found;
  // Aparar o início muda o start legitimamente (o sourceIn acompanha).
  // Mover o clipe sem aparar é reordenar — e a ordem é da história.
  const startTrimmed = (next.sourceIn ?? 0) !== (prev.sourceIn ?? 0);
  if (next.start !== prev.start && !startTrimmed)
    return {
      ok: false,
      reason:
        "Na estrutura, a ordem é da história: mova o beat na sessão Cortes, não arraste o clipe na timeline.",
    };
  if (next.duration <= 0)
    return { ok: false, reason: "O beat não pode ficar sem duração." };
  const end = next.start + next.duration;
  const speechEnd = beat.speechEnd;
  if (speechEnd !== undefined && end < prev.start + speechEnd - 0.001)
    return {
      ok: false,
      reason: `Aparar aqui cortaria a cauda da palavra "${beat.text.trim().split(/\s+/).slice(-3).join(" ")}". O fim da fala está em ${(prev.start + speechEnd).toFixed(2)} s.`,
    };
  const speechStart = beat.speechStart;
  if (
    speechStart !== undefined &&
    next.sourceIn !== undefined &&
    prev.sourceIn !== undefined &&
    next.sourceIn > prev.sourceIn + speechStart + 0.001
  )
    return {
      ok: false,
      reason: "Aparar o início cortaria o começo da fala deste beat.",
    };
  return { ok: true };
}

export function findBeatByClip(
  story: Story,
  clipId: string,
):
  | { episode: Episode; scene: Scene; beat: Beat; index: number }
  | undefined {
  for (const episode of story.episodes)
    for (const scene of episode.scenes) {
      const index = scene.beats.findIndex((b) => b.clip.id === clipId);
      if (index >= 0)
        return { episode, scene, beat: scene.beats[index], index };
    }
  return undefined;
}

/**
 * Escreve de volta no beat um ajuste validado da timeline.
 * Só mexe em sourceIn/sourceOut/duration do clipe do beat.
 */
export function writeBackClip(
  story: Story,
  clipId: string,
  next: Clip,
): Story {
  const found = findBeatByClip(story, clipId);
  if (!found) return story;
  const { beat } = found;
  const updated: Beat = {
    ...beat,
    clip: { ...beat.clip, sourceIn: next.sourceIn, sourceOut: next.sourceOut, duration: next.duration },
  };
  return replaceBeat(story, updated);
}

function replaceBeat(story: Story, beat: Beat): Story {
  return {
    ...story,
    episodes: story.episodes.map((e) => ({
      ...e,
      scenes: e.scenes.map((s) =>
        s.id === beat.sceneId
          ? { ...s, beats: s.beats.map((b) => (b.id === beat.id ? beat : b)) }
          : s,
      ),
    })),
  };
}

export interface RemoveBeatResult {
  story: Story;
  /** O beat foi removido (false quando a regra exigiu confirmação). */
  removed: boolean;
  /** Mensagem pedindo confirmação explícita, quando a regra exige. */
  needsConfirmation?: string;
  warnings: string[];
}

/**
 * Remove um beat inteiro — nunca metade (regra 1). Beats obrigatórios
 * (regra 3) e o gancho (regra 5) exigem confirmação explícita: chame de
 * novo com `confirmRequired`/`confirmHook`. Todo corte vai para o registro
 * (regra 4) e pode ser restaurado.
 */
export function removeBeat(
  story: Story,
  beatId: string,
  opts: { confirmRequired?: boolean; confirmHook?: boolean; reason?: string } = {},
): RemoveBeatResult {
  const found = findBeat(story, beatId);
  if (!found) return { story, removed: false, warnings: ["Beat não encontrado."] };
  const { scene, beat, index } = found;
  if (beat.required && !opts.confirmRequired)
    return {
      story,
      removed: false,
      needsConfirmation: `O beat "${beat.text.trim() || beat.kind}" é obrigatório para a cena "${scene.title}". Cortar ele deixa a cena incompleta. Cortar mesmo assim?`,
      warnings: [],
    };
  if (beat.hook && !opts.confirmHook)
    return {
      story,
      removed: false,
      needsConfirmation: `Este é o gancho dos 2 primeiros segundos — o beat que faz o espectador ficar. Remover ele enfraquece a abertura. Remover mesmo assim?`,
      warnings: [],
    };
  const record: CutRecord = {
    id: newId(),
    beatId: beat.id,
    sceneId: scene.id,
    text: beat.text,
    wasRequired: beat.required,
    wasHook: beat.hook,
    index,
    beat: JSON.parse(JSON.stringify(beat)) as Beat,
    reason: opts.reason,
    at: new Date().toISOString(),
    restored: false,
  };
  const warnings: string[] = [];
  if (beat.required)
    warnings.push(
      `A cena "${scene.title}" perdeu um beat obrigatório e está incompleta.`,
    );
  if (beat.hook) warnings.push("O gancho do episódio foi removido.");
  const next: Story = {
    ...story,
    cutLog: [...story.cutLog, record],
    episodes: story.episodes.map((e) => ({
      ...e,
      scenes: e.scenes.map((s) =>
        s.id === scene.id
          ? { ...s, beats: s.beats.filter((b) => b.id !== beatId) }
          : s,
      ),
    })),
  };
  return { story: next, removed: true, warnings };
}

/** Restaura um corte do registro, no lugar original (regra 4). */
export function restoreCut(story: Story, cutId: string): Story {
  const record = story.cutLog.find((c) => c.id === cutId);
  if (!record || record.restored) return story;
  const scene = findScene(story, record.sceneId);
  if (!scene) return story;
  const beats = [...scene.scene.beats];
  beats.splice(Math.min(record.index, beats.length), 0, record.beat);
  return {
    ...story,
    cutLog: story.cutLog.map((c) =>
      c.id === cutId ? { ...c, restored: true } : c,
    ),
    episodes: story.episodes.map((e) => ({
      ...e,
      scenes: e.scenes.map((s) =>
        s.id === record.sceneId ? { ...s, beats } : s,
      ),
    })),
  };
}

/**
 * Remove uma cena inteira, mostrando as dependências (regra 6).
 * A remoção é informada, não bloqueada: as cenas dependentes são listadas.
 */
export function removeScene(
  story: Story,
  sceneId: string,
): { story: Story; removed: boolean; warnings: string[] } {
  const found = findScene(story, sceneId);
  if (!found) return { story, removed: false, warnings: ["Cena não encontrada."] };
  const { episode, scene } = found;
  const dependents = episode.scenes.filter((s) =>
    s.dependsOn?.includes(sceneId),
  );
  const warnings = dependents.map(
    (s) =>
      `A cena "${s.title}" depende desta cena para fazer sentido ("${scene.title}").`,
  );
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) =>
        e.id === episode.id
          ? { ...e, scenes: e.scenes.filter((s) => s.id !== sceneId) }
          : e,
      ),
    },
    removed: true,
    warnings,
  };
}

/**
 * Fase 1 — edição da história a partir das sessões.
 *
 * A sessão Escrita cria cenas e beats (o roteiro vem antes da mídia: um
 * beat pode nascer sem mídia, com um clipe placeholder de 3 s, e ganhar o
 * vídeo depois). A sessão Cortes move beats entre cenas e dentro da cena,
 * duplica e divide beats. Tudo aqui continua função pura, testável com
 * `node --test`.
 */

/** Atualiza campos do episódio (título, legenda, hashtags, capa, preset). */
export function updateEpisode(
  story: Story,
  episodeId: string,
  patch: Partial<Episode>,
): Story {
  return {
    ...story,
    episodes: story.episodes.map((e) =>
      e.id === episodeId ? { ...e, ...patch, id: e.id } : e,
    ),
  };
}

/** Adiciona uma cena vazia ao episódio. */
export function addScene(
  story: Story,
  episodeId: string,
  title?: string,
): { story: Story; sceneId: string } {
  const episode = story.episodes.find((e) => e.id === episodeId);
  if (!episode) return { story, sceneId: "" };
  const scene = createScene(episodeId, title ?? `Cena ${episode.scenes.length + 1}`);
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) =>
        e.id === episodeId ? { ...e, scenes: [...e.scenes, scene] } : e,
      ),
    },
    sceneId: scene.id,
  };
}

/**
 * Adiciona um beat à cena. Sem clipe, nasce um clipe placeholder de vídeo
 * (3 s, sem mídia) — o beat é roteiro primeiro, mídia depois; na prévia
 * ele aparece como um trecho preto até receber o vídeo.
 */
export function addBeat(
  story: Story,
  sceneId: string,
  opts: { kind?: BeatKind; text?: string; clip?: Clip; duration?: number } = {},
): { story: Story; beatId: string } {
  const found = findScene(story, sceneId);
  if (!found) return { story, beatId: "" };
  const { scene } = found;
  const clip: Clip = opts.clip ?? {
    id: newId(),
    name: "Beat sem mídia",
    type: "video",
    start: 0,
    duration: opts.duration ?? 3,
  };
  const beat: Beat = {
    id: newId(),
    sceneId,
    kind: opts.kind ?? "fala",
    text: opts.text ?? "",
    required: false,
    hook: scene.beats.length === 0 && allBeats(story, found.episode).length === 0,
    clip,
  };
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) => ({
        ...e,
        scenes: e.scenes.map((s) =>
          s.id === sceneId ? { ...s, beats: [...s.beats, beat] } : s,
        ),
      })),
    },
    beatId: beat.id,
  };
}

/** Marca o beat como gancho do episódio (só um gancho por episódio). */
export function setHook(story: Story, beatId: string): Story {
  const found = findBeat(story, beatId);
  if (!found) return story;
  const { episode } = found;
  return {
    ...story,
    episodes: story.episodes.map((e) =>
      e.id === episode.id
        ? {
            ...e,
            hookBeatId: beatId,
            scenes: e.scenes.map((s) => ({
              ...s,
              beats: s.beats.map((b) => ({ ...b, hook: b.id === beatId })),
            })),
          }
        : e,
    ),
  };
}

/** Move o beat um passo dentro da própria cena. */
export function moveBeat(
  story: Story,
  beatId: string,
  direction: -1 | 1,
): { story: Story; moved: boolean } {
  const found = findBeat(story, beatId);
  if (!found) return { story, moved: false };
  const { scene, index } = found;
  const target = index + direction;
  if (target < 0 || target >= scene.beats.length)
    return { story, moved: false };
  const beats = [...scene.beats];
  [beats[index], beats[target]] = [beats[target], beats[index]];
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) => ({
        ...e,
        scenes: e.scenes.map((s) =>
          s.id === scene.id ? { ...s, beats } : s,
        ),
      })),
    },
    moved: true,
  };
}

/** Move o beat para a cena anterior (-1) ou seguinte (+1). */
export function moveBeatToScene(
  story: Story,
  beatId: string,
  direction: -1 | 1,
): { story: Story; moved: boolean } {
  const found = findBeat(story, beatId);
  if (!found) return { story, moved: false };
  const { episode, scene, beat } = found;
  const sceneIndex = episode.scenes.findIndex((s) => s.id === scene.id);
  const targetIndex = sceneIndex + direction;
  if (targetIndex < 0 || targetIndex >= episode.scenes.length)
    return { story, moved: false };
  const targetScene = episode.scenes[targetIndex];
  const movedBeat: Beat = { ...beat, sceneId: targetScene.id };
  const nextScenes = episode.scenes.map((s) => {
    if (s.id === scene.id)
      return { ...s, beats: s.beats.filter((b) => b.id !== beatId) };
    if (s.id === targetScene.id)
      return {
        ...s,
        beats:
          direction === 1
            ? [...s.beats, movedBeat]
            : [movedBeat, ...s.beats],
      };
    return s;
  });
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) =>
        e.id === episode.id ? { ...e, scenes: nextScenes } : e,
      ),
    },
    moved: true,
  };
}

/** Duplica o beat (com cópia do clipe) logo depois do original. O gancho não é duplicado. */
export function duplicateBeat(
  story: Story,
  beatId: string,
): { story: Story; beatId: string } {
  const found = findBeat(story, beatId);
  if (!found) return { story, beatId: "" };
  const { scene, beat, index } = found;
  const copy: Beat = {
    ...JSON.parse(JSON.stringify(beat)) as Beat,
    id: newId(),
    hook: false,
    clip: { ...beat.clip, id: newId() },
  };
  const beats = [...scene.beats];
  beats.splice(index + 1, 0, copy);
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) => ({
        ...e,
        scenes: e.scenes.map((s) =>
          s.id === scene.id ? { ...s, beats } : s,
        ),
      })),
    },
    beatId: copy.id,
  };
}

/**
 * Início do clipe do beat na timeline (em segundos), seguindo a mesma
 * regra de geração da timeline: um cursor por tipo de trilha.
 */
export function beatStartTime(story: Story, beatId: string): number | undefined {
  const found = findBeat(story, beatId);
  if (!found) return undefined;
  const { episode } = found;
  const cursor = new Map<TrackType, number>();
  for (const scene of episode.scenes) {
    for (const beat of scene.beats) {
      const type = beat.clip.type;
      const start = (cursor.get(type) ?? 0) + (beat.gapBefore ?? 0);
      if (beat.id === beatId) return start;
      cursor.set(type, start + beat.clip.duration);
    }
  }
  return undefined;
}

/**
 * Divide o beat em dois, no tempo da timeline (`atTime`).
 * Regra 2 (cauda da palavra): o corte não pode cair dentro da fala
 * marcada (speechStart..speechEnd); o primeiro beat fica com o texto e a
 * legenda, o segundo nasce com o texto vazio para ser escrito na Escrita.
 */
export function splitBeat(
  story: Story,
  beatId: string,
  atTime: number,
): { story: Story; beatId: string; reason?: string } {
  const found = findBeat(story, beatId);
  if (!found) return { story, beatId: "", reason: "Beat não encontrado." };
  const { scene, beat, index } = found;
  const start = beatStartTime(story, beatId);
  if (start === undefined)
    return { story, beatId: "", reason: "Beat não encontrado." };
  const offset = atTime - start;
  const duration = beat.clip.duration;
  if (offset <= 0.2 || offset >= duration - 0.2)
    return {
      story,
      beatId: "",
      reason: "Divida o beat mais perto do meio — muito perto da borda, o corte não faz sentido.",
    };
  if (
    beat.speechStart !== undefined &&
    beat.speechEnd !== undefined &&
    offset > beat.speechStart - 0.05 &&
    offset < beat.speechEnd + 0.05
  )
    return {
      story,
      beatId: "",
      reason: `O corte cairia no meio da fala ("${beat.text.trim().split(/\s+/).slice(-3).join(" ")}"). Divida só nas margens sem fala.`,
    };
  const speed = beat.clip.speed ?? 1;
  const sourceIn = beat.clip.sourceIn ?? 0;
  const firstClip: Clip = {
    ...beat.clip,
    duration: offset,
    sourceOut:
      beat.clip.sourceOut !== undefined
        ? sourceIn + offset * speed
        : undefined,
  };
  const secondClip: Clip = {
    ...beat.clip,
    id: newId(),
    duration: duration - offset,
    sourceIn: sourceIn + offset * speed,
  };
  const first: Beat = { ...beat, clip: firstClip };
  if (first.caption && first.caption.startOffset !== undefined) {
    const captionEnd =
      (first.caption.startOffset ?? 0) + (first.caption.duration ?? duration);
    if (captionEnd > offset)
      first.caption = {
        ...first.caption,
        duration: Math.max(0.5, offset - (first.caption.startOffset ?? 0)),
      };
  }
  if (first.speechEnd !== undefined && first.speechEnd > offset)
    first.speechEnd = offset;
  const second: Beat = {
    ...JSON.parse(JSON.stringify(beat)) as Beat,
    id: newId(),
    text: "",
    required: false,
    hook: false,
    clip: secondClip,
    gapBefore: 0,
    speechStart: undefined,
    speechEnd: undefined,
    caption: null,
  };
  const beats = [...scene.beats];
  beats.splice(index, 1, first, second);
  return {
    story: {
      ...story,
      episodes: story.episodes.map((e) => ({
        ...e,
        scenes: e.scenes.map((s) =>
          s.id === scene.id ? { ...s, beats } : s,
        ),
      })),
    },
    beatId: second.id,
  };
}

/**
 * Atualiza campos do clipe de um beat (transformação, volume, velocidade,
 * fades, notas). O `start` é gerado pela timeline e nunca é alterado aqui.
 */
export function updateBeatClip(
  story: Story,
  clipId: string,
  patch: Partial<Clip>,
): Story {
  const found = findBeatByClip(story, clipId);
  if (!found) return story;
  const { beat } = found;
  const { start: _ignored, id: _ignoredId, ...rest } = patch;
  return replaceBeat(story, {
    ...beat,
    clip: { ...beat.clip, ...rest },
  });
}

/**
 * Anexa um clipe de legenda (SRT importado) ao beat que ele cobre no
 * tempo — a legenda é fala real, então dela derivam speechStart/speechEnd
 * (regra 2). Sem beat correspondente, vira um beat de texto no fim da
 * última cena. Devolve `attached` quando achou o beat.
 */
export function attachCaptionClip(
  story: Story,
  clip: Clip,
): { story: Story; attached: boolean } {
  const episode = activeEpisode(story);
  const cursor = new Map<TrackType, number>();
  for (const scene of episode.scenes) {
    for (const beat of scene.beats) {
      const type = beat.clip.type;
      const start = (cursor.get(type) ?? 0) + (beat.gapBefore ?? 0);
      cursor.set(type, start + beat.clip.duration);
      if (type === "text") continue;
      const end = start + beat.clip.duration;
      if (clip.start < end && clip.start + clip.duration > start) {
        const updated: Beat = {
          ...beat,
          caption: {
            text: clip.text ?? clip.name,
            styleId: "reel",
            startOffset: Math.max(0, clip.start - start),
            duration: clip.duration,
          },
          speechStart: Math.max(0, clip.start - start),
          speechEnd: Math.min(
            beat.clip.duration,
            Math.max(0, clip.start + clip.duration - start),
          ),
        };
        return { story: replaceBeat(story, updated), attached: true };
      }
    }
  }
  // Sem beat: vira beat de texto na última cena, preservando a posição.
  const lastScene = episode.scenes[episode.scenes.length - 1];
  if (!lastScene) return { story, attached: false };
  const textCursor = (() => {
    let cursor = 0;
    for (const scene of episode.scenes)
      for (const beat of scene.beats)
        if (beat.clip.type === "text")
          cursor += (beat.gapBefore ?? 0) + beat.clip.duration;
    return cursor;
  })();
  const added = addBeat(story, lastScene.id, {
    kind: "texto",
    text: clip.text ?? clip.name,
    clip: { ...clip },
  });
  const created = findBeat(added.story, added.beatId);
  if (!created) return { story: added.story, attached: false };
  return {
    story: replaceBeat(added.story, {
      ...created.beat,
      gapBefore: Math.max(0, clip.start - textCursor),
    }),
    attached: false,
  };
}

/**
 * Check da história (regra 7): lista exatamente o que falta, com episódio,
 * cena e beat. Roda na sessão Publicação antes de exportar.
 */
export function checkStory(story: Story): StoryIssue[] {
  const issues: StoryIssue[] = [];
  for (const episode of story.episodes) {
    if (!episode.scenes.length)
      issues.push({
        level: "erro",
        episodeId: episode.id,
        message: `O episódio "${episode.title}" não tem nenhuma cena.`,
      });
    const hasTimedCaptions = episode.speechCaptions?.basis === captionBasis(episode) && episode.speechCaptions.cues.length > 0;
    for (const scene of episode.scenes) {
      if (!scene.beats.length)
        issues.push({
          level: "erro",
          episodeId: episode.id,
          sceneId: scene.id,
          message: `A cena "${scene.title}" não tem nenhum beat.`,
        });
      const cutRequired = story.cutLog.filter(
        (c) => c.sceneId === scene.id && c.wasRequired && !c.restored,
      );
      if (cutRequired.length)
        issues.push({
          level: "erro",
          episodeId: episode.id,
          sceneId: scene.id,
          message: `A cena "${scene.title}" está incompleta: ${cutRequired.length} beat(s) obrigatório(s) cortado(s) — "${cutRequired[0].text.trim().slice(0, 60)}". Restaure no registro de cortes.`,
        });
      for (const beat of scene.beats) {
        if (!hasTimedCaptions && beat.kind === "fala" && !beat.text.trim())
          issues.push({
            level: "aviso",
            episodeId: episode.id,
            sceneId: scene.id,
            beatId: beat.id,
            message: `Beat de fala sem texto na cena "${scene.title}". Revise a legenda no passo Legendas.`,
          });
        if (!hasTimedCaptions && beat.kind === "fala" && !beat.caption && !beat.text.trim())
          issues.push({
            level: "aviso",
            episodeId: episode.id,
            sceneId: scene.id,
            beatId: beat.id,
            message: `Fala sem legenda na cena "${scene.title}".`,
          });
      }
      // Transição de saída: nesta fase é automática (corte seco); o check
      // só passa a cobrar quando a sessão Transições existir (Fase 2).
    }
    const firstBeats = episode.scenes[0]?.beats ?? [];
    const hook = firstBeats.find((b) => b.hook) ?? episode.scenes[0]?.beats[0];
    if (episode.scenes.length && !hook)
      issues.push({
        level: "erro",
        episodeId: episode.id,
        message: `O episódio "${episode.title}" não tem gancho nos 2 primeiros segundos.`,
      });
    if (episode.scenes.length && hook && hook.kind === "silencio")
      issues.push({
        level: "aviso",
        episodeId: episode.id,
        beatId: hook.id,
        message: "O gancho é um trecho sem fala — o espectador pode sair antes da história começar.",
      });
  }
  return issues;
}

/** Duração do episódio ativo, em segundos. */
export function episodeDuration(story: Story): number {
  const episode = activeEpisode(story);
  return episode.scenes.reduce(
    (total, scene) =>
      total +
      scene.beats.reduce(
        (n, b) => n + (b.gapBefore ?? 0) + b.clip.duration,
        0,
      ),
    0,
  );
}

/**
 * Migração: um projeto do 0.5 (só timeline, sem história) vira um episódio
 * de uma cena só, com um beat por clipe — nada se perde. O `gapBefore`
 * preserva os intervalos originais entre clipes, e as legendas (clipes de
 * texto) viram a legenda do beat que elas cobrem no tempo.
 */
export function migrateLegacyProject(project: KiroProject): Story {
  if (project.story) return project.story;
  const episode = createEpisode(project.name);
  episode.scenes[0].episodeId = episode.id;
  episode.scenes[0].title = "Cena 1";
  episode.scenes[0].purpose = "Projeto do 0.5 migrado para a estrutura.";
  const scene = episode.scenes[0];
  const videoTrack = project.tracks.find((t) => t.type === "video");
  const audioTrack = project.tracks.find((t) => t.type === "audio");
  const textTrack = project.tracks.find((t) => t.type === "text");
  const videoClips = [...(videoTrack?.clips ?? [])].sort((a, b) => a.start - b.start);
  const audioClips = [...(audioTrack?.clips ?? [])].sort((a, b) => a.start - b.start);
  const textClips = [...(textTrack?.clips ?? [])].sort((a, b) => a.start - b.start);
  let cursor = 0;
  const usedText = new Set<string>();
  for (const clip of videoClips) {
    const gapBefore = Math.max(0, clip.start - cursor);
    const beat: Beat = {
      id: newId(),
      sceneId: scene.id,
      kind: "fala",
      // Sem dado real de fala, o texto fica vazio: a fala é escrita na
      // sessão Escrita (ou preenchida pela transcrição, na Fase 2). O nome
      // do arquivo não é fala — e não vira legenda.
      text: "",
      required: false,
      hook: scene.beats.length === 0,
      clip: { ...clip },
      gapBefore,
    };
    // Legenda: o clipe de texto que cobre este beat no tempo. A legenda é
    // dado real de fala — dela derivam speechStart/speechEnd (regra 2).
    const overlap = textClips.find(
      (t) =>
        !usedText.has(t.id) &&
        t.start < clip.start + clip.duration &&
        t.start + t.duration > clip.start,
    );
    if (overlap) {
      usedText.add(overlap.id);
      beat.caption = {
        text: overlap.text ?? overlap.name,
        styleId: "reel",
        startOffset: Math.max(0, overlap.start - clip.start),
        duration: overlap.duration,
      };
      beat.speechStart = Math.max(0, overlap.start - clip.start);
      beat.speechEnd = Math.min(
        clip.duration,
        Math.max(0, overlap.start + overlap.duration - clip.start),
      );
    }
    scene.beats.push(beat);
    cursor = clip.start + clip.duration;
  }
  // Áudio sem vídeo correspondente vira beat de música no seu próprio tempo.
  let audioCursor = 0;
  for (const clip of audioClips) {
    const overlapsVideo = videoClips.some(
      (v) => clip.start < v.start + v.duration && clip.start + clip.duration > v.start,
    );
    if (overlapsVideo) continue; // áudio do próprio vídeo, já coberto pelo beat.
    scene.beats.push({
      id: newId(),
      sceneId: scene.id,
      kind: "musica",
      text: clip.name,
      required: false,
      hook: false,
      clip: { ...clip },
      gapBefore: Math.max(0, clip.start - audioCursor),
    });
    audioCursor = clip.start + clip.duration;
  }
  // Texto sem beat vira beat de texto, preservando a posição original.
  let textCursor = 0;
  for (const clip of textClips) {
    if (usedText.has(clip.id)) continue;
    scene.beats.push({
      id: newId(),
      sceneId: scene.id,
      kind: "texto",
      text: clip.text ?? clip.name,
      required: false,
      hook: false,
      clip: { ...clip },
      gapBefore: Math.max(0, clip.start - textCursor),
    });
    textCursor = clip.start + clip.duration;
  }
  // Ordena os beats pelo tempo do clipe, para a timeline gerada manter a ordem.
  scene.beats.sort((a, b) => a.clip.start - b.clip.start);
  return {
    version: 1,
    episodes: [episode],
    activeEpisodeId: episode.id,
    characters: [],
    cutLog: [],
  };
}
