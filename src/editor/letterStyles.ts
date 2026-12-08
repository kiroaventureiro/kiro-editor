/** Shared by the style samples, HTML playback, and the exported canvas. */
export interface LetterStyle {
  label: string;
  family: string;
  weight: number;
  color: string;
  outline: string;
  outlineWidth: number;
  background?: string;
  palette?: readonly [string, string, string];
}

export const LETTER_STYLES = {
  limpa: { label: "Limpa", family: "system-ui, sans-serif", weight: 700, color: "#ffffff", outline: "#101018", outlineWidth: .12 },
  destaque: { label: "Destaque", family: "Arial, sans-serif", weight: 900, color: "#ffe45c", outline: "#11111b", outlineWidth: .1, background: "rgba(16, 16, 27, 0.88)" },
  editorial: { label: "Editorial", family: "Georgia, 'Times New Roman', serif", weight: 700, color: "#fff3e0", outline: "#181016", outlineWidth: .12 },
  digital: { label: "Digital", family: "ui-monospace, Menlo, 'Courier New', monospace", weight: 700, color: "#7fffd4", outline: "#081915", outlineWidth: .13 },
  neon: { label: "Neon", family: "Arial, sans-serif", weight: 900, color: "#ff86df", outline: "#161022", outlineWidth: .13, palette: ["#ff86df", "#59eeff", "#c4a1ff"] },
  solar: { label: "Solar", family: "system-ui, sans-serif", weight: 800, color: "#ffde55", outline: "#22140d", outlineWidth: .13, palette: ["#ffde55", "#ffa66e", "#fff2c7"] },
} as const satisfies Record<string, LetterStyle>;

export type LetterStyleId = keyof typeof LETTER_STYLES;
// Keep the animated palettes out of the separate manual text picker.
export const LETTER_STYLE_IDS = ["limpa", "destaque", "editorial", "digital"] as const satisfies readonly LetterStyleId[];
export const COLOR_MODEL_IDS = ["neon", "solar"] as const satisfies readonly LetterStyleId[];
export const DEFAULT_LETTER_STYLE: LetterStyleId = "limpa";

export function letterStyle(value: unknown): LetterStyle | undefined {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(LETTER_STYLES, value)
    ? LETTER_STYLES[value as LetterStyleId] : undefined;
}

/** Stable at a given frame in native preview, canvas preview, and export. */
export function letterColor(style: LetterStyle | undefined, elapsed: number, duration: number): string | undefined {
  if (!style?.palette || duration < .9 || !Number.isFinite(duration) || !Number.isFinite(elapsed)) return style?.color;
  const index = Math.min(2, Math.max(0, Math.floor(elapsed / duration * 3)));
  return style.palette[index];
}
