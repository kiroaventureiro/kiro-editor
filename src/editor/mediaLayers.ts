import type { Clip } from "./types";

export interface MediaLayer {
  id: string;
  assetId: string;
  name: string;
  kind: "video" | "image";
  sectionId?: string;
  /** More sections created by splitting the initially selected section. */
  continuedSectionIds?: string[];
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
    && (layer.continuedSectionIds === undefined ||
      (typeof layer.sectionId === "string" && Array.isArray(layer.continuedSectionIds)
        && layer.continuedSectionIds.every(id => typeof id === "string")))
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
  const scope = layer.sectionId ? new Set([layer.sectionId, ...(layer.continuedSectionIds ?? [])]) : undefined;
  let start = 0, end = videoEnd;
  if (scope) {
    start = Infinity;
    end = 0;
    for (const section of sections) {
      if (!scope.has(section.id)) continue;
      start = Math.min(start, section.start);
      end = Math.max(end, section.start + section.duration);
    }
    if (start === Infinity) return;
  }
  // One continuous clip: an inserted video must not restart at the new marker.
  const duration = Math.min(end - start, layer.kind === "video" ? (layer.mediaDuration ?? 0) : Infinity);
  if (duration <= 0) return;
  return {
    id: layer.id, assetId: layer.assetId, name: layer.name, type: "overlay", start, duration,
    sourceIn: 0, sourceOut: duration, speed: 1, audioMuted: true,
    x: layer.x, y: layer.y, scale: layer.scale, chromaKey: layer.chromaKey, fit: "conter",
  };
}
