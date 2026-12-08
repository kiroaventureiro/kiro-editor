/**
 * Corte seco — tirar os silêncios sem tocar na fala (estrutura v2).
 *
 * A regra de ouro (a lição dos Reels de Natal do Renato): nunca cortar
 * fala. O corte seco só remove intervalos em que ninguém está falando,
 * confirmados por DUAS fontes — a transcrição (quando existe: os
 * speechStart/speechEnd dos beats, vindos do SRT) e a energia do áudio.
 * Qualquer dúvida, não corta. E nada é aplicado em silêncio: o corte
 * mostra a PROPOSTA antes de aplicar (decisão do Renato) — o usuário
 * assiste ao vídeo cortado e aprova, ou opta por não cortar os silêncios.
 *
 * Como funciona:
 * 1. A energia do áudio é medida por janelas (RMS a cada 50 ms) — no
 *    navegador, decodificando o áudio do vídeo (decodeAudioData).
 * 2. Intervalos de energia baixa e longa viram candidatos a corte, com
 *    margem de segurança ao redor da fala e checagem da cauda da palavra
 *    (se a energia volta a subir logo depois do fim do intervalo, a
 *    palavra continua — o corte encolhe ou é cancelado).
 * 3. Aplicar o corte divide o beat nos limites do silêncio e remove só o
 *    trecho de silêncio — que vai para o registro de cortes e pode voltar
 *    com Restaurar (regra 4 da história).
 *
 * Tudo aqui é função pura (sem DOM), exceto `analyzeVideoAudio`, que
 * decodifica o áudio no navegador. Dá para testar com `node --test`.
 */
import { newId, type Beat, type Story } from "./story";

export interface DryCutOptions {
  /** Duração mínima de um silêncio para valer a pena cortar (s). */
  minSilence: number;
  /** Folga ao redor da fala, de cada lado do corte (s). */
  margin: number;
  /** Fração da energia de referência abaixo da qual é silêncio (0–1). */
  silenceThreshold: number;
  /** Janela da checagem da cauda da palavra, depois do fim do corte (s). */
  tailWindow: number;
}

export const DEFAULT_DRY_CUT_OPTIONS: DryCutOptions = {
  minSilence: 0.7,
  margin: 0.25,
  silenceThreshold: 0.16,
  tailWindow: 0.25,
};

/** Um silêncio proposto para corte, em tempo de origem do clipe (s). */
export interface SilenceCut {
  start: number;
  end: number;
}

export interface DryCutProposal {
  beatId: string;
  cuts: SilenceCut[];
  originalDuration: number;
  newDuration: number;
  removedSeconds: number;
  silenceCount: number;
  manual?: boolean;
}

export interface SpeechSpan {
  start: number;
  end: number;
}

/** RMS do áudio por janela — a energia que decide o que é silêncio. */
export function computeEnergyEnvelope(
  samples: Float32Array,
  sampleRate: number,
  windowSeconds = 0.05,
): number[] {
  const perWindow = Math.max(1, Math.floor(sampleRate * windowSeconds));
  const out: number[] = [];
  for (let i = 0; i < samples.length; i += perWindow) {
    let sum = 0;
    const end = Math.min(samples.length, i + perWindow);
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    out.push(Math.sqrt(sum / Math.max(1, end - i)));
  }
  return out;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(p * sorted.length));
  return sorted[idx];
}

/**
 * Encontra os intervalos de silêncio que podem ser cortados.
 * `energy` é o envelope (RMS por janela); `speechSpans` são os trechos
 * com fala confirmada pela transcrição (nunca se corta dentro deles,
 * nem na margem ao redor). A checagem da cauda impede cortar o fim de
 * uma palavra que continua depois do que a energia marcou como silêncio.
 */
