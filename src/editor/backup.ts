import { cleanProject, getMediaBlob, hydrate, saveProjectWithMedia, validateProject } from "./storage";
import type { Clip, KiroProject } from "./types";
import { isAudioLayer } from "./audioMix";
import { isMediaLayer } from "./mediaLayers";
import { captionBasis } from "./timedText";

const MAGIC = new TextEncoder().encode("KIROPRJ1");
const PREFIX_BYTES = MAGIC.length + 4;
const MAX_HEADER = 20 * 1024 * 1024;
export const MAX_BACKUP_BYTES = 512 * 1024 * 1024;
type Entry = { id: string; mime: string; size: number };
type Manifest = { project: KiroProject; entries: Entry[] };

/** Local binary container: magic, uint32 little-endian JSON length, JSON, media in table order. */
export async function buildProjectBackup(project: KiroProject): Promise<Blob> {
  const entries: Entry[] = [];
  const parts: Blob[] = [];
  let total = 0;
  for (const asset of project.assets) {
    const blob = await getMediaBlob(asset.id);
    if (!blob?.size)
      throw new Error(`Reconecte “${asset.name}” antes de baixar a cópia completa.`);
    total += blob.size;
    if (total > MAX_BACKUP_BYTES)
      throw new Error("A cópia completa excede 512 MB. Guarde os originais e a cópia só da edição.");
    entries.push({ id: asset.id, mime: blob.type, size: blob.size });
    parts.push(blob);
  }
  // Refuse to label an older project with orphaned cut media a full recovery.
  copyProjectWithNewAssetIds(cleanProject(project), new Map(project.assets.map(a => [a.id, a.id])), project.id);
  const header = new TextEncoder().encode(JSON.stringify({ project: cleanProject(project), entries } satisfies Manifest));
  if (header.byteLength > MAX_HEADER || PREFIX_BYTES + header.byteLength + total > MAX_BACKUP_BYTES)
    throw new Error("A cópia completa excede o limite. Guarde os originais e a cópia só da edição.");
  const prefix = new Uint8Array(PREFIX_BYTES);
  prefix.set(MAGIC);
  new DataView(prefix.buffer).setUint32(MAGIC.length, header.byteLength, true);
  return new Blob([prefix, header, ...parts], { type: "application/octet-stream" });
}

function copyProjectWithNewAssetIds(project: KiroProject, ids: Map<string, string>, id: string): KiroProject {
  const clip = (c: Clip): Clip => {
    if (!c || typeof c !== "object") throw new Error("A cópia tem um clipe inválido.");
    if (c.assetId === undefined) return { ...c };
    const assetId = ids.get(c.assetId);
    if (!assetId) throw new Error("A edição ou o histórico aponta para uma mídia ausente.");
    return { ...c, assetId };
  };
  const story = project.story;
  if (story && (!story.episodes.length || !story.episodes.some(ep => ep?.id === story.activeEpisodeId)))
    throw new Error("A cópia não tem um episódio ativo válido.");
  return {
    ...project,
    id,
    assets: project.assets.map((a) => ({ ...a, id: ids.get(a.id)!, path: "" })),
    tracks: project.tracks.map((t) => ({ ...t, clips: t.clips.map(clip) })),
    story: story ? {
      ...story,
      episodes: story.episodes.map(ep => {
        const copied = {
          ...ep, audioLayers: ep.audioLayers?.map(layer => {
            if (!isAudioLayer(layer)) throw new Error("A cópia tem um áudio inválido.");
            const assetId = ids.get(layer.assetId);
            if (!assetId) throw new Error("A edição aponta para um áudio ausente.");
            return { ...layer, assetId };
          }),
          mediaLayers: ep.mediaLayers?.map(layer => {
            if (!isMediaLayer(layer)) throw new Error("A cópia tem uma camada inválida.");
            const assetId = ids.get(layer.assetId);
            if (!assetId) throw new Error("A edição aponta para uma camada ausente.");
            return { ...layer, assetId };
          }),
          scenes: ep.scenes.map((sc) => ({
            ...sc, beats: sc.beats.map((b) => ({ ...b, clip: clip(b.clip) })),
          })),
        };
        // Asset IDs change on import, but timing and handmade corrections do not.
        // Do not make previously stale captions look synchronized.
        const captions = ep.speechCaptions;
        if (captions && captions.basis === captionBasis(ep))
          copied.speechCaptions = { ...captions, basis: captionBasis(copied) };
        return copied;
      }),
      cutLog: story.cutLog.map((c) => ({ ...c, beat: { ...c.beat, clip: clip(c.beat.clip) } })),
    } : undefined,
  };
}

export async function openProjectBackup(file: Blob): Promise<KiroProject> {
  if (file.size > MAX_BACKUP_BYTES) throw new Error("A cópia passa de 512 MB.");
  if (file.size < PREFIX_BYTES) throw new Error("Cópia inválida ou incompleta.");
  const prefix = new Uint8Array(await file.slice(0, PREFIX_BYTES).arrayBuffer());
  if (!MAGIC.every((b, i) => prefix[i] === b)) throw new Error("Formato de cópia não reconhecido.");
  const headerLength = new DataView(prefix.buffer).getUint32(MAGIC.length, true);
  let offset = PREFIX_BYTES + headerLength;
  if (!headerLength || headerLength > MAX_HEADER || offset > file.size)
    throw new Error("Cópia inválida ou incompleta.");
  const manifest: Manifest = JSON.parse(await file.slice(PREFIX_BYTES, offset).text());
  const project = validateProject(manifest?.project);
  if (!Array.isArray(manifest.entries) || manifest.entries.length !== project.assets.length)
    throw new Error("A lista de mídias da cópia está incompleta.");
  const ids = new Map(project.assets.map((asset) => [asset.id, crypto.randomUUID()]));
  const seen = new Set<string>();
  const blobs = new Map<string, Blob>();
  for (const entry of manifest.entries) {
    if (!entry || !ids.has(entry.id) || seen.has(entry.id) || !Number.isSafeInteger(entry.size) ||
        entry.size <= 0 || offset + entry.size > file.size || typeof entry.mime !== "string")
      throw new Error("A cópia tem uma mídia inválida ou incompleta.");
    seen.add(entry.id);
    // Use the file's verified byte boundary, not a filename, URL or arbitrary offset.
    blobs.set(ids.get(entry.id)!, file.slice(offset, offset + entry.size, entry.mime));
    offset += entry.size;
  }
  if (offset !== file.size) throw new Error("A cópia contém dados inesperados.");
  const copied = copyProjectWithNewAssetIds(project, ids, crypto.randomUUID());
  await saveProjectWithMedia(copied, blobs);
  return hydrate(copied);
}
