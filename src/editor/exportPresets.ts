/**
 * Presets de exportação — 1 clique por destino.
 *
 * O padrão do mercado (CapCut, Descript, Kapwing) é um botão por plataforma,
 * não um seletor genérico de resolução. O preset define resolução e bitrate;
 * o formato (MP4 ou WebM) continua dependendo do navegador — ver
 * `recordingFormat()` em engine.ts — e o diálogo de exportação deve mostrar
 * o formato real detectado, nunca prometer MP4.
 *
 * Bitrates: faixa consensual dos guias para 1080p vertical é 8–12 Mbps;
 * 720p fica em 5 Mbps; 1080p horizontal em 10 Mbps.
 *
 * Fase 0: presets para TODAS as proporções do projeto (decisão do Renato:
 * editor completo e profissional, qualquer formato — o formato é um preset
 * do projeto, não uma limitação).
 */
import type { ProjectSettings } from "./types";

export interface ExportPreset {
  id: string;
  /** Texto do botão no diálogo de exportação. */
  label: string;
  /** Explicação curta exibida junto ao preset. */
  description: string;
  /** Proporção a que o preset se destina. */
  aspectRatio: ProjectSettings["aspectRatio"];
  /** Altura de saída em px (720 ou 1080). */
  resolution: 720 | 1080;
  /** Dimensões de saída (largura × altura). */
  width: number;
  height: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  {
    id: "reels-1080",
    label: "Reels / Shorts / TikTok · 1080×1920",
    description: "Melhor qualidade para publicar no Instagram, TikTok e YouTube Shorts.",
    aspectRatio: "9:16",
    resolution: 1080,
    width: 1080,
    height: 1920,
    videoBitsPerSecond: 10_000_000,
    audioBitsPerSecond: 192_000,
  },
  {
    id: "reels-720",
    label: "Reels · 720×1280 (arquivo leve)",
    description: "Exporta mais rápido e pesa menos; bom para rascunhos e testes.",
    aspectRatio: "9:16",
    resolution: 720,
    width: 720,
    height: 1280,
    videoBitsPerSecond: 5_000_000,
    audioBitsPerSecond: 160_000,
  },
  {
    id: "youtube-1080",
    label: "YouTube · 1920×1080",
    description: "Vídeo horizontal em alta definição.",
    aspectRatio: "16:9",
    resolution: 1080,
    width: 1920,
    height: 1080,
    videoBitsPerSecond: 10_000_000,
    audioBitsPerSecond: 192_000,
  },
  {
    id: "youtube-720",
    label: "YouTube · 1280×720 (arquivo leve)",
    description: "Horizontal leve, bom para rascunhos e testes.",
    aspectRatio: "16:9",
    resolution: 720,
    width: 1280,
    height: 720,
    videoBitsPerSecond: 5_000_000,
    audioBitsPerSecond: 160_000,
  },
  {
    id: "quadrado-1080",
    label: "Feed quadrado · 1080×1080",
    description: "Post quadrado para feed do Instagram e Facebook.",
    aspectRatio: "1:1",
    resolution: 1080,
    width: 1080,
    height: 1080,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000,
  },
  {
    id: "feed-1080",
    label: "Feed vertical · 1080×1350",
    description: "Formato 4:5, o que mais ocupa a tela no feed.",
    aspectRatio: "4:5",
    resolution: 1080,
    width: 1080,
    height: 1350,
    videoBitsPerSecond: 9_000_000,
    audioBitsPerSecond: 192_000,
  },
  {
    id: "retrato-1080",
    label: "Retrato · 1080×1620",
    description: "Formato 2:3 para Pinterest e feed vertical.",
    aspectRatio: "2:3",
    resolution: 1080,
    width: 1080,
    height: 1620,
    videoBitsPerSecond: 9_000_000,
    audioBitsPerSecond: 192_000,
  },
  {
    id: "classico-1080",
    label: "Clássico · 1440×1080",
    description: "Formato 4:3 para arquivos e telas antigas.",
    aspectRatio: "4:3",
    resolution: 1080,
    width: 1440,
    height: 1080,
    videoBitsPerSecond: 9_000_000,
    audioBitsPerSecond: 192_000,
  },
  {
    id: "ultrawide-1080",
    label: "Ultrawide · 2560×1080",
    description: "Formato 21:9 cinematográfico.",
    aspectRatio: "21:9",
    resolution: 1080,
    width: 2560,
    height: 1080,
    videoBitsPerSecond: 12_000_000,
    audioBitsPerSecond: 192_000,
  },
];

/** Preset padrão conforme o formato do projeto. */
export function defaultPresetFor(settings: ProjectSettings): ExportPreset {
  const match = EXPORT_PRESETS.find(
    (p) => p.aspectRatio === settings.aspectRatio && p.resolution === 1080,
  );
  return match ?? EXPORT_PRESETS[0];
}

export function presetsFor(
  aspectRatio: ProjectSettings["aspectRatio"],
): ExportPreset[] {
  return EXPORT_PRESETS.filter((p) => p.aspectRatio === aspectRatio);
}

export function presetById(id: string): ExportPreset {
  return EXPORT_PRESETS.find((p) => p.id === id) ?? EXPORT_PRESETS[0];
}
