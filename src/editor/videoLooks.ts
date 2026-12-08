export interface VideoLook {
  saturation: number;
  brightness: number;
  contrast: number;
  sharpness: number;
}

export const DEFAULT_VIDEO_LOOK: VideoLook = { saturation: 100, brightness: 100, contrast: 100, sharpness: 0 };
export const LOOK_CONTROLS = [
  { id: "saturation", label: "Cor", min: 0, max: 200 },
  { id: "brightness", label: "Brilho", min: 50, max: 150 },
  { id: "contrast", label: "Contraste", min: 50, max: 150 },
  { id: "sharpness", label: "Nitidez", min: 0, max: 100 },
] as const;

export function normalizeVideoLook(value?: Partial<VideoLook>): VideoLook {
  const result = { ...DEFAULT_VIDEO_LOOK };
  for (const { id, min, max } of LOOK_CONTROLS) {
    const n = value?.[id];
    if (typeof n === "number" && Number.isFinite(n)) result[id] = Math.max(min, Math.min(max, n));
  }
  return result;
}

export function isOriginalLook(look: VideoLook): boolean {
  return LOOK_CONTROLS.every(({ id }) => look[id] === DEFAULT_VIDEO_LOOK[id]);
}

export function lookFilter(look: VideoLook, sharpId: string): string | undefined {
  return isOriginalLook(look) ? undefined :
    `saturate(${look.saturation}%) brightness(${look.brightness}%) contrast(${look.contrast}%)${look.sharpness ? ` url(#${sharpId})` : ""}`;
}

const sharpAmount = (sharpness: number) => sharpness * .008;

export function lookKernel(sharpness: number): string {
  const n = sharpAmount(sharpness);
  return [0, -n, 0, -n, 1 + 4 * n, -n, 0, -n, 0].join(" ");
}

const vertex = `
attribute vec2 position;
varying vec2 uv;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
  uv = vec2(position.x * .5 + .5, .5 - position.y * .5);
}
`;
const fragment = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D frame;
uniform vec2 texel;
uniform vec4 look;
varying vec2 uv;

vec3 color(vec2 at) {
  vec3 rgb = texture2D(frame, at).rgb;
  float luma = dot(rgb, vec3(.213, .715, .072));
  rgb = clamp(mix(vec3(luma), rgb, look.x), 0.0, 1.0);
  rgb = clamp(rgb * look.y, 0.0, 1.0);
  return clamp((rgb - .5) * look.z + .5, 0.0, 1.0);
}
void main() {
  vec3 center = color(uv);
  if (look.w > 0.0) {
    vec3 neighbors = color(uv - vec2(texel.x, 0.0)) + color(uv + vec2(texel.x, 0.0))
                   + color(uv - vec2(0.0, texel.y)) + color(uv + vec2(0.0, texel.y));
    center += look.w * (center * 4.0 - neighbors);
  }
  gl_FragColor = vec4(clamp(center, 0.0, 1.0), 1.0);
}
`;

function setupGraphics() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, preserveDrawingBuffer: true });
  if (!gl) return undefined;
  const program = gl.createProgram(), texture = gl.createTexture(), buffer = gl.createBuffer();
  if (!program || !texture || !buffer) return undefined;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return undefined;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  return { canvas, gl, program, texture, buffer,
    look: gl.getUniformLocation(program, "look"), texel: gl.getUniformLocation(program, "texel"),
    maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
}

const clamped = (n: number) => Math.min(255, Math.max(0, n));

/** Exact fallback for devices without WebGL, keeping work bounded on older phones. */
function softwareLook(pixels: ImageData, look: VideoLook, output: Uint8ClampedArray) {
  const { data, width, height } = pixels;
  const b = look.brightness / 100, s = look.saturation / 100, c = look.contrast / 100;
  for (let i = 0; i < data.length; i += 4) {
    const luma = .213 * data[i] + .715 * data[i + 1] + .072 * data[i + 2];
    for (let channel = 0; channel < 3; channel++) {
      const at = i + channel;
      output[at] = (clamped(clamped(luma + (data[at] - luma) * s) * b) - 127.5) * c + 127.5;
    }
  }
  const n = sharpAmount(look.sharpness);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const dxL = x === 0 ? 0 : -4, dxR = x === width - 1 ? 0 : 4;
      const dyU = y === 0 ? 0 : -width * 4, dyD = y === height - 1 ? 0 : width * 4;
      for (let ch = 0; ch < 3; ch++) {
        const at = i + ch, center = output[at];
        data[at] = n ? center + n * (center * 4 - output[at + dxL] - output[at + dxR] - output[at + dyU] - output[at + dyD]) : center;
      }
    }
  }
}

/** Called only in the video branch, so overlays and image assets never get filtered. */
export class VideoLookRenderer {
  private graphics = setupGraphics();
  private software?: CanvasRenderingContext2D;
  private output?: Uint8ClampedArray;

  filter(video: HTMLVideoElement, look: VideoLook, displayW: number, displayH: number): CanvasImageSource {
    const { videoWidth: sw, videoHeight: sh } = video;
    const g = this.graphics;
    if (g && !g.gl.isContextLost() && sw <= g.maxTexture && sh <= g.maxTexture) {
      const { canvas, gl } = g;
      const scale = Math.min(1, Math.max(displayW / sw, displayH / sh), g.maxTexture / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        if (gl.getError() === gl.NO_ERROR) {
          gl.uniform2f(g.texel, 1 / w, 1 / h);
          gl.uniform4f(g.look, look.saturation / 100, look.brightness / 100, look.contrast / 100, sharpAmount(look.sharpness));
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          return canvas;
        }
      } catch {
        // Browser/GPU restrictions on uploading a video frame: use 2D below.
      }
    }
    const ctx = this.software ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true }) ?? undefined;
    if (!ctx) throw new Error("Não foi possível preparar os ajustes visuais do vídeo.");
    const scale = Math.min(1, 640 / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
    if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
      ctx.canvas.width = w;
      ctx.canvas.height = h;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h);
    if (this.output?.length !== pixels.data.length) this.output = new Uint8ClampedArray(pixels.data.length);
    softwareLook(pixels, look, this.output);
    ctx.putImageData(pixels, 0, 0);
    return ctx.canvas;
  }
  dispose() {
    if (this.graphics) {
      const { gl, program, texture, buffer } = this.graphics;
      gl.deleteProgram(program);
      gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      this.graphics.canvas.width = this.graphics.canvas.height = 1;
    }
    if (this.software) this.software.canvas.width = this.software.canvas.height = 1;
  }
}
