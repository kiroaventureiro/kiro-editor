import type { Clip, KiroProject } from "./types";
import type { CaptionEffectId } from "./captionEffects";
import { overlayY, type OverlayPosition } from "./overlayPosition";
import type { Episode } from "./story";
import { DEFAULT_LETTER_STYLE, type LetterStyleId } from "./letterStyles";

export interface TimedText { id: string; start: number; end: number; text: string; letterStyle?: LetterStyleId; position?: OverlayPosition; sectionId?: string }
export interface SpeechCaptions { basis: string; cues: TimedText[]; kind: "auto" | "srt" }

export function videoDuration(project: KiroProject): number {
  return project.tracks.filter(t => t.type === "video").reduce((end, t) =>
    t.clips.reduce((n, c) => Math.max(n, c.start + c.duration), end), 0);
}

export function captionBasis(episode: Episode): string {
  return JSON.stringify(episode.scenes.flatMap(s => s.beats.filter(b => b.clip.type === "video").map(b => {
    const c = b.clip;
    return [c.id, c.assetId, b.gapBefore ?? 0, c.duration, c.sourceIn ?? 0, c.sourceOut, c.speed ?? 1];
  })));
}

export function captionCues(chunks: { timestamp: [number, number | null]; text: string }[], duration: number): TimedText[] {
  const cues: TimedText[] = [];
  for (const chunk of chunks) {
    const [a, b] = chunk.timestamp;
    const text = chunk.text.replace(/\s+/g, " ").trim();
    if (!text || /^[[(].*[\])]$/.test(text) || !Number.isFinite(a)) continue;
    const start = Math.max(a, cues.at(-1)?.end ?? 0, 0);
    const end = Math.min(b ?? duration, duration);
    if (!Number.isFinite(end) || end - start < .15) continue;
    cues.push({ id: crypto.randomUUID(), start, end, text: text.slice(0, 400) });
  }
  return cues;
}

export function timedTextClip(cue: TimedText, manual: boolean, captionStyle?: LetterStyleId, effect?: CaptionEffectId, captionPosition?: OverlayPosition): Clip | null {
  if (!cue || typeof cue.id !== "string" || typeof cue.text !== "string" || !cue.text.trim() ||
      !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end <= cue.start) return null;
  const text = cue.text.trim().slice(0, 400);
  const wrapped = text.split("\n").map(line => line.match(/.{1,38}(\s|$)|.{1,38}/g)?.map(s => s.trim()).join("\n") ?? "").join("\n");
  return {
    id: `${manual ? "manual-overlay-" : "speech-caption-"}${cue.id}`,
    type: "text", name: text.slice(0, 40), text: wrapped, start: cue.start, duration: cue.end - cue.start,
    captionEffect: manual ? undefined : effect,
    letterStyle: manual ? cue.letterStyle : captionStyle ?? DEFAULT_LETTER_STYLE,
    y: overlayY(manual ? cue.position : captionPosition, manual), fontSize: manual ? 6 : 5, color: manual ? "#ffffff" : "#ffe14d",
  };
}
