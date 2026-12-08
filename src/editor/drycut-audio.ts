import {
  BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink,
  Input, MATROSKA, MP4, Mp4OutputFormat, QTFF, Output, WavOutputFormat, WEBM, WebMOutputFormat,
} from "mediabunny";

const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
// A decoded float stereo track is much larger than the compressed audio.
export const MAX_ANALYSIS_SECONDS = 12 * 60;

class DryCutAudioError extends Error {}
export function isDryCutAudioError(value: unknown): value is Error {
  return value instanceof DryCutAudioError;
}

/** Read just compressed audio packets, never the complete video into memory. */
export async function extractDryCutAudio(file: Blob): Promise<{ data: ArrayBuffer; start: number }> {
  const input = new Input({
    source: new BlobSource(file, { maxCacheSize: 4 * 1024 * 1024 }),
    formats: [MP4, QTFF, WEBM, MATROSKA],
  });
  let output: Output | undefined;
  let finalized = false;
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new DryCutAudioError("Este vídeo não tem faixa de áudio. Nada foi cortado.");
    const [codec, config, channels] = await Promise.all([track.getCodec(), track.getDecoderConfig(), track.getNumberOfChannels()]);
    if (!codec || !config || channels > 2)
      throw new DryCutAudioError("Não consegui ler a faixa de áudio deste arquivo. Nada foi cortado.");
    const formats = [new Mp4OutputFormat(), new WebMOutputFormat(), new WavOutputFormat()];
    // Native Web Audio can decode AAC in MP4 on Safari without WebCodecs.
    const selected = codec === "opus" || codec === "vorbis" ? [formats[1], ...formats] : formats;
    const format = selected.find((f) => f.getSupportedAudioCodecs().includes(codec));
    if (!format) throw new DryCutAudioError("O formato de áudio não é compatível com a análise. Nada foi cortado.");
    const packets = new EncodedPacketSink(track);
    const first = await packets.getFirstPacket();
    if (!first || !Number.isFinite(first.timestamp) || Math.abs(first.timestamp) > MAX_ANALYSIS_SECONDS)
      throw new DryCutAudioError("Este vídeo não tem áudio legível. Nada foi cortado.");
    const target = new BufferTarget();
    const source = new EncodedAudioPacketSource(codec);
    output = new Output({ format, target });
    output.addAudioTrack(source);
    await output.start();
    let count = 0;
    let bytes = 0;
    let previousEnd = first.timestamp;
    for await (const packet of packets.packets(first)) {
      bytes += packet.byteLength;
      if (bytes > MAX_AUDIO_BYTES || packet.timestamp - first.timestamp > MAX_ANALYSIS_SECONDS)
        throw new DryCutAudioError("A faixa de áudio ultrapassa o limite de análise local. Nada foi cortado.");
      // A discontinuity may shift the resulting samples relative to the source film.
      if (!Number.isFinite(packet.timestamp) || !Number.isFinite(packet.duration) ||
          packet.duration <= 0 || Math.abs(packet.timestamp - previousEnd) > .09)
        throw new DryCutAudioError("O áudio tem saltos de tempo que impedem um corte seguro. Nada foi cortado.");
      previousEnd = packet.timestamp + packet.duration;
      const shifted = packet.clone({ timestamp: Math.max(0, packet.timestamp - first.timestamp) });
      await source.add(shifted, count++ === 0 ? { decoderConfig: config } : undefined);
    }
    await output.finalize();
    finalized = true;
    if (!target.buffer?.byteLength || !count)
      throw new DryCutAudioError("Este vídeo não tem áudio legível. Nada foi cortado.");
    return { data: target.buffer, start: first.timestamp };
  } finally {
    if (output && !finalized) await output.cancel().catch(() => {});
    input.dispose();
  }
}
