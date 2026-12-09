import type { Clip, Track } from "./types";

export type VideoTransitionId = "none" | "black" | "white";

export const VIDEO_TRANSITIONS: { id: VideoTransitionId; label: string; description: string }[] = [
  { id: "none", label: "Sem transição", description: "Muda direto de um trecho para o outro." },
  { id: "black", label: "Escurecer", description: "Passa suavemente pelo preto." },
  { id: "white", label: "Clarear", description: "Passa suavemente pelo branco." },
];

export interface VideoJoin {
  id: string;
  left: Clip;
  right: Clip;
  at: number;
  leftNumber: number;
  rightNumber: number;
}

export function videoJoins(clips: readonly Clip[]): VideoJoin[] {
  const visible = clips.filter(c => c.type === "video" && c.duration > 0)
    .slice().sort((a, b) => a.start - b.start);
  return visible.flatMap((right, i) => {
    const left = visible[i - 1];
    return left && Math.abs(left.start + left.duration - right.start) <= .003
      ? [{ id: right.id, left, right, at: right.start, leftNumber: i, rightNumber: i + 1 }] : [];
  });
}

export function transitionWindows(tracks: readonly Track[], choices?: Readonly<Record<string, VideoTransitionId>>) {
  if (!choices || !Object.keys(choices).length) return [];
  const clips = tracks.flatMap(track => track.type === "video" ? track.clips : []);
  return videoJoins(clips).flatMap(join => {
    const type = choices[join.id];
    return type === "black" || type === "white" ? [{
      at: join.at,
      half: Math.min(.34, join.left.duration / 2, join.right.duration / 2),
      color: type === "black" ? "#000" : "#fff",
    }] : [];
  });
}

export function transitionFrame(windows: ReturnType<typeof transitionWindows>, time: number) {
  for (const { at, half, color } of windows) {
    const t = 1 - Math.abs(time - at) / half;
    if (t > 0) return { color, opacity: t * t * (3 - 2 * t) };
  }
  return undefined;
}
