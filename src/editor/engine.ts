import { transitionFrame, transitionWindows } from "./videoTransitions";
import { isOriginalLook, normalizeVideoLook, VideoLookRenderer } from "./videoLooks";
import { captionFrame } from "./captionEffects";
import { letterColor, letterStyle } from "./letterStyles";
import type { Clip, KiroProject } from "./types";
import { activeAt, clamp, envelope, projectDuration } from "./operations";
import { getMediaBlob } from "./storage";
import { GreenScreenFrame } from "./chromaKey";

/**
 * Falha ao carregar uma mídia na prévia/exportação — com o arquivo e o
 * motivo, para a interface oferecer um caminho (tentar de novo, ou
 * excluir e importar de novo) em vez de uma prévia preta morta.
 * - "missing": o arquivo não está mais salvo neste navegador.
 * - "unreadable": o aparelho não conseguiu ler/decodificar o arquivo.
 * - "timeout": o aparelho demorou demais para abrir o vídeo.
 */
export class MediaLoadError extends Error {
  constructor(
    public assetId: string,
    public assetName: string,
    public kind: "missing" | "unreadable" | "timeout",
  ) {
    super(
      kind === "missing"
        ? `O arquivo "${assetName}" não está mais salvo neste navegador.`
        : kind === "unreadable"
          ? `Não foi possível ler ${assetName}.`
          : `Não foi possível carregar ${assetName}.`,
    );
    this.name = "MediaLoadError";
  }
}

export function isMediaLoadError(e: unknown): e is MediaLoadError {
  return e instanceof MediaLoadError;
}

/**
 * Volume efetivo do clipe (0–1,5): o nível "Alto" do card Volume é
 * 1,4× — acima de 1, o ganho passa pelo GainNode (a prévia e a
 * exportação usam esse caminho). O `media.volume` continua limitado a
 * 1 pelo navegador; quem chama usa `clamp(effectiveVolume(c), 0, 1)`
 * para ele.
 */
export function effectiveVolume(clip: Clip): number {
  return clip.type === "overlay" || clip.audioMuted === true ? 0 : clamp(clip.volume ?? 1, 0, 1.5);
}

/** Shared preview/export geometry. Percent offsets are relative to the whole frame. */
export function placementAt(c: Clip, time: number) {
  const progress = clamp((time - c.start) / c.duration, 0, 1);
  const smooth = progress * progress * (3 - 2 * progress);
  const lerp = (a: number, b: number | undefined) => a + ((b ?? a) - a) * smooth;
  return {
    x: lerp(c.x ?? 0, c.endX),
    y: lerp(c.y ?? 0, c.endY),
    scale: lerp(c.scale ?? 1, c.endScale),
    rotation: c.rotation ?? 0,
    opacity: clamp(c.opacity ?? 1, 0, 1) * envelope(c, time),
  };
}
export function fittedMedia(c: Clip, sw: number, sh: number, w: number, h: number) {
  const fit = c.fit === "preencher" ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
  return { width: sw * fit, height: sh * fit };
}

type Resource = HTMLVideoElement | HTMLAudioElement | HTMLImageElement;
/**
 * Tempo do projeto a partir do currentTime da mídia do clipe — o relógio
 * do vídeo, não do aparelho. Puro (testável): projeta o tempo da mídia
 * (sourceIn + avanço / velocidade) no tempo do projeto.
 */
