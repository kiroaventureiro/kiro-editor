/** References to a media file across the active timeline and all story episodes. */
import type { KiroProject } from "./types";

export interface AssetUsage {
  assetId: string;
  /** Ids dos clipes da timeline que usam o asset. */
  clipIds: string[];
  /** Ids dos beats da história (todas as cenas do episódio ativo e dos demais) cujos clipes usam o asset. */
  beatIds: string[];
}

/** Quais clipes (e beats) usam este asset. */
export function assetUsage(
  project: KiroProject,
  assetId: string,
): AssetUsage {
  const clipIds = project.tracks
    .flatMap((t) => t.clips)
    .filter((c) => c.assetId === assetId)
    .map((c) => c.id);
  const beatIds: string[] = [];
  const story = project.story;
  if (story) {
    for (const episode of story.episodes)
      for (const scene of episode.scenes)
        for (const beat of scene.beats)
          if (beat.clip.assetId === assetId) beatIds.push(beat.id);
  }
  const allClipIds = new Set(clipIds);
  for (const episode of story?.episodes ?? [])
    for (const layer of [...(episode.audioLayers ?? []), ...(episode.mediaLayers ?? [])])
      if (layer.assetId === assetId) allClipIds.add(layer.id);
  return { assetId, clipIds: [...allClipIds], beatIds };
}

/** Does removing the asset from the library also affect the montage? */
export function canDeleteAsset(
  project: KiroProject,
  assetId: string,
): AssetUsage & { inUse: boolean } {
  const usage = assetUsage(project, assetId);
  // Em uso se algum clipe da timeline usa o asset — ou se algum beat da
  // história usa (inclusive de episódio não ativo: a trilha só reflete o
  // episódio ativo, mas o beat continua apontando para o asset).
  return {
    ...usage,
    inUse: usage.clipIds.length > 0 || usage.beatIds.length > 0,
  };
}