export function findSilenceIntervals(
  energy: number[],
  windowSeconds: number,
  duration: number,
  speechSpans: SpeechSpan[],
  opts: DryCutOptions = DEFAULT_DRY_CUT_OPTIONS,
): SilenceCut[] {
  if (!energy.length || duration <= 0) return [];
  const sorted = [...energy].sort((a, b) => a - b);
  const reference = percentile(sorted, 0.9);
  // Sem áudio utilizável (tudo zerado ou quase): não dá para distinguir
  // fala de silêncio — não corta nada.
  if (reference <= 1e-4) return [];
  // A relative drop alone is not enough: loud music or a louder voice
  // elsewhere must not turn ordinary speech into an apparent silence.
  const threshold = Math.min(0.025, opts.silenceThreshold * reference);
  const isSilent = (i: number) =>
    i >= 0 && i < energy.length && energy[i] < threshold;

  // Trechos protegidos: a fala confirmada + a margem ao redor dela.
  const protectedSpans = speechSpans.map((s) => ({
    start: Math.max(0, s.start - opts.margin),
    end: Math.min(duration, s.end + opts.margin),
  }));
  const insideProtected = (t: number) =>
    protectedSpans.some((s) => t >= s.start && t < s.end);

  const cuts: SilenceCut[] = [];
  let i = 0;
  while (i < energy.length) {
    if (!isSilent(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < energy.length && isSilent(j)) j++;
    const runStart = i * windowSeconds;
    const runEnd = Math.min(duration, j * windowSeconds);
    i = j;
    if (runEnd - runStart < opts.minSilence) continue;
    // Margem de segurança ao redor da fala.
    let start = runStart + opts.margin;
    let end = runEnd - opts.margin;
    if (end - start < 0.25) continue;
    // A cauda da palavra: se a energia volta a subir logo depois do fim
    // do corte, a última palavra continua — encolhe o corte para não
    // comer o fim dela. O mesmo vale para o começo do corte.
    const tailWindows = Math.max(1, Math.round(opts.tailWindow / windowSeconds));
    for (let k = 0; k < tailWindows; k++) {
      const after = Math.floor(end / windowSeconds) + k;
      if (after < energy.length && energy[after] >= threshold) {
        end = Math.min(end, Math.max(start, after * windowSeconds - 0.05));
        break;
      }
    }
    for (let k = 0; k < tailWindows; k++) {
      const before = Math.ceil(start / windowSeconds) - 1 - k;
      if (before >= 0 && energy[before] >= threshold) {
        start = Math.max(start, Math.min(end, (before + 1) * windowSeconds + 0.05));
        break;
      }
    }
    if (end - start < 0.25) continue;
    // Nunca corta dentro de um trecho com fala confirmada: divide o
    // intervalo ao redor dele (ou descarta, se não sobrar nada).
    let segments: SilenceCut[] = [{ start, end }];
    for (const span of protectedSpans) {
      const next: SilenceCut[] = [];
      for (const seg of segments) {
        if (seg.end <= span.start || seg.start >= span.end) {
          next.push(seg);
          continue;
        }
        if (seg.start < span.start)
          next.push({ start: seg.start, end: span.start });
        if (seg.end > span.end) next.push({ start: span.end, end: seg.end });
      }
      segments = next;
    }
    for (const seg of segments)
      if (seg.end - seg.start >= 0.25) cuts.push(seg);
  }
  // Sanidade: se o corte tiraria mais de 90% do vídeo, a detecção está
  // errada (o áudio inteiro foi lido como silêncio) — não corta nada.
  const removed = cuts.reduce((n, c) => n + (c.end - c.start), 0);
  if (removed > 0.9 * duration) return [];
  return cuts.sort((a, b) => a.start - b.start);
}

/** Os trechos com fala confirmada de um beat (SRT/transcrição). */
export function speechSpansFromBeat(beat: Beat): SpeechSpan[] {
  const spans: SpeechSpan[] = [];
  if (
    beat.speechStart !== undefined &&
    beat.speechEnd !== undefined &&
    beat.speechEnd > beat.speechStart
  )
    spans.push({ start: beat.speechStart, end: beat.speechEnd });
  const caption = beat.caption;
  if (caption && caption.duration !== undefined) {
    const start = caption.startOffset ?? 0;
    spans.push({ start, end: start + caption.duration });
  }
  return spans;
}

/**
 * A proposta do corte seco para um beat: quantos silêncios, quanto tempo
 * sai, quanto tempo fica. Não aplica nada — só propõe.
 */
export function proposeDryCut(
  beatId: string,
  beatDuration: number,
  energy: number[],
  windowSeconds: number,
  speechSpans: SpeechSpan[],
  opts: DryCutOptions = DEFAULT_DRY_CUT_OPTIONS,
): DryCutProposal {
  const cuts = findSilenceIntervals(
    energy,
    windowSeconds,
    beatDuration,
    speechSpans,
    opts,
  );
  const removedSeconds = cuts.reduce((n, c) => n + (c.end - c.start), 0);
  return {
    beatId,
    cuts,
    originalDuration: beatDuration,
    newDuration: Math.max(0, beatDuration - removedSeconds),
    removedSeconds,
    silenceCount: cuts.length,
  };
}

/**
 * Map the sampled source audio onto the actual kept interval of the clip.
 * The UI measures savings on the timeline; applied ranges use source time.
 * Keep the edges untouched until edge trims can be restored losslessly.
 */
export function proposeDryCutForBeat(
  beat: Beat, energy: number[], windowSeconds: number,
  opts: DryCutOptions = DEFAULT_DRY_CUT_OPTIONS,
): DryCutProposal {
  const { duration } = beat.clip;
  const empty = (): DryCutProposal => ({
    beatId: beat.id, cuts: [], originalDuration: duration,
    newDuration: duration, removedSeconds: 0, silenceCount: 0,
  });
  const sourceIn = beat.clip.sourceIn ?? 0;
  const speed = beat.clip.speed ?? 1;
  const sourceEnd = Math.min(sourceIn + duration * speed, beat.clip.sourceOut ?? Infinity);
  if (!(windowSeconds > 0 && speed > 0 && sourceEnd > sourceIn)) return empty();
  const first = Math.ceil(sourceIn / windowSeconds - 1e-9);
  const last = Math.min(energy.length, Math.floor(sourceEnd / windowSeconds + 1e-9));
  if (last <= first) return empty();
  const gridIn = first * windowSeconds;
  const span = (last - first) * windowSeconds;
  const speech = speechSpansFromBeat(beat).map((s) => ({
    start: sourceIn + s.start * speed - gridIn,
    end: sourceIn + s.end * speed - gridIn,
  }));
  // Advanced safety settings describe what the creator hears during playback.
  const candidates = findSilenceIntervals(energy.slice(first, last), windowSeconds, span, speech, {
    ...opts, minSilence: opts.minSilence * speed, margin: opts.margin * speed,
    tailWindow: opts.tailWindow * speed,
  }).map((c) => ({ start: c.start + gridIn, end: c.end + gridIn }))
    .filter((c) => (c.start - sourceIn) / speed > .2 &&
      (sourceEnd - c.end) / speed > .2 && (c.end - c.start) / speed >= .25);
  const cuts: SilenceCut[] = [];
  for (const c of candidates) {
    const previous = cuts.at(-1);
    if (!previous || (c.start - previous.end) / speed > .2) cuts.push(c);
  }
  return selectDryCutRanges(empty(), cuts, speed);
}

/** Recompute the visible proposal from only the intervals the creator selected. */
export function selectDryCutRanges(proposal: DryCutProposal, cuts: SilenceCut[], speed: number): DryCutProposal {
  const removedSeconds = cuts.reduce((sum, c) => sum + (c.end - c.start) / speed, 0);
  return { ...proposal, cuts, removedSeconds, newDuration: proposal.originalDuration - removedSeconds, silenceCount: cuts.length };
}

/** The manual marks are relative to playback of the current clip, not the source file. */
export function proposeManualDryCut(beat: Beat, ranges: SilenceCut[]): DryCutProposal {
  const { duration } = beat.clip;
  const speed = beat.clip.speed ?? 1;
  const sourceIn = beat.clip.sourceIn ?? 0;
  const sourceEnd = Math.min(sourceIn + duration * speed, beat.clip.sourceOut ?? Infinity);
  const ordered = [...ranges].sort((a, b) => a.start - b.start);
  if (!Number.isFinite(speed) || speed <= 0 || !Number.isFinite(sourceIn))
    throw new Error("Não foi possível marcar este trecho do vídeo.");
  const protectedSpans = speechSpansFromBeat(beat);
  const cuts = ordered.map((range, i) => {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end - range.start < 0.25 - 1e-8)
      throw new Error("Marque pelo menos 0,25 s, com o fim depois do início.");
    if (range.start <= 0.2 || range.end >= (sourceEnd - sourceIn) / speed - 0.2)
      throw new Error("Deixe um pouco mais de 0,2 s nas pontas do clipe.");
    if (i > 0 && range.start - ordered[i - 1].end <= 0.2)
      throw new Error("Deixe mais de 0,2 s entre os trechos marcados.");
    if (protectedSpans.some((span) => range.end > span.start && range.start < span.end))
      throw new Error("Este trecho inclui fala ou legenda protegida. Ajuste as marcas.");
    return { start: sourceIn + range.start * speed, end: sourceIn + range.end * speed };
  });
  return selectDryCutRanges({
    beatId: beat.id, cuts: [], originalDuration: duration, newDuration: duration,
    removedSeconds: 0, silenceCount: 0, manual: true,
  }, cuts, speed);
}