export function mediaTimeToProjectTime(
  clip: Clip,
  mediaCurrentTime: number,
): number {
  const sourceIn = clip.sourceIn ?? 0;
  const speed = clip.speed ?? 1;
  return clamp(
    clip.start + (mediaCurrentTime - sourceIn) / speed,
    clip.start,
    clip.start + clip.duration,
  );
}
/** One composition path shared by preview and recorded output. Track order is bottom to top. */
export class Composition {
  private lookRenderer?: VideoLookRenderer;
  private resources = new Map<string, Resource>();
  private gains = new Map<string, GainNode>();
  private visualOnly = new Set<string>();
  private greenFrames = new Map<string, GreenScreenFrame>();
  private pending = new Set<string>();
  private wantsPlay = new Set<string>();
  private context?: AudioContext;
  private destination?: MediaStreamAudioDestinationNode;
  private disposed = false;
  private failure?: Error;
  /** URLs de blob criadas nesta composição — revogadas no dispose. */
  private mediaUrls = new Map<string, string>();
  /** Último tempo-alvo do sync/seek — o vídeo ativo é lido a partir dele. */
  private targetTime = 0;
  /** Quantos play() foram abortados em seguida (iOS: seek + play brigando). */
  private abortStreak = 0;
  constructor(
    public project: KiroProject,
    public canvas: HTMLCanvasElement,
  ) {
    this.visualTransitions = transitionWindows(project.tracks, project.settings.videoTransitions);
  }
  private visualTransitions: ReturnType<typeof transitionWindows>;
  async prepare() {
    const assets = new Map(this.project.assets.map((a) => [a.id, a]));
    await Promise.all(
      this.project.tracks
        .flatMap((t) => t.clips)
        .map(async (c) => {
          if (!c.assetId) return;
          const asset = assets.get(c.assetId);
          // Correção 2026-12-07 (prévia que não carrega): a mídia é
          // re-resolvida do IndexedDB a cada prepare, com uma URL nova —
          // nunca se confia numa URL de blob guardada, que pode ter
          // expirado ou apontar para um arquivo que não existe mais. Sem
          // blob salvo, o erro é "missing" (com o arquivo e o motivo) em
          // vez de uma prévia preta sem explicação.
          const blob = await getMediaBlob(c.assetId);
          if (this.disposed) return;
          if (!blob || blob.size === 0)
            throw new MediaLoadError(
              c.assetId ?? "",
              asset?.name ?? c.name,
              "missing",
            );
          const url = URL.createObjectURL(blob);
          this.mediaUrls.set(c.id, url);
          const element =
            asset?.type === "image"
              ? new Image()
              : document.createElement(asset?.type ?? "video");
          this.resources.set(c.id, element);
          if (c.type === "overlay") this.visualOnly.add(c.id);
          if (element instanceof HTMLImageElement) {
            element.src = url;
            try { await element.decode(); }
            catch { throw new MediaLoadError(c.assetId, asset?.name ?? c.name, "unreadable"); }
            return;
          }
          // O preload vai ANTES do src: com o padrão (só metadados), o
          // navegador pode nunca buscar o primeiro quadro e a prévia
          // fica presa abaixo de readyState 2 até o tempo esgotar.
          element.preload = "auto";
          if (element instanceof HTMLVideoElement) {
            element.playsInline = true;
            if (c.type === "overlay") element.muted = true;
          }
          element.src = url;
          {
            // Espera o canplay (readyState >= 3): o loadeddata (>= 2) só
            // garante os metadados — o primeiro quadro decodificado é o
            // que demora no HEVC do iPhone. Se o tempo esgotar, segue com
            // o que houver (>= 2) em vez de falhar a prévia.
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => {
                cleanup();
                if (element.readyState >= 2) resolve();
                else
                  reject(
                    new MediaLoadError(
                      c.assetId ?? "",
                      asset?.name ?? c.name,
                      "timeout",
                    ),
                  );
              }, 15000);
              const cleanup = () => {
                clearTimeout(timer);
                element.oncanplay = null;
                element.onloadeddata = null;
                element.onerror = null;
              };
              element.oncanplay = () => {
                cleanup();
                resolve();
              };
              // loadeddata = primeiro quadro disponível (readyState 2):
              // já basta para mostrar o vídeo — não precisa esperar o
              // canplay (3), que no HEVC do iPhone pode demorar quando o
              // elemento ainda não está visível/tocando.
              element.onloadeddata = () => {
                if (element.readyState >= 2) {
                  cleanup();
                  resolve();
                }
              };
              element.onerror = () => {
                cleanup();
                reject(
                  new MediaLoadError(
                    c.assetId ?? "",
                    asset?.name ?? c.name,
                    "unreadable",
                  ),
                );
              };
              if (element.readyState >= 3) {
                cleanup();
                resolve();
              }
            });
          }
          if (
            !this.disposed &&
            element instanceof HTMLMediaElement &&
            c.sourceIn
          ) {
            // Pré-rolagem: aquece o decodificador no quadro inicial do
            // clipe antes de liberar o play (no HEVC, o primeiro seek é
            // o mais lento). Melhor esforço: se o seek demorar, o sync
            // corrige quando o play começar.
            try {
              await seekElement(element, c.sourceIn);
            } catch {
              /* Segue sem pré-rolagem. */
            }
          }
          if (this.disposed && element instanceof HTMLMediaElement) {
            element.removeAttribute("src");
            element.load();
          }
        }),
    );
  }
  async enableAudio(monitor: boolean) {
    if (!this.context) {
      this.context = new AudioContext();
      this.destination = this.context.createMediaStreamDestination();
      for (const [id, resource] of this.resources)
        if (resource instanceof HTMLMediaElement && !this.visualOnly.has(id)) {
          resource.volume = 1;
          const source = this.context.createMediaElementSource(resource),
            gain = this.context.createGain();
          gain.gain.value = 0;
          source.connect(gain);
          gain.connect(this.destination);
          if (monitor) gain.connect(this.context.destination);
          this.gains.set(id, gain);
        }
    }
    await this.context.resume();
    return this.destination!.stream.getAudioTracks();
  }
  /** Keep both activation requests in the direct Play tap, including WebKit. */
  async startPreview(time: number): Promise<void> {
    this.retryPlayback();
    const hasMedia = [...this.resources.values()].some((media) => media instanceof HTMLMediaElement);
    if (!hasMedia) {
      this.sync(time, true);
      return;
    }
    const audio = this.enableAudio(true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      this.sync(time, true);
      await Promise.race([
        audio,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("O áudio não respondeu.")), 2500);
        }),
      ]);
      if (this.context?.state !== "running") throw new Error("O áudio não iniciou.");
    } catch {
      void audio.catch(() => {});
      throw new Error("Não foi possível ativar o áudio da prévia. Toque em reproduzir novamente.");
    } finally {
      clearTimeout(timeout);
    }
  }
  update(project: KiroProject) {
    if (this.project.tracks !== project.tracks || this.project.settings.videoTransitions !== project.settings.videoTransitions) {
      this.visualTransitions = transitionWindows(project.tracks, project.settings.videoTransitions);
    }
    this.project = project;
  }
  /**
   * Tempo do projeto lido do vídeo ativo — o relógio da prévia passa a
   * ser o currentTime do vídeo, não o do aparelho. null quando não há
   * clipe de vídeo ativo neste instante (trecho só de áudio/imagem) —
   * aí quem chama usa o relógio de parede como fallback.
   */
  videoTime(): number | null {
    for (const track of this.project.tracks)
      for (const c of track.clips) {
        if (c.type !== "video" || !activeAt(c, this.targetTime)) continue;
        const media = this.resources.get(c.id);
        if (!(media instanceof HTMLVideoElement)) continue;
        if (!Number.isFinite(media.currentTime)) return null;
        return mediaTimeToProjectTime(c, media.currentTime);
      }
    return null;
  }
  /** Algum vídeo está buscando quadro agora (seek em andamento). */
  seeking(): boolean {
    for (const r of this.resources.values())
      if (r instanceof HTMLVideoElement && r.seeking) return true;
    return false;
  }
  /**
   * O clipe de vídeo ativo neste instante, com o elemento <video> dele —
   * para a prévia NATIVA: o vídeo toca no próprio elemento (caminho de
   * hardware do iPhone, playsInline), em vez de ser desenhado quadro a
   * quadro no canvas com drawImage. O canvas anterior era o que deixava
   * a prévia parecendo foto no iPhone: cada drawImage de um quadro HEVC
   * 1080×1920, somado ao blur do vidro por cima, não acompanhava o
   * relógio. null quando não há clipe de vídeo ativo (trecho só de
   * áudio/imagem/texto) — aí a prévia volta para o canvas.
   */
  activeVideoClip(): {
    element: HTMLVideoElement;
    fit?: Clip["fit"];
    look?: Clip["videoLook"];
  } | null {
    for (const track of this.project.tracks)
      for (const c of track.clips) {
        if (c.type !== "video" || !activeAt(c, this.targetTime)) continue;
        const media = this.resources.get(c.id);
        if (!(media instanceof HTMLVideoElement)) continue;
        return { element: media, fit: c.fit, look: c.videoLook };
      }
    return null;
  }
  keyedOverlay(clip: Clip, source: HTMLVideoElement | HTMLImageElement, sw: number, sh: number, limit: number) {
    if (clip.chromaKey !== "green") {
      this.greenFrames.delete(clip.id);
      return source;
    }
    let frame = this.greenFrames.get(clip.id);
    if (!frame) {
      frame = new GreenScreenFrame();
      this.greenFrames.set(clip.id, frame);
    }
    return frame.render(source, sw, sh, limit);
  }
  activeNativeOverlays(): { clip: Clip; element: HTMLVideoElement | HTMLImageElement }[] {
    const active: { clip: Clip; element: HTMLVideoElement | HTMLImageElement }[] = [];
    for (const track of this.project.tracks) {
      if (track.type !== "overlay" || track.muted) continue;
      for (const clip of track.clips) {
        if (clip.type !== "overlay" || !activeAt(clip, this.targetTime)) continue;
        const element = this.resources.get(clip.id);
        if (element instanceof HTMLVideoElement || element instanceof HTMLImageElement) active.push({ clip, element });
      }
    }
    return active;
  }
  retryPlayback() {
    this.failure = undefined;
    this.abortStreak = 0;
  }
  sync(time: number, playing: boolean) {
    if (this.failure) throw this.failure;
    this.targetTime = time;
    for (const track of this.project.tracks)
      for (const c of track.clips) {
        const media = this.resources.get(c.id);
        if (!(media instanceof HTMLMediaElement)) continue;
        const active = activeAt(c, time) && (c.type !== "overlay" || !track.muted);
        const volume = effectiveVolume(c);
        const audible = active && !track.muted && volume > 0;
        const gain = this.gains.get(c.id);
        if (gain) {
          media.muted = false;
          gain.gain.value = audible
            ? volume * envelope(c, time)
            : 0;
        } else {
          media.muted = !audible;
          media.volume = audible
            ? clamp(volume, 0, 1) * envelope(c, time)
            : 0;
        }
        if (active && playing) this.wantsPlay.add(c.id);
        else {
          this.wantsPlay.delete(c.id);
          media.pause();
        }
        if (!active) continue;
        const target = clamp(
          (c.sourceIn ?? 0) + (time - c.start) * (c.speed ?? 1),
          0,
          Math.max(0, media.duration - 0.001),
        );
        media.playbackRate = c.speed ?? 1;
        // Conserto do play congelado (HEVC/iPhone): nunca buscar enquanto
        // já há uma busca em andamento — cada seek reinicia a
        // decodificação por hardware e o vídeo nunca entrega quadro novo.
        // E, tocando, só reposiciona quando a deriva passa de 0,5 s: o
        // vídeo toca sozinho e o relógio da prévia lê o currentTime dele.
        // Parado (scrub), a busca é imediata — retargetar o seek é o
        // comportamento certo ao arrastar o tempo.
        const threshold = playing ? (c.type === "overlay" ? 0.13 : 0.5) : 0.001;
        if (
          !(playing && media.seeking) &&
          Math.abs(media.currentTime - target) > threshold
        )
          media.currentTime = target;
        if (playing && media.paused && !this.pending.has(c.id)) {
          this.pending.add(c.id);
          void media
            .play()
            .then(() => {
              this.abortStreak = 0;
            })
            .catch((e: Error) => {
              if (this.disposed || !this.wantsPlay.has(c.id)) return;
              // AbortError é o play interrompido por um seek — acontece
              // no iOS quando busca e play brigam. Só vira erro visível
              // depois de 3 aborts seguidos, com orientação para tentar
              // de novo; antes disso, o play seguinte tenta de novo.
              if (e.name === "AbortError") {
                this.abortStreak += 1;
                if (this.abortStreak >= 3 && !this.disposed)
                  this.failure = new Error(
                    "O vídeo não conseguiu iniciar — toque em play novamente.",
                  );
              } else if (!this.disposed)
                this.failure = new Error(
                  `Reprodução interrompida: ${e.message}`,
                );
            })
            .finally(() => this.pending.delete(c.id));
        }
      }
  }
  async seek(time: number) {
    this.sync(time, false);
    await Promise.all(
      [...this.resources.values()].map((resource) => {
        if (!(resource instanceof HTMLMediaElement) || !resource.seeking)
          return;
        return new Promise<void>((resolve, reject) => {
          const done = () => {
            clearTimeout(timer);
            resource.removeEventListener("seeked", done);
            resolve();
          };
          const timer = setTimeout(() => {
            resource.removeEventListener("seeked", done);
            reject(new Error("A mídia não respondeu ao posicionamento."));
          }, 5000);
          resource.addEventListener("seeked", done, { once: true });
        });
      }),
    );
    this.draw(time);
  }
  draw(time: number, opts?: { skipUnready?: boolean }) {
    const ctx = this.canvas.getContext("2d")!,
      w = this.canvas.width,
      h = this.canvas.height;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    const transition = transitionFrame(this.visualTransitions, time);
    let matteDrawn = false;
    const drawMatte = () => {
      if (!transition || matteDrawn) return;
      matteDrawn = true;
      ctx.save();
      ctx.globalAlpha = transition.opacity;
      ctx.fillStyle = transition.color;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    };
    // Media layers are in front of the main video, with transitions and
    // captions above them. Keep insertion order within each track.
    const tracks = this.project.tracks;
    for (const track of [
      ...tracks.filter(t => t.type !== "overlay" && t.type !== "text"),
      ...tracks.filter(t => t.type === "overlay"),
      ...tracks.filter(t => t.type === "text"),
    ]) {
      if (track.type === "text") drawMatte();
      if (track.muted && (track.type === "text" || track.type === "overlay")) continue;
      for (const c of track.clips) {
        if (!activeAt(c, time) || c.type === "audio") continue;
        const pos = placementAt(c, time);
        ctx.save();
        ctx.globalAlpha = pos.opacity;
        ctx.translate(w / 2 + pos.x * w / 100, h / 2 + pos.y * h / 100);
        ctx.rotate(pos.rotation * Math.PI / 180);
        ctx.scale(pos.scale, pos.scale);
        if (c.type === "text") {
          const size = ((c.fontSize ?? 6) * Math.min(w, h)) / 100;
          if (c.captionEffect && c.captionEffect !== "none") {
            const frame = captionFrame(c.captionEffect, time - c.start, c.duration);
            ctx.globalAlpha *= frame.alpha;
            ctx.translate(0, frame.offsetEm * size);
            ctx.scale(frame.scale, frame.scale);
          }
          const style = letterStyle(c.letterStyle);
          ctx.font = `${style?.weight ?? 600} ${size}px ${style?.family ?? "system-ui, sans-serif"}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = letterColor(style, time - c.start, c.duration) ?? c.color ?? "#ffffff";
          ctx.strokeStyle = style?.outline ?? "#000";
          ctx.lineWidth = size * (style?.outlineWidth ?? .12);
          ctx.lineJoin = "round";
          const lines = (c.text ?? c.name).split("\n");
          lines.forEach((line, i) => {
            const y = (i - (lines.length - 1) / 2) * size * 1.25;
            const background = style?.background;
            if (background) {
              const box = Math.min(ctx.measureText(line).width + size * .65, w * .94);
              const ink = ctx.fillStyle;
              ctx.fillStyle = background;
              ctx.fillRect(-box / 2, y - size * .56, box, size * 1.15);
              ctx.fillStyle = ink;
            }
            ctx.strokeText(line, 0, y, w * 0.9);
            ctx.fillText(line, 0, y, w * 0.9);
          });
        } else {
          const source = this.resources.get(c.id);
          // Na prévia (skipUnready), não repinta o último quadro quando
          // o vídeo está buscando ou sem quadro — repintar o quadro velho
          // a cada rAF é o que deixava a prévia parecendo foto. Na
          // exportação (sem a opção), o comportamento não muda.
          const unready =
            opts?.skipUnready &&
            source instanceof HTMLVideoElement &&
            (source.seeking || source.readyState < 2);
          if (
            !unready &&
            (source instanceof HTMLImageElement ||
              source instanceof HTMLVideoElement)
          ) {
            const sw =
              source instanceof HTMLVideoElement
                ? source.videoWidth
                : source.naturalWidth;
            const sh =
              source instanceof HTMLVideoElement
                ? source.videoHeight
                : source.naturalHeight;
            if (sw && sh) {
              // Fase 1: "preencher" cobre o quadro (corta as bordas); o
              // padrão "conter" mostra a mídia inteira, com barras.
              const { width, height } = fittedMedia(c, sw, sh, w, h);
              const look = normalizeVideoLook(c.videoLook ?? this.project.settings.videoLook);
              const picture = source instanceof HTMLVideoElement && c.type === "video" && source.readyState >= 2 && !isOriginalLook(look)
                ? (this.lookRenderer ??= new VideoLookRenderer()).filter(source, look, width, height)
                : c.type === "overlay" ? this.keyedOverlay(c, source, sw, sh, opts?.skipUnready ? 600 : 960) : source;
              if (picture) ctx.drawImage(picture, -width / 2, -height / 2, width, height);
            }
          }
        }
        ctx.restore();
      }
    }
    drawMatte();
  }
  pause() {
    this.wantsPlay.clear();
    for (const r of this.resources.values())
      if (r instanceof HTMLMediaElement) r.pause();
  }
  dispose() {
    this.disposed = true;
    this.pause();
    for (const r of this.resources.values())
      if (r instanceof HTMLMediaElement) {
        r.removeAttribute("src");
        r.load();
      }
    this.lookRenderer?.dispose();
    this.resources.clear();
    this.gains.clear();
    this.visualOnly.clear();
    this.greenFrames.clear();
    for (const url of this.mediaUrls.values()) URL.revokeObjectURL(url);
    this.mediaUrls.clear();
    void this.context?.close();
  }
}

/** Busca num elemento de mídia e aguarda o quadro — melhor esforço: se o seek demorar (HEVC no iPhone), resolve mesmo assim e quem chamou decide. */
async function seekElement(element: HTMLMediaElement, time: number) {
  if (Math.abs(element.currentTime - time) < 0.01) return;
  element.currentTime = time;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      element.removeEventListener("seeked", done);
      resolve();
    }, 5000);
    const done = () => {
      clearTimeout(timer);
      element.removeEventListener("seeked", done);
      resolve();
    };
    element.addEventListener("seeked", done, { once: true });
  });
}

export function recordingFormat():
  { mime: string; extension: string } | undefined {
  if (
    typeof MediaRecorder === "undefined" ||
    !HTMLCanvasElement.prototype.captureStream
  )
    return;
  for (const mime of [
    "video/mp4;codecs=avc1.424028,mp4a.40.2",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/mp4",
    "video/webm",
  ]) {
    if (MediaRecorder.isTypeSupported(mime))
      return { mime, extension: mime.includes("mp4") ? "mp4" : "webm" };
  }
}
export async function renderVideo(
  project: KiroProject,
  resolution: number,
  signal: AbortSignal,
  onProgress: (p: number) => void,
  /** Bitrate do preset de exportação (Fase 1: o preset é real, não só um rótulo). */
  bitrate?: { videoBitsPerSecond?: number; audioBitsPerSecond?: number },
) {
  const format = recordingFormat();
  if (!format)
    throw new Error(
      "Este navegador não suporta exportação local. Tente uma versão atual do Chrome ou Edge no computador.",
    );
  const duration = projectDuration(project);
  if (!duration) throw new Error("Adicione uma cena à timeline.");
  const canvas = document.createElement("canvas");
  const factor =
    resolution / Math.min(project.settings.width, project.settings.height);
  canvas.width = Math.round((project.settings.width * factor) / 2) * 2;
  canvas.height = Math.round((project.settings.height * factor) / 2) * 2;
  const engine = new Composition(project, canvas);
  let stream: MediaStream | undefined, recorder: MediaRecorder | undefined;
  let frame = 0;
  const abortError = () =>
    new DOMException("Exportação cancelada.", "AbortError");
  try {
    await engine.prepare();
    if (signal.aborted) throw abortError();
    const audio = await engine.enableAudio(false);
    await engine.seek(0);
    if (signal.aborted) throw abortError();
    stream = canvas.captureStream(project.settings.fps);
    audio.forEach((track) => stream!.addTrack(track));
    recorder = new MediaRecorder(stream, {
      mimeType: format.mime,
      videoBitsPerSecond:
        bitrate?.videoBitsPerSecond ??
        (resolution === 1080 ? 8_000_000 : 4_000_000),
      audioBitsPerSecond: bitrate?.audioBitsPerSecond ?? 192000,
    });
    const chunks: Blob[] = [];
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        cancelAnimationFrame(frame);
        signal.removeEventListener("abort", abort);
        document.removeEventListener("visibilitychange", visibility);
      };
      const fail = (error: Error) => {
        cleanup();
        recorder!.onstop = null;
        if (recorder!.state !== "inactive") recorder!.stop();
        reject(error);
      };
      const abort = () => fail(abortError());
      const visibility = () => {
        if (document.hidden)
          fail(
            new Error(
              "Exportação interrompida: mantenha esta aba visível para preservar o ritmo do vídeo.",
            ),
          );
      };
      signal.addEventListener("abort", abort, { once: true });
      document.addEventListener("visibilitychange", visibility);
      recorder!.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder!.onerror = () =>
        fail(new Error("O navegador não conseguiu codificar o vídeo."));
      recorder!.onstop = () => {
        cleanup();
        resolve();
      };
      let start = 0;
      const tick = (now: number) => {
        if (!start) start = now;
        const time = Math.min(duration, (now - start) / 1000);
        try {
          engine.sync(time, true);
          engine.draw(
            Math.min(time, Math.max(0, duration - 1 / project.settings.fps)),
          );
        } catch (e) {
          fail(e instanceof Error ? e : new Error("Falha na renderização."));
          return;
        }
        onProgress(Math.min(99, (time / duration) * 100));
        if (time >= duration) {
          engine.pause();
          recorder!.stop();
          return;
        }
        frame = requestAnimationFrame(tick);
      };
      recorder!.start(250);
      frame = requestAnimationFrame(tick);
    });
    if (signal.aborted) throw abortError();
    const empty = () => new Error("O navegador não gerou um vídeo. Tente exportar novamente ou usar outro navegador.");
    let blob = new Blob(chunks, { type: format.mime });
    if (!blob.size) throw empty();
    if (format.extension === "webm") {
      const { default: fixDuration } = await import("fix-webm-duration");
      blob = await fixDuration(blob, duration * 1000, { logger: false });
    }
    if (signal.aborted) throw abortError();
    if (!blob.size) throw empty();
    onProgress(100);
    return { blob, extension: format.extension };
  } finally {
    cancelAnimationFrame(frame);
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach((t) => t.stop());
    engine.dispose();
  }
}
