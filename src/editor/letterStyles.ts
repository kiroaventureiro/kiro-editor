/** Shared by the style samples, HTML playback, and the exported canvas. */
export interface LetterStyle {
  label: string;
  family: string;
  weight: number;
  color: string;
  outline: string;
  outlineWidth: number;
  background?: string;
}

export const LETTER_STYLES = {
  limpa: { label: "Limpa", family: "system-ui, sans-serif", weight: 700, color: "#ffffff", outline: "#101018", outlineWidth: .12 },
  destaque: { label: "Destaque", family: "Arial, sans-serif", weight: 900, color: "#ffe45c", outline: "#11111b", outlineWidth: .1, background: "rgba(16, 16, 27, 0.88)" },
  editorial: { label: "Editorial", family: "Georgia, 'Times New Roman', serif", weight: 700, color: "#fff3e0", outline: "#181016", outlineWidth: .12 },
  digital: { label: "Digital", family: "ui-monospace, Menlo, 'Courier New', monospace", weight: 700, color: "#7fffd4", outline: "#081915", outlineWidth: .13 },
} as const satisfies Record<string, LetterStyle>;

export type LetterStyleId = keyof typeof LETTER_STYLES;
export const LETTER_STYLE_IDS = Object.keys(LETTER_STYLES) as LetterStyleId[];
export const DEFAULT_LETTER_STYLE: LetterStyleId = "limpa";

export function letterStyle(value: unknown): LetterStyle | undefined {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(LETTER_STYLES, value)
    ? LETTER_STYLES[value as LetterStyleId] : undefined;
}