/** Extract and decode voice locally; only small files may use the whole-file fallback. */
export async function analyzeVideoAudio(
  blob: Blob,
  windowSeconds = 0.05,
): Promise<{ energy: number[]; windowSeconds: number; duration: number }> {
  const AudioReader = typeof OfflineAudioContext === "undefined" ? undefined : OfflineAudioContext;
  if (!AudioReader) throw new Error("Este navegador não conseguiu analisar áudio. Nada foi cortado.");
  // No hardware playback, user gesture, or microphone is involved in this analysis.
  const context = new AudioReader(1, 1, 24000);
  const { extractDryCutAudio, isDryCutAudioError, MAX_ANALYSIS_SECONDS } = await import("./drycut-audio");
  let buffer: AudioBuffer;
  let start = 0;
  try {
    const onlyAudio = await extractDryCutAudio(blob);
    start = onlyAudio.start;
    buffer = await context.decodeAudioData(onlyAudio.data);
  } catch (e) {
    if (blob.size > 24 * 1024 * 1024) {
      if (isDryCutAudioError(e)) throw e;
      throw new Error("Não consegui decodificar a faixa de áudio isolada neste navegador. Nada foi cortado.");
    }
    try {
      start = 0;
      buffer = await context.decodeAudioData(await blob.arrayBuffer());
    } catch {
      if (isDryCutAudioError(e)) throw e;
      throw new Error("Não consegui analisar a faixa de áudio deste arquivo. Nada foi cortado.");
    }
  }
  if (!buffer.numberOfChannels || buffer.duration <= 0)
    throw new Error("Este vídeo não tem faixa de áudio para analisar. Nada foi cortado.");
  if (buffer.duration > MAX_ANALYSIS_SECONDS)
    throw new Error("A faixa de áudio ultrapassa o limite de análise local. Nada foi cortado.");

  // Align audio to the same source clock as the cuts. Unobserved leading
  // windows are treated as protected, not silent.
  const offset = Math.round(start / windowSeconds);
  const energy = computeEnergyEnvelope(buffer.getChannelData(0), buffer.sampleRate, windowSeconds);
  for (let ch = 1; ch < buffer.numberOfChannels; ch++) {
    const channel = computeEnergyEnvelope(buffer.getChannelData(ch), buffer.sampleRate, windowSeconds);
    channel.forEach((value, i) => { energy[i] = Math.max(energy[i], value); });
  }
  if (offset < 0) energy.splice(0, -offset);
  if (offset > 0) energy.unshift(...Array.from({ length: offset }, () => 1));
  return { energy, windowSeconds, duration: Math.max(0, start + buffer.duration) };
}

