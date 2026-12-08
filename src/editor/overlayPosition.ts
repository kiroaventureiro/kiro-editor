export const OVERLAY_POSITIONS = [
  { id: "top", label: "Em cima", y: -30 },
  { id: "middle", label: "No meio", y: 0 },
  { id: "bottom", label: "Embaixo", y: 31 },
] as const;

export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number]["id"];

export function overlayY(position: OverlayPosition | undefined, manual: boolean): number {
  return OVERLAY_POSITIONS.find(p => p.id === position)?.y ?? (manual ? -30 : 31);
}
