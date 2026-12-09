export type TrackType = "video" | "audio" | "text" | "overlay";

export interface MediaAsset {
  id: string;
  name: string;
  type: "video" | "audio" | "image";
  path: string;
  duration?: number;
  thumbnail?: string;
  size?: number;
  peaks?: number[];
  /** Oculto na biblioteca principal; bytes preservados para desfazer e restaurar cortes. */
  archived?: boolean;
  /** Aviso de importação (ex.: HEVC pode não reproduzir bem) — não bloqueia. */
  warning?: string;
}

export interface Clip {
  id: string;
  assetId?: string;
  name: string;
  type: TrackType;
  start: number;
  duration: number;
  sourceIn?: number;
  sourceOut?: number;
  volume?: number;
  /** Silencia só este clipe, preservando seu ganho ao reativar o som. */
  audioMuted?: boolean;
  chromaKey?: "green";
  speed?: number;
  text?: string;
  x?: number;
  y?: number;
  /** Enquadramento dentro do quadro do projeto: "conter" (padrão, sem cortar) ou "preencher" (cobre o quadro, cortando as bordas). Fase 1. */
  fit?: "conter" | "preencher";
  scale?: number;
  rotation?: number;
  opacity?: number;
  endScale?: number;
  endX?: number;
  endY?: number;
  fadeIn?: number;
  fadeOut?: number;
  fontSize?: number;
  videoLook?: import("./videoLooks").VideoLook;
  captionEffect?: import("./captionEffects").CaptionEffectId;
  letterStyle?: import("./letterStyles").LetterStyleId;
  color?: string;
  notes?: string;
}

export interface Track {
  id: string;
  name: string;
  type: TrackType;
  muted?: boolean;
  locked?: boolean;
  clips: Clip[];
}

export interface ProjectSettings {
  videoTransitions?: Record<string, import("./videoTransitions").VideoTransitionId>;
  videoLook?: import("./videoLooks").VideoLook;
  width: number;
  height: number;
  fps: number;
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5" | "2:3" | "4:3" | "21:9";
}

export interface KiroProject {
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  settings: ProjectSettings;
  assets: MediaAsset[];
  tracks: Track[];
  /**
   * A história (Fase 0): Projeto → Episódio → Cena → Beat → Clipe.
   * Quando presente, a timeline (`tracks`) é uma visão gerada a partir
   * dela. Projetos do 0.5 não têm o campo e são migrados ao abrir.
   */
  story?: import("./story").Story;
}