// ---- aplicar a proposta (só depois da aprovação do usuário) ----

function findBeatIn(
  story: Story,
  beatId: string,
): { episodeId: string; sceneId: string; index: number; beat: Beat } | null {
  for (const episode of story.episodes)
    for (const scene of episode.scenes) {
      const index = scene.beats.findIndex((b) => b.id === beatId);
      if (index >= 0)
        return { episodeId: episode.id, sceneId: scene.id, index, beat: scene.beats[index] };
    }
  return null;
}

function replaceBeatIn(story: Story, beat: Beat): Story {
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

function removeBeatFromScene(story: Story, beatId: string): Story {
  return {
    ...story,
    episodes: story.episodes.map((e) => ({
      ...e,
      scenes: e.scenes.map((s) => ({
        ...s,
        beats: s.beats.filter((b) => b.id !== beatId),
      })),
    })),
  };
}

/**
 * Divide o beat em dois, no tempo da timeline (`at`, segundos dentro do
 * beat). Igual ao splitBeat da história, mas a fala vai para o lado que
 * a contém: se a fala está depois do corte, o segundo beat fica com o
 * texto, a legenda e os tempos de fala (deslocados); se está antes, fica
 * tudo no primeiro. Um corte seco só divide em silêncio, então a fala
 * nunca é partida ao meio.
 */
function splitBeatKeepingSpeech(
  story: Story,
  beatId: string,
  at: number,
): { story: Story; secondId: string } {
  const found = findBeatIn(story, beatId);
  if (!found) return { story, secondId: "" };
  const { beat } = found;
  const duration = beat.clip.duration;
  const speed = beat.clip.speed ?? 1;
  const sourceIn = beat.clip.sourceIn ?? 0;
  const firstClip = {
    ...beat.clip,
    duration: at,
    sourceOut:
      beat.clip.sourceOut !== undefined ? sourceIn + at * speed : undefined,
  };
  const secondClip = {
    ...beat.clip,
    id: newId(),
    duration: duration - at,
    sourceIn: sourceIn + at * speed,
  };
  const speechAfter =
    beat.speechStart !== undefined && beat.speechStart >= at - 0.001;
  const first: Beat = { ...beat, clip: firstClip };
  if (first.caption && first.caption.startOffset !== undefined) {
    const captionEnd =
      (first.caption.startOffset ?? 0) + (first.caption.duration ?? duration);
    if (captionEnd > at)
      first.caption = {
        ...first.caption,
        duration: Math.max(0.5, at - (first.caption.startOffset ?? 0)),
      };
  }
  if (first.speechEnd !== undefined && first.speechEnd > at)
    first.speechEnd = at;
  const second: Beat = {
    ...JSON.parse(JSON.stringify(beat)) as Beat,
    id: newId(),
    text: speechAfter ? beat.text : "",
    required: false,
    hook: false,
    clip: secondClip,
    gapBefore: 0,
    speechStart:
      speechAfter && beat.speechStart !== undefined
        ? beat.speechStart - at
        : undefined,
    speechEnd:
      speechAfter && beat.speechEnd !== undefined
        ? beat.speechEnd - at
        : undefined,
    caption: null,
  };
  if (speechAfter && beat.caption) {
    const startOffset = (beat.caption.startOffset ?? 0) - at;
    second.caption = {
      ...beat.caption,
      startOffset: Math.max(0, startOffset),
      duration: beat.caption.duration,
    };
  }
  if (!speechAfter) {
    second.text = "";
    second.speechStart = undefined;
    second.speechEnd = undefined;
  }
  let next = replaceBeatIn(story, first);
  next = {
    ...next,
    episodes: next.episodes.map((e) => ({
      ...e,
      scenes: e.scenes.map((s) => {
        if (s.id !== found.sceneId) return s;
        const beats = [...s.beats];
        beats.splice(found.index + 1, 0, second);
        return { ...s, beats };
      }),
    })),
  };
  return { story: next, secondId: second.id };
}

/**
 * Aplica a proposta aprovada: tira os silêncios do beat. Cada silêncio
 * vira um beat removido, registrado no registro de cortes (reversível
 * com Restaurar). Silêncio no começo ou no fim só apara o clipe.
 * Devolve a história nova, o que foi aplicado, o que foi pulado (com o
 * motivo) e os ids do registro de cortes, para desfazer.
 */
export function applyDryCut(
  story: Story,
  proposal: DryCutProposal,
): {
  story: Story;
  applied: SilenceCut[];
  skipped: { cut: SilenceCut; reason: string }[];
  cutRecordIds: string[];
} {
  const found = findBeatIn(story, proposal.beatId);
  if (!found)
    return { story, applied: [], skipped: [], cutRecordIds: [] };
  const clip = found.beat.clip;
  const speed = clip.speed ?? 1;
  const sourceIn = clip.sourceIn ?? 0;
  const applied: SilenceCut[] = [];
  const skipped: { cut: SilenceCut; reason: string }[] = [];
  const cutRecordIds: string[] = [];
  let next = story;
  // Do fim para o começo: os tempos dos cortes anteriores não se movem.
  const ordered = [...proposal.cuts].sort((a, b) => b.start - a.start);
  for (const cut of ordered) {
    const a = (cut.start - sourceIn) / speed;
    const b = (cut.end - sourceIn) / speed;
    const current = findBeatIn(next, proposal.beatId);
    if (!current) {
      skipped.push({ cut, reason: "O beat não existe mais." });
      continue;
    }
    const currentDuration = current.beat.clip.duration;
    // Never restore earlier trimmed media, trim edges without a reversible
    // cut record, or cross into the right fragment of an overlapping cut.
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= .2 || b >= currentDuration - .2) {
      skipped.push({ cut, reason: "O silêncio não está inteiro dentro do trecho editado." });
      continue;
    }
    if (speechSpansFromBeat(current.beat).some((span) => b > span.start && a < span.end)) {
      skipped.push({ cut, reason: "O corte alcança uma fala ou legenda protegida." });
      continue;
    }
    // Silêncio no meio: divide nos dois limites e remove o trecho.
    if (b - a < 0.25 - 1e-8) {
      skipped.push({ cut, reason: "Silêncio curto demais para cortar." });
      continue;
    }
    // Primeiro divide no fim do silêncio, depois no começo — sempre
    // sobre a história resultante da divisão anterior.
    const firstSplit = splitBeatKeepingSpeech(next, proposal.beatId, b);
    if (!firstSplit.secondId) {
      skipped.push({ cut, reason: "Não foi possível dividir o beat." });
      continue;
    }
    const secondSplit = splitBeatKeepingSpeech(
      firstSplit.story,
      proposal.beatId,
      a,
    );
    if (!secondSplit.secondId) {
      skipped.push({ cut, reason: "Não foi possível dividir o beat." });
      continue;
    }
    const silenceId = secondSplit.secondId;
    const silenceBeat = findBeatIn(secondSplit.story, silenceId)?.beat;
    if (!silenceBeat) {
      skipped.push({ cut, reason: "O trecho de silêncio não foi encontrado." });
      continue;
    }
    // Registra o corte (regra 4) e remove o beat de silêncio.
    const record = {
      id: newId(),
      beatId: silenceBeat.id,
      sceneId: silenceBeat.sceneId,
      text: silenceBeat.text,
      wasRequired: false,
      wasHook: false,
      index: findBeatIn(secondSplit.story, silenceId)?.index ?? 0,
      beat: JSON.parse(JSON.stringify(silenceBeat)) as Beat,
      reason: `Corte seco: ${((cut.end - cut.start) / speed).toFixed(1).replace(".", ",")} s ${proposal.manual ? "marcados manualmente" : "de silêncio"}`,
      at: new Date().toISOString(),
      restored: false,
    };
    next = {
      ...secondSplit.story,
      cutLog: [...secondSplit.story.cutLog, record],
    };
    next = removeBeatFromScene(next, silenceId);
    cutRecordIds.push(record.id);
    applied.push(cut);
  }
  return { story: next, applied, skipped, cutRecordIds };
}
