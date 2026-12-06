/**
 * Exclusão de mídia (Fase 1 — revisão do assistente, 2026-12-06).
 *
 * Até aqui só existia `deleteMedia` no storage — e ele só era usado ao
 * apagar um projeto inteiro. Excluir um clipe na timeline cortava o beat
 * (ia para o registro de cortes), mas o arquivo continuava na biblioteca
 * sem nenhum caminho para sair de lá.
 *
 * Estes helpers são puros: dado o projeto, dizem quais clipes (e quais
 * beats da história) usam um asset, e se ele pode sair direto ou se está
 * em uso na montagem. A exclusão em si vive no App: sem uso, remove o
 * asset e apaga o blob; em uso, corta os beats (via `removeBeat`, que vai
 * para o registro de cortes e é reversível) e depois exclui o asset.
 */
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
  return { assetId, clipIds, beatIds };
}

/**
 * Pode excluir direto? `inUse` é falso quando nenhum clipe da timeline
 * usa o asset — aí a exclusão é só tirar da biblioteca e apagar o blob.
 * Quando está em uso, a exclusão precisa cortar os beats primeiro.
 */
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
