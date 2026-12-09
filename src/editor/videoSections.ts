import { activeEpisode, beatStartTime, defaultCaptionFor, findBeatByClip, type Beat, type Story } from "./story";
import { split } from "./operations";
import { captionBasis } from "./timedText";
import type { Clip } from "./types";

export const SECTION_MARGIN = .08;

export function canDivideVideo(clip: Clip | undefined, at: number): boolean {
  return !!clip && clip.type === "video" && Number.isFinite(at)
    && at >= clip.start + SECTION_MARGIN && at <= clip.start + clip.duration - SECTION_MARGIN;
}

/** A boundary, not a deletion: playback ranges remain contiguous. */
export function divideVideo(story: Story, clipId: string, at: number): { story: Story; secondId?: string } {
  const found = findBeatByClip(story, clipId);
  if (!found || found.episode.id !== activeEpisode(story)?.id) return { story };
  const { beat, scene, index, episode } = found;
  const start = beatStartTime(story, beat.id)!;
  const clip = { ...beat.clip, start };
  if (!canDivideVideo(clip, at)) return { story };
  const [left, right] = split(clip, at);
  const cut = left.duration;
  const originalCaption = defaultCaptionFor(beat);
  const part = (nextClip: Clip, from: number, until: number) => {
    const fromCaption = originalCaption?.startOffset ?? 0;
    const captionStart = Math.max(from, fromCaption);
    const captionEnd = Math.min(until, fromCaption + (originalCaption?.duration ?? clip.duration));
    const caption = originalCaption && captionEnd > captionStart
      ? { ...originalCaption, startOffset: captionStart - from, duration: captionEnd - captionStart } : null;
    const speechStart = Math.max(from, beat.speechStart ?? from);
    const speechEnd = Math.min(until, beat.speechEnd ?? until);
    const markedSpeech = beat.speechStart !== undefined && beat.speechEnd !== undefined && speechEnd > speechStart;
    return { ...beat, clip: nextClip, caption, suppressGeneratedCaption: !caption,
      speechStart: markedSpeech ? speechStart - from : undefined,
      speechEnd: markedSpeech ? speechEnd - from : undefined };
  };
  const first = part({ ...left, id: clip.id }, 0, cut);
  const second: Beat = { ...part(right, cut, clip.duration), id: crypto.randomUUID(),
    gapBefore: 0, hook: false, required: false };
  const beats = [...scene.beats.slice(0, index), first, second, ...scene.beats.slice(index + 1)];
  const manualText = episode.manualText?.map(c => c.sectionId === clipId ? { ...c, sectionId: undefined } : c);
  const mediaLayers = episode.mediaLayers?.map(layer =>
    layer.sectionId === clipId || layer.continuedSectionIds?.includes(clipId)
      ? { ...layer, continuedSectionIds: [...(layer.continuedSectionIds ?? []), right.id] }
      : layer);
  let nextEpisode = { ...episode, manualText, mediaLayers, scenes: episode.scenes.map(s => s.id === scene.id ? { ...s, beats } : s) };
  // A division does not move or remove any speech. Keep existing, corrected subtitles.
  if (episode.speechCaptions?.basis === captionBasis(episode)) {
    nextEpisode = { ...nextEpisode, speechCaptions: { ...episode.speechCaptions, basis: captionBasis(nextEpisode) } };
  }
  const cutLog = story.cutLog.map(c => c.sceneId === scene.id && !c.restored && c.index > index ? { ...c, index: c.index + 1 } : c);
  return { story: { ...story, cutLog, episodes: story.episodes.map(e => e.id === episode.id ? nextEpisode : e) }, secondId: right.id };
}
