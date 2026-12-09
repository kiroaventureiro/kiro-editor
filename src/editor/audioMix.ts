import type { Clip } from "./types";

export type AudioLayerKind = "narracao" | "musica" | "efeito";

export interface AudioLayer {
  id: string;
  assetId: string;
  name: string;
  kind: AudioLayerKind;
  start: number;
  duration: number;
}

const MIX_VOLUME: Record<AudioLayerKind, number> = { narracao: .85, musica: .3, efeito: .5 };

export function isAudioLayer(layer: unknown): layer is AudioLayer {
  if (typeof layer !== "object" || layer === null) return false;
  const c = layer as Partial<AudioLayer>;
  return typeof c.id === "string" && typeof c.assetId === "string" && typeof c.name === "string"
    && (c.kind === "narracao" || c.kind === "musica" || c.kind === "efeito")
    && typeof c.start === "number" && Number.isFinite(c.start) && c.start >= 0
    && typeof c.duration === "number" && Number.isFinite(c.duration) && c.duration > 0;
}

/** Additional audio is placed against video time. It never lengthens the video. */
export function audioLayerClip(layer: AudioLayer, videoEnd: number): Clip | undefined {
  if (!isAudioLayer(layer) || layer.start >= videoEnd) return undefined;
  const duration = Math.min(layer.duration, videoEnd - layer.start);
  return {
    id: layer.id, assetId: layer.assetId, name: layer.name, start: layer.start, duration,
    type: "audio", sourceIn: 0, sourceOut: duration, speed: 1, volume: MIX_VOLUME[layer.kind],
    fadeIn: Math.min(.015, duration / 4), fadeOut: Math.min(.035, duration / 4),
  };
}
