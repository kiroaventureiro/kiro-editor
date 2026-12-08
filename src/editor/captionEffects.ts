export const CAPTION_EFFECTS = [
  { id: "none", label: "Sem efeito", description: "A legenda fica parada." },
  { id: "fade", label: "Suave", description: "Aparece e some aos poucos." },
  { id: "rise", label: "Subida", description: "Entra de baixo, sem pressa." },
  { id: "pop", label: "Pulso", description: "Dá um breve destaque ao entrar." },
] as const;

export type CaptionEffectId = (typeof CAPTION_EFFECTS)[number]["id"];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => v * v * (3 - 2 * v);

/** Pure, based on the cue clock (not wall time), so seeking and export agree. */
export function captionFrame(effect: CaptionEffectId | undefined, elapsed: number, duration: number) {
  const still = { alpha: 1, scale: 1, offsetEm: 0 };
  if (!Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0) return still;
  if (effect === "fade") {
    const edge = Math.min(.25, duration / 3);
    return { ...still, alpha: smooth(clamp01(Math.min(elapsed, duration - elapsed) / edge)) };
  }
  if (effect === "rise") {
    const t = 1 - (1 - clamp01(elapsed / Math.min(.3, duration / 2))) ** 3;
    return { ...still, alpha: .35 + .65 * t, offsetEm: .6 * (1 - t) };
  }
  if (effect === "pop") {
    const t = clamp01(elapsed / Math.min(.32, duration / 2));
    const scale = t < .4 ? .88 + .23 * smooth(t / .4) : 1.11 - .11 * smooth((t - .4) / .6);
    return { ...still, scale };
  }
  return still;
}
