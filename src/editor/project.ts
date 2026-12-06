import type { KiroProject, ProjectSettings } from "./types";
import { createStoryProject } from "./story";

export const projectPresets: Record<
  ProjectSettings["aspectRatio"],
  Pick<ProjectSettings, "width" | "height">
> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "2:3": { width: 1080, height: 1620 },
  "4:3": { width: 1440, height: 1080 },
  "21:9": { width: 2560, height: 1080 },
};

export function createEmptyProject(): KiroProject {
  const now = new Date().toISOString();
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: "Meu primeiro projeto KIRO",
    createdAt: now,
    updatedAt: now,
    // Fase 0: projeto novo nasce vertical 9:16 — o formato dos Reels.
    settings: { width: 1080, height: 1920, fps: 30, aspectRatio: "9:16" },
    assets: [],
    tracks: [
      { id: "video-1", name: "Vídeo principal", type: "video", clips: [] },
      { id: "audio-1", name: "Áudio", type: "audio", clips: [] },
      { id: "text-1", name: "Textos", type: "text", clips: [] },
    ],
    story: createStoryProject(),
  };
}

export const demoProject = createEmptyProject();
