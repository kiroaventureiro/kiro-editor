import { extractDryCutAudio } from "./drycut-audio";
import { getMediaBlob } from "./storage";
import type { KiroProject } from "./types";
import { videoDuration } from "./timedText";

const RATE = 16000;
export const MAX_CAPTION_DURATION = 180;

export async function montageSpeech(project: KiroProject, signal: AbortSignal): Promise<Float32Array | null> {
  const clips = project.tracks.filter(t => t.type === "video").flatMap(t => t.clips);
  const duration = videoDuration(project);
  if (duration > MAX_CAPTION_DURATION)
    throw new Error("A legenda automática neste aparelho aceita até 3 minutos por montagem.");
  const videoIds = new Set(project.assets.filter(a => a.type === "video").map(a => a.id));
  const assets = [...new Set(clips.map(c => c.assetId).filter((id): id is string => !!id && videoIds.has(id)))];
  if (!assets.length || !duration) throw new Error("Importe um vídeo com fala antes de gerar as legendas.");
  const AudioReader = globalThis.OfflineAudioContext;
  if (!AudioReader) throw new Error("Este navegador não conseguiu ler o áudio localmente.");
  const pcm = new Float32Array(Math.ceil(duration * RATE));
  const decoder = new AudioReader(1, 1, RATE);
  for (const asset of assets) {
    signal.throwIfAborted();
    const file = await getMediaBlob(asset);
    if (!file?.size) throw new Error("Reconecte o vídeo ausente antes de gerar as legendas.");
    let audioStart = 0;
    let samples: AudioBuffer;
    try {
      const encoded = await extractDryCutAudio(file);
      audioStart = encoded.start;
      samples = await decoder.decodeAudioData(encoded.data);
    } catch (error) {
      if (error instanceof Error && error.message.includes("não tem faixa de áudio")) continue;
      // Safari can decode some containers directly when remux timing is
      // discontinuous. Bound the full-file fallback before allocating it.
      if (file.size > 20 * 1024 * 1024)
        throw new Error("Não consegui ler a faixa de áudio deste arquivo grande.");
      audioStart = 0;
      try { samples = await decoder.decodeAudioData(await file.arrayBuffer()); }
      catch { throw new Error("O navegador não conseguiu decodificar o áudio desse vídeo."); }
    }
    signal.throwIfAborted();
    for (const clip of clips.filter(c => c.assetId === asset)) {
      const offset = ((clip.sourceIn ?? 0) - audioStart) * RATE;
      const speed = clip.speed ?? 1;
      const src = Array.from({ length: samples.numberOfChannels }, (_, i) => samples.getChannelData(i));
      const start = Math.round(clip.start * RATE);
      const end = Math.min(pcm.length, Math.round((clip.start + clip.duration) * RATE));
      for (let i = start; i < end; i++) {
        const p = offset + (i - start) * speed;
        const a = Math.floor(p);
        if (a < 0 || a >= samples.length) continue;
        const frac = p - a;
        let value = 0;
        for (const ch of src) value += ch[a] * (1 - frac) + (ch[a + 1] ?? ch[a]) * frac;
        pcm[i] = value / src.length;
      }
    }
  }
  // Don't send a silent montage to a model that may invent text.
  let active = 0;
  for (const sample of pcm) if (Math.abs(sample) > .004) active++;
  return active >= RATE * .08 ? pcm : null;
}

export type SpeechChunk = { timestamp: [number, number | null]; text: string };
export type SpeechQuality = "fast" | "accurate";
export type SpeechRequest = { pcm: Float32Array; quality: SpeechQuality };
type WorkerResult = { status: "download" | "working" } |
  { status: "done"; chunks: SpeechChunk[] } | { status: "error"; stage: "download" | "working" };

export function recognizeSpeech(pcm: Float32Array, signal: AbortSignal, progress: (status: "download" | "working") => void, quality: SpeechQuality = "fast"): Promise<SpeechChunk[]> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./transcription.worker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => {
      done(); reject(new Error("A transcrição demorou demais. Tente um trecho menor ou importe um SRT."));
    }, (quality === "accurate" ? 6 : 4) * 60 * 1000);
    const done = () => { clearTimeout(timer); worker.terminate(); signal.removeEventListener("abort", abort); };
    const abort = () => { done(); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
      if (data.status === "download" || data.status === "working") progress(data.status);
      else if (data.status === "done") { done(); resolve(data.chunks); }
      else if (data.status === "error") {
        done();
        reject(new Error(data.stage === "download"
          ? "Não consegui carregar o modelo. Confira a conexão e tente novamente."
          : "Não consegui transcrever neste aparelho. Tente um vídeo menor ou importe um SRT."));
      }
    };
    worker.onerror = () => { done(); reject(new Error("A transcrição local não abriu neste navegador.")); };
    worker.postMessage({ pcm, quality } satisfies SpeechRequest, [pcm.buffer]);
  });
}
