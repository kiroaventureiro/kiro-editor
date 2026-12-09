/**
 * A small, local green-screen key. It intentionally does not segment
 * arbitrary backgrounds, and keeps chroma processing off ordinary layers.
 */
export function removeGreenPixels(pixels: Uint8ClampedArray) {
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
    if (a === 0 || g < 58) continue;
    const edge = g - Math.max(r, b);
    // Strong chroma goes transparent; feather the compression/AA fringe.
    const key = Math.min(1, Math.max(0, (edge - Math.max(14, g * .1)) / 32));
    if (!key) continue;
    pixels[i + 3] = Math.round(a * (1 - key));
    pixels[i + 1] = Math.round(g - key * edge);
  }
}

type Source = HTMLVideoElement | HTMLImageElement;

export class GreenScreenFrame {
  readonly canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
  private previousFrame: number | undefined;

  render(source: Source, sw: number, sh: number, limit: number): HTMLCanvasElement | undefined {
    const isVideo = source instanceof HTMLVideoElement;
    if (isVideo && (source.readyState < 2 || source.seeking)) {
      return this.previousFrame === undefined ? undefined : this.canvas;
    }
    const factor = Math.min(1, limit / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * factor)), h = Math.max(1, Math.round(sh * factor));
    const frame = isVideo ? source.currentTime : 0;
    if (this.canvas.width === w && this.canvas.height === h && this.previousFrame === frame) return this.canvas;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.ctx.clearRect(0, 0, w, h);
    this.ctx.drawImage(source, 0, 0, w, h);
    const image = this.ctx.getImageData(0, 0, w, h);
    removeGreenPixels(image.data);
    this.ctx.putImageData(image, 0, 0);
    this.previousFrame = frame;
    return this.canvas;
  }
}
