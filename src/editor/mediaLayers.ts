import type { Clip } from "./types";

export interface MediaLayer {
  id: string;
  assetId: string;
  name: string;
  kind: "video" | "image";
  sectionId?: string;
  mediaDuration?: number;
  x: number;
  y: number;
  scale: number;
  chromaKey?: "green";
}

export function isMediaLayer(input: unknown): input is MediaLayer {
  if (typeof input !== "object" || input === null) return false;
  const layer = input as Partial<MediaLayer>;
  return typeof layer.id === "string" && typeof layer.assetId === "string" && typeof layer.name === "string"
    && (layer.sectionId === undefined || typeof layer.sectionId === "string")
    && (layer.kind === "image" || (layer.kind === "video" && typeof layer.mediaDuration === "number"
      && Number.isFinite(layer.mediaDuration) && layer.mediaDuration > 0))
    && typeof layer.x === "number" && Number.isFinite(layer.x) && Math.abs(layer.x) <= 100
    && typeof layer.y === "number" && Number.isFinite(layer.y) && Math.abs(layer.y) <= 100
    && typeof layer.scale === "number" && Number.isFinite(layer.scale) && layer.scale > 0 && layer.scale <= 1
    && (layer.chromaKey === undefined || layer.chromaKey === "green");
}

/** Resolve against the current split boundaries rather than obsolete absolute time. */
export function mediaLayerClip(layer: MediaLayer, sections: Clip[], videoEnd: number): Clip | undefined {
  if (!isMediaLayer(layer)) return;
  const scope = layer.sectionId ? sections.find(clip => clip.id === layer.sectionId) : undefined;
  if (layer.sectionId && !scope) return;
  const start = scope?.start ?? 0;
  const duration = Math.min(scope?.duration ?? videoEnd, layer.kind === "video" ? (layer.mediaDuration ?? 0) : Infinity);
  if (duration <= 0) return;
  return {
    id: layer.id, assetId: layer.assetId, name: layer.name, type: "overlay", start, duration,
    sourceIn: 0, sourceOut: duration, speed: 1, audioMuted: true,
    x: layer.x, y: layer.y, scale: layer.scale, chromaKey: layer.chromaKey, fit: "conter",
  };
}
