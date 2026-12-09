export type CreatorAudioKind = "narracao" | "musica" | "efeito";
export const CREATOR_AUDIO_LABEL = { narracao: "Narração", musica: "Música", efeito: "Efeito sonoro" } as const;
export const CREATOR_SOUND_GROUPS = [
  { label: "Passagens", sounds: [
    { id: "vento", name: "Passagem de ar", seconds: .52 },
    { id: "impacto", name: "Impacto", seconds: .46 },
  ] },
  { label: "Reações", sounds: [
    { id: "pop", name: "Pop", seconds: .22 },
    { id: "salto", name: "Salto cômico", seconds: .42 },
  ] },
  { label: "Destaques", sounds: [
    { id: "brilho", name: "Brilho", seconds: .62 },
    { id: "sinal", name: "Sinal curto", seconds: .27 },
  ] },
] as const;

type Sound = (typeof CREATOR_SOUND_GROUPS)[number]["sounds"][number];

const SAMPLE_RATE = 22050;
const sine = (phase: number) => Math.sin(2 * Math.PI * phase);

// Original one-shot sounds, synthesized locally from oscillators and seeded noise.
export function renderCreatorSound(sound: Sound): ArrayBuffer {
  const samples = Math.round(sound.seconds * SAMPLE_RATE);
  const bytes = new ArrayBuffer(44 + samples * 2);
  const data = new DataView(bytes);
  const tag = (offset: number, word: string) => {
    for (let i = 0; i < word.length; i++) data.setUint8(offset + i, word.charCodeAt(i));
  };
  tag(0, "RIFF"); data.setUint32(4, bytes.byteLength - 8, true);
  tag(8, "WAVE"); tag(12, "fmt "); data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); data.setUint16(22, 1, true);
  data.setUint32(24, SAMPLE_RATE, true); data.setUint32(28, SAMPLE_RATE * 2, true);
  data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  tag(36, "data"); data.setUint32(40, samples * 2, true);
  let seed = 7241, smoothNoise = 0, phase = 0;
  for (let i = 0; i < samples; i++) {
    const t = i / SAMPLE_RATE;
    const u = i / samples;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    smoothNoise += (noise - smoothNoise) * (.06 + .4 * Math.sin(Math.PI * u));
    let amplitude = 0;
    switch (sound.id) {
      case "vento":
        amplitude = smoothNoise * Math.sin(Math.PI * u) ** 2 * .62;
        break;
      case "impacto":
        phase += (42 + 82 * Math.exp(-25 * t)) / SAMPLE_RATE;
        amplitude = (.43 * sine(phase) + smoothNoise * .28) * Math.exp(-11 * t);
        break;
      case "pop":
        phase += (210 + 950 * Math.exp(-46 * t)) / SAMPLE_RATE;
        amplitude = sine(phase) * Math.exp(-26 * t) * .53;
        break;
      case "salto":
        phase += (180 + 630 * Math.sin(Math.PI * u / 2)) / SAMPLE_RATE;
        amplitude = (sine(phase) + .28 * sine(2 * phase)) * Math.exp(-6 * t) * .4;
        break;
      case "brilho":
        amplitude = [659.25, 987.77, 1318.51].reduce((sum, hz, n) => {
          const offset = t - n * .09;
          return offset < 0 ? sum : sum + sine(hz * offset) * Math.min(offset / .009, 1) * Math.exp(-8 * offset) * .24;
        }, 0);
        break;
      case "sinal":
        amplitude = (sine(880 * t) + .27 * sine(1760 * t)) * Math.exp(-12 * t) * .38;
        break;
    }
    const envelope = Math.min(i / 90, (samples - 1 - i) / 160, 1);
    data.setInt16(44 + 2 * i, Math.round(amplitude * envelope * 32767), true);
  }
  return bytes;
}

export function creatorSoundFile(sound: Sound): File {
  return new File([renderCreatorSound(sound)], `${sound.name}.wav`, { type: "audio/wav" });
}

export async function narrationFile(recording: Blob, durationMs: number): Promise<File> {
  const webm = /^(audio|video)\/webm/.test(recording.type);
  let normalized = recording;
  if (webm) {
    // MediaRecorder usually omits duration in WebM; imported metadata needs it.
    const { default: fixDuration } = await import("fix-webm-duration");
    normalized = await fixDuration(recording, durationMs, { logger: false });
  }
  const extension = webm ? "webm" : recording.type.includes("ogg") ? "ogg" : "m4a";
  const type = webm ? "audio/webm" : extension === "ogg" ? "audio/ogg" : "audio/mp4";
  return new File([normalized], `Narração.${extension}`, { type });
}
