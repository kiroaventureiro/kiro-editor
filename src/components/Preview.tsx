import { transitionFrame, transitionWindows } from "../editor/videoTransitions";
import { lookFilter, lookKernel, normalizeVideoLook } from "../editor/videoLooks";
import { captionFrame } from "../editor/captionEffects";
import { letterColor, letterStyle } from "../editor/letterStyles";
import { Maximize2, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useId, useEffect, useMemo, useRef, useState } from "react";
import type { Clip, KiroProject } from "../editor/types";
import { Composition, fittedMedia, isMediaLoadError, placementAt } from "../editor/engine";
import { activeAt, clamp, projectDuration } from "../editor/operations";
import { formatTimeInput, parseTimeInput } from "../editor/timeparse";
interface Props {
  project: KiroProject;
  time: number;
  range?: { start: number; end: number };
  playing: boolean;
  onTime: (time: number) => void;
  onPlaying: (playing: boolean) => void;
  /** Modo foco (tela cheia da prévia) — opcional; o assistente v2 não
   * usa (a prévia mínima não tem o botão de foco no cabeçalho). */
  focus?: boolean;
  onFocus?: () => void;
  selectedClip?: Clip;
  onTransform: (patch: Partial<Clip>) => void;
  onBegin: () => void;
  onEnd: () => void;
  /** Zona segura (área livre de botões do Instagram/TikTok). Fase 1. */
  safeZone: boolean;
  onToggleSafeZone: () => void;
  /** Enquadramento do clipe selecionado: conter (padrão) ou preencher. Fase 1. */
  fill: "conter" | "preencher";
  canFill: boolean;
  onToggleFill: () => void;
  /**
   * Estrutura v2 — prévia mínima: só o vídeo + os controles de
   * reprodução (play, voltar, tempo), nada mais. A prévia é o vídeo —
   * sem cabeçalho, sem botões de zona/enquadramento/qualidade, sem
   * faixa de informação. Vale para a revisão em tela cheia e para os
   * cards do assistente.
   */
  minimal?: boolean;
  /**
   * Correção 2026-12-07 (prévia que não carrega): quando a mídia não
   * carrega, a prévia mostra o motivo e um caminho — nunca uma caixa
   * preta morta. Este callback exclui o arquivo com problema e volta
   * para a Importação, para importar de novo.
   */
  onRepairMedia?: (assetId: string) => void;
}
export default function Preview({
  project,
  time: requestedTime,
  range,
  playing,
  onTime,
  onPlaying,
  focus,
  onFocus,
  selectedClip,
  onTransform,
  onBegin,
  onEnd,
  safeZone,
  onToggleSafeZone,
  fill,
  canFill,
  onToggleFill,
  minimal = false,
  onRepairMedia,
}: Props) {
  const duration = projectDuration(project);
  const rangeStart = range ? clamp(range.start, 0, duration) : 0;
  const rangeEnd = range ? clamp(range.end, rangeStart, duration) : duration;
  // Seek to the final frame inside the range, never into the following clip.
  const seekEnd = range ? Math.max(rangeStart, rangeEnd - Math.min(1 / project.settings.fps, (rangeEnd - rangeStart) / 2)) : duration;
  const time = clamp(requestedTime, rangeStart, seekEnd);
  const windows = useMemo(() => transitionWindows(project.tracks, project.settings.videoTransitions),
    [project.tracks, project.settings.videoTransitions]);
  const transition = transitionFrame(windows, time);
  const canvas = useRef<HTMLCanvasElement>(null),
    engine = useRef<Composition | undefined>(undefined),
    seekVersion = useRef(0);
  // Prévia nativa (2026-12-06): o elemento <video> do clipe ativo mora
  // neste contêiner e toca por hardware — o canvas fica escondido
  // enquanto há vídeo ativo. `nativeState` guarda o que o rAF viu por
  // último, para o React só re-renderizar quando o modo muda.
  const lookId = "kiro-sharp-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [nativeLook, setNativeLook] = useState<Clip["videoLook"]>();
  const videoLook = normalizeVideoLook(nativeLook ?? project.settings.videoLook);
  const nativeHost = useRef<HTMLDivElement>(null);
  const nativeLayers = useRef<HTMLDivElement>(null);
  const layerNodes = useRef(new Map<string, HTMLDivElement>());
  const nativeState = useRef<{ active: boolean; fit?: string; look?: Clip["videoLook"] }>({
    active: false,
    fit: undefined,
  });
  const [nativeActive, setNativeActive] = useState(false);
  const latest = useRef({ project, time, playing, onTime, onPlaying, rangeStart, rangeEnd, seekEnd, bounded: !!range });
  latest.current = { project, time, playing, onTime, onPlaying, rangeStart, rangeEnd, seekEnd, bounded: !!range };
  const gesturePlayback = useRef<Composition | null>(null);
  const playIntent = useRef(0);
  const [audioError, setAudioError] = useState("");
  const needsPlaybackGesture = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const [status, setStatus] = useState(""),
    [ready, setReady] = useState(false),
    // Falha de carregamento de mídia (com o arquivo e o motivo): a
    // prévia mostra a recuperação, nunca uma caixa preta.
    [loadError, setLoadError] = useState<{
      assetId: string;
      assetName: string;
      kind: "missing" | "unreadable" | "timeout";
    } | null>(null),
    [retryNonce, setRetryNonce] = useState(0),
    // No celular a prévia nasce leve (360): o canvas menor custa menos
    // ao Safari e a prévia nativa (que é o caminho principal no iPhone)
    // nem usa o canvas — a qualidade só vale para trechos sem vídeo.
    [quality, setQuality] = useState(
      () =>
        typeof window !== "undefined" && window.innerWidth <= 768 ? 360 : 540,
    ),
    [timeText, setTimeText] = useState(() => formatTimeInput(time)),
    [timeNote, setTimeNote] = useState("");
  const timeInputFocused = useRef(false);
  // Conserto do play congelado (HEVC/iPhone): o relógio da prévia é o
  // currentTime do vídeo — os números só andam quando há quadro novo.
  // `lastDrawnVideoTime` guarda o último quadro desenhado (só desenha
  // quando o vídeo entrega quadro novo); `wallTime` é o fallback para
  // trechos sem vídeo ativo (só áudio/imagem).
  const lastDrawnVideoTime = useRef<number | null>(null),
    wallTime = useRef<number | null>(null),
    seekingSince = useRef<number | null>(null),
    loadingShown = useRef(false);
  // Mantém o campo sincronizado com a reprodução, sem atrapalhar a digitação.
  useEffect(() => {
    if (!timeInputFocused.current) setTimeText(formatTimeInput(time));
  }, [time]);
  const commitTime = () => {
    const result = parseTimeInput(timeText, duration);
    if (!result.ok) {
      setTimeNote(result.reason);
      setTimeText(formatTimeInput(time));
      return;
    }
    const next = clamp(result.value, rangeStart, seekEnd);
    onTime(next);
    setTimeText(formatTimeInput(next));
    setTimeNote(
      next !== result.value ? "Tempo limitado ao trecho da prévia." : result.clamped
        ? `Tempo limitado ao fim do vídeo (${duration.toFixed(2)} s).`
        : "",
    );
  };
  const drag = useRef<
    { x: number; y: number; cx: number; cy: number } | undefined
  >(undefined);
  const resourceKey = JSON.stringify(
    project.tracks
      .flatMap((t) => t.clips)
      .map((c) => [
        c.id,
        c.assetId,
        c.type,
        project.assets.find((a) => a.id === c.assetId)?.path,
      ])
      .sort((a, b) => a[0]!.localeCompare(b[0]!)),
  );
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setLoadError(null);
    setAudioError("");
    setStatus("Preparando prévia…");
    const next = new Composition(latest.current.project, canvas.current!);
    engine.current = next;
    void next
      .prepare()
      .then(async () => {
        if (cancelled) return;
        await next.seek(latest.current.time);
        if (!cancelled) {
          setReady(true);
          setStatus("");
        }
      })
      .catch((e: Error) => {
        if (cancelled) return;
        // Falha de mídia: guarda o arquivo e o motivo — a prévia mostra
        // a recuperação (tentar de novo / excluir e importar de novo).
        if (isMediaLoadError(e)) {
          setLoadError({
            assetId: e.assetId,
            assetName: e.assetName,
            kind: e.kind,
          });
          latest.current.onPlaying(false);
          return;
        }
        // Entrada velha/corrompida: o erro já diz qual mídia falhou —
        // orienta a reimportar em vez de só travar o play.
        const hint = e.message.includes("Não foi possível ler")
          ? " Reconecte o arquivo na Importação."
          : "";
        setStatus(e.message + hint);
        latest.current.onPlaying(false);
      });
    return () => {
      cancelled = true;
      next.dispose();
      // O elemento <video> da prévia nativa morava no contêiner: tira
      // ele da tela ao trocar de composição (o dispose já limpou o src).
      nativeHost.current?.replaceChildren();
      nativeLayers.current?.replaceChildren();
      layerNodes.current.clear();
      if (nativeState.current.active) {
        nativeState.current = { active: false, fit: undefined };
        setNativeActive(false);
        setNativeLook(undefined);
      }
    };
  }, [resourceKey, retryNonce]);
  useEffect(() => {
    engine.current?.update(project);
    if (!ready || playing) return;
    const version = ++seekVersion.current;
    void engine.current
      ?.seek(time)
      .then(() => {
        if (version === seekVersion.current) setStatus("");
      })
      .catch((e: Error) => {
        if (version === seekVersion.current) setStatus(e.message);
      });
  }, [project, time, playing, ready, quality]);
  useEffect(() => {
    if (!ready) return;
    let frame = 0,
      previous = performance.now(),
      lastPublished = 0;
    const draw = (now: number) => {
      const state = latest.current;
      // Prévia nativa: move o elemento <video> do clipe ativo para o
      // contêiner (só quando muda — a comparação é barata por quadro) e
      // tira ele quando não há vídeo ativo. O vídeo toca por hardware no
      // iOS; o canvas só desenha trechos sem vídeo (imagem/texto/áudio).
      const native = engine.current?.activeVideoClip() ?? null;
      const host = nativeHost.current;
      if (host) {
        if (native) {
          const fit = native.fit ?? "conter";
          if (native.element.dataset.fit !== fit) native.element.dataset.fit = fit;
          if (host.firstChild !== native.element) host.replaceChildren(native.element);
        } else if (!native && host.firstChild) {
          host.replaceChildren();
        }
      }
      const layerHost = nativeLayers.current;
      if (layerHost) {
        const layers = native ? engine.current?.activeNativeOverlays() ?? [] : [];
        // Keep existing <video>s mounted when another layer enters or
        // leaves. Rebuilding the whole stack can interrupt iPhone playback.
        const wanted = new Set(layers.map(({ clip }) => clip.id));
        for (const [id, node] of layerNodes.current) {
          if (!wanted.has(id)) {
            node.remove();
            layerNodes.current.delete(id);
          }
        }
        for (let i = 0; i < layers.length; i++) {
          const { element, clip } = layers[i];
          let node = layerNodes.current.get(clip.id);
          if (!node) {
            node = document.createElement("div");
            node.dataset.overlayId = clip.id;
            node.style.cssText = "position:absolute;pointer-events:none";
            element.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:fill";
            node.append(element);
            layerNodes.current.set(clip.id, node);
          }
          if (layerHost.children[i] !== node) layerHost.insertBefore(node, layerHost.children[i] ?? null);
          const video = element instanceof HTMLVideoElement;
          const sw = video ? element.videoWidth : element.naturalWidth;
          const sh = video ? element.videoHeight : element.naturalHeight;
          if (sw && sh) {
            const { width: w, height: h } = state.project.settings;
            const size = fittedMedia(clip, sw, sh, w, h);
            const pos = placementAt(clip, state.time);
            node.style.left = `${50 + pos.x}%`;
            node.style.top = `${50 + pos.y}%`;
            node.style.width = `${100 * size.width / w}%`;
            node.style.height = `${100 * size.height / h}%`;
            node.style.transform = `translate(-50%, -50%) rotate(${pos.rotation}deg) scale(${pos.scale})`;
            node.style.opacity = String(pos.opacity);
            const keyed = clip.chromaKey === "green";
            const picture = engine.current?.keyedOverlay(clip, element, sw, sh, 600);
            const rendered = picture instanceof HTMLCanvasElement ? picture : null;
            const existing = node.querySelector("canvas");
            if (existing !== rendered) {
              existing?.remove();
              if (rendered) {
                rendered.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
                node.append(rendered);
              }
            }
            element.style.opacity = keyed ? "0" : "";
          }
        }
      }
      if (
        nativeState.current.active !== !!native ||
        nativeState.current.fit !== (native?.fit ?? undefined) ||
        nativeState.current.look !== native?.look
      ) {
        nativeState.current = {
          active: !!native,
          fit: native?.fit ?? undefined,
          look: native?.look,
        };
        setNativeActive(!!native);
        setNativeLook(native?.look);
      }
      if (state.playing && needsPlaybackGesture() && gesturePlayback.current !== engine.current) {
        state.onPlaying(false);
      } else if (state.playing) {
        const duration = state.rangeEnd;
        // O tempo vem do vídeo ativo (engine.videoTime): se o vídeo está
        // parado decodificando, os números param junto — antes, o relógio
        // de parede avançava mesmo com a imagem congelada. Sem vídeo
        // ativo (só áudio/imagem), o relógio de parede é o fallback.
        const videoTime = engine.current?.videoTime() ?? null;
        let next: number;
        if (videoTime !== null) {
          next = clamp(videoTime, state.rangeStart, duration);
          wallTime.current = null;
        } else {
          const base = wallTime.current ?? state.time;
          next = Math.min(duration, base + (now - previous) / 1000);
          wallTime.current = next;
        }
        const reachedEnd = next >= (state.bounded ? state.seekEnd : duration);
        if (state.bounded && reachedEnd) {
          next = state.seekEnd;
          state.playing = false;
          engine.current?.pause();
        }
        state.time = next;
        try {
          engine.current?.sync(next, !state.bounded || !reachedEnd);
        } catch (e) {
          setStatus(e instanceof Error ? e.message : "Falha na reprodução.");
          state.onPlaying(false);
        }
        // Desenha só quando há quadro novo (o currentTime do vídeo
        // mudou): repintar o último quadro a cada rAF é o que deixava a
        // prévia parecendo foto. Sem vídeo ativo, desenha todo quadro.
        // Com vídeo ativo, nem desenha: o vídeo nativo já está na tela.
        const newFrame =
          videoTime === null || videoTime !== lastDrawnVideoTime.current;
        if (newFrame && !native) {
          lastDrawnVideoTime.current = videoTime;
          engine.current?.draw(
            Math.min(
              next,
              Math.max(0, duration - 1 / state.project.settings.fps),
            ),
            { skipUnready: true },
          );
        } else if (newFrame) {
          lastDrawnVideoTime.current = videoTime;
        }
        // "Carregando quadro…" quando a busca passa de 500 ms.
        const seeking = engine.current?.seeking() ?? false;
        if (seeking) {
          if (seekingSince.current === null) seekingSince.current = now;
          if (now - seekingSince.current > 500 && !loadingShown.current) {
            loadingShown.current = true;
            setStatus("Carregando quadro…");
          }
        } else {
          seekingSince.current = null;
          if (loadingShown.current) {
            loadingShown.current = false;
            setStatus("");
          }
        }
        if (now - lastPublished > 30 || reachedEnd) {
          state.onTime(next);
          lastPublished = now;
        }
        if (reachedEnd) state.onPlaying(false);
      } else {
        engine.current?.pause();
        wallTime.current = null;
      }
      previous = now;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  // Desktop shortcuts remain available; on touch, start audio from Play.
  useEffect(() => {
    const next = engine.current;
    if (!playing) {
      gesturePlayback.current = null;
      playIntent.current++;
      return;
    }
    if (!ready || !next || gesturePlayback.current === next) return;
    if (needsPlaybackGesture()) {
      onPlaying(false);
      return;
    }
    next.retryPlayback();
    void next.enableAudio(true).catch((e: Error) => {
      if (engine.current !== next) return;
      setAudioError(e.message);
      onPlaying(false);
    });
  }, [playing, ready, onPlaying]);
  const toggle = () => {
    const next = engine.current;
    const intent = ++playIntent.current;
    if (playing) {
      gesturePlayback.current = null;
      next?.pause();
      onPlaying(false);
      return;
    }
    if (!next || !ready) return;
    const start = time >= seekEnd - (range ? .001 : 0) ? rangeStart : time;
    if (start !== time) onTime(start);
    setAudioError("");
    setStatus("");
    gesturePlayback.current = next;
    const activation = next.startPreview(start);
    onPlaying(true);
    void activation.catch((e: Error) => {
      if (engine.current !== next || playIntent.current !== intent) return;
      gesturePlayback.current = null;
      next.pause();
      setAudioError(e.message);
      onPlaying(false);
    });
  };
  const retryLoad = () => {
    setLoadError(null);
    setRetryNonce((n) => n + 1);
  };
  const movable = !!selectedClip && selectedClip.type !== "audio";
  const factor =
    quality / Math.min(project.settings.width, project.settings.height);
  // Legenda ativa neste instante (clipe de texto da timeline): na
  // prévia nativa ela vira sobreposição HTML sobre o vídeo, porque o
  // canvas — que desenhava a legenda — está escondido.
  const activeText = project.tracks.filter(t => !t.muted).flatMap(t => t.clips)
    .filter(c => c.type === "text" && activeAt(c, time));
  const captionClip = activeText.find(c => !c.id.startsWith("manual-overlay-"));
  const motion = captionClip?.captionEffect && captionClip.captionEffect !== "none"
    ? captionFrame(captionClip.captionEffect, time - captionClip.start, captionClip.duration)
    : undefined;
  const manualClip = activeText.find(c => c.id.startsWith("manual-overlay-"));
  const overlayText = (clip: Clip | undefined) => {
    const style = letterStyle(clip?.letterStyle);
    return <span style={style ? {
      color: clip ? letterColor(style, time - clip.start, clip.duration) : style.color, fontFamily: style.family, fontWeight: style.weight, backgroundColor: style.background,
      textShadow: `0 2px 2px ${style.outline}, 0 0 4px ${style.outline}`,
    } : undefined}>{clip?.text}</span>;
  };
  return (
    <section className={`preview-wrap${minimal ? " preview-minimal" : ""}`}>
      {!minimal && (
      <div className="preview-heading">
        <span>
          MONTAGEM <i /> {project.settings.aspectRatio}
          {movable && <b className="canvas-hint">Arraste no canvas para posicionar {selectedClip?.type === "text" ? "o texto" : "o vídeo"}</b>}
        </span>
        <div>
          <button
            aria-label="Zona segura"
            aria-pressed={safeZone}
            title="Mostra a área livre dos botões do Instagram e do TikTok"
            onClick={onToggleSafeZone}
          >
            Zona segura
          </button>
          <button
            aria-label="Enquadramento do clipe"
            aria-pressed={fill === "preencher"}
            disabled={!canFill}
            title={
              canFill
                ? "Alterna entre mostrar a mídia inteira (conter) e cobrir o quadro (preencher)"
                : "Selecione um clipe de vídeo ou imagem para mudar o enquadramento"
            }
            onClick={onToggleFill}
          >
            {fill === "preencher" ? "Preencher" : "Conter"}
          </button>
          <select
            aria-label="Qualidade da prévia"
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
          >
            <option value={360}>Prévia leve</option>
            <option value={540}>Prévia normal</option>
            <option value={1080}>Prévia alta</option>
          </select>
          <button
            aria-label={focus ? "Sair do foco" : "Modo foco"}
            onClick={onFocus}
          >
            <Maximize2 size={16} />
          </button>
        </div>
      </div>
      )}
      <div className="preview-stage">
        {loadError ? (
          <div className="preview-error" role="alert">
            <strong>Não foi possível carregar “{loadError.assetName}”.</strong>
            <span>
              {loadError.kind === "missing"
                ? "O arquivo não está mais salvo neste navegador."
                : loadError.kind === "unreadable"
                  ? "O aparelho não conseguiu ler este arquivo — pode ser o codec ou o arquivo."
                  : "O aparelho demorou demais para abrir este vídeo."}{" "}
              O vídeo precisa carregar para você editar — tente de novo ou
              reconecte o original, sem apagar os cortes.
            </span>
            <div className="preview-error-actions">
              <button className="primary" onClick={retryLoad}>
                Tentar de novo
              </button>
              {onRepairMedia && (
                <button
                  onClick={() => onRepairMedia(loadError.assetId)}
                >
                  Reconectar arquivo
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
        <div
          className={`preview-native-wrap ${nativeActive ? "" : "preview-hidden"}`}
          style={{
            aspectRatio: project.settings.aspectRatio.replace(":", " / "),
          }}
        >
          {!!videoLook.sharpness && <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
            <filter id={lookId} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feConvolveMatrix order="3" kernelMatrix={lookKernel(videoLook.sharpness)} edgeMode="duplicate" preserveAlpha />
            </filter>
          </svg>}
          <div
            className="preview-native"
            style={{ filter: lookFilter(videoLook, lookId) }}
            ref={nativeHost}
            data-testid="preview-video"
          />
          <div ref={nativeLayers} data-testid="preview-media-layers" aria-hidden="true"
            style={{ position: "absolute", inset: 0, zIndex: 1, pointerEvents: "none" }} />
          {transition && <div data-testid="video-transition-matte" aria-hidden="true"
            style={{ position: "absolute", inset: 0, zIndex: 2, pointerEvents: "none",
              backgroundColor: transition.color, opacity: transition.opacity }} />}
          {captionClip?.text && (
            <div className="preview-native-caption" aria-hidden="true"
              style={{ top: `${50 + (captionClip.y ?? 31)}%`, opacity: motion?.alpha,
                transform: motion ? `translateY(-50%) translateY(${motion.offsetEm}em) scale(${motion.scale})` : undefined }}>
              {overlayText(captionClip)}
            </div>
          )}
          {manualClip?.text && <div className="preview-native-caption preview-manual-text" aria-hidden="true" style={{ top: `${50 + (manualClip.y ?? -30)}%` }}>{overlayText(manualClip)}</div>}
          {safeZone && !minimal && (
            <div className="safe-zone" aria-hidden="true">
              <span>Zona segura — aqui nada é coberto pelos botões do app</span>
            </div>
          )}
        </div>
        <div
          className={`canvas-shell ${nativeActive ? "preview-hidden" : ""}`}
          data-aspect={project.settings.aspectRatio}
        >
          <canvas
            ref={canvas}
            width={Math.round(project.settings.width * factor)}
            height={Math.round(project.settings.height * factor)}
            aria-label="Prévia da montagem"
            className={movable ? "canvas-movable" : ""}
            style={{
              aspectRatio: project.settings.aspectRatio.replace(":", " / "),
            }}
            onPointerDown={(e) => {
              if (!movable || !selectedClip) return;
              if (playing) onPlaying(false);
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              onBegin();
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                cx: selectedClip.x ?? 0,
                cy: selectedClip.y ?? 0,
              };
            }}
            onPointerMove={(e) => {
              if (!drag.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              onTransform({
                x: clamp(
                  drag.current.cx +
                    ((e.clientX - drag.current.x) / rect.width) * 100,
                  -100,
                  100,
                ),
                y: clamp(
                  drag.current.cy +
                    ((e.clientY - drag.current.y) / rect.height) * 100,
                  -100,
                  100,
                ),
              });
            }}
            onPointerUp={() => {
              if (drag.current) {
                drag.current = undefined;
                onEnd();
              }
            }}
            onPointerCancel={() => {
              if (drag.current) {
                drag.current = undefined;
                onEnd();
              }
            }}
          />
          <span className="canvas-label">CANVAS · {project.settings.width}×{project.settings.height}</span>
          {safeZone && !minimal && (
            <div className="safe-zone" aria-hidden="true">
              <span>Zona segura — aqui nada é coberto pelos botões do app</span>
            </div>
          )}
        </div>
        {(!duration || audioError || status) && (
          <div className="preview-message">
            <strong>{audioError || status || "Sua próxima história começa aqui"}</strong>
            {!duration && (
              <span>Importe um vídeo — ele já entra na montagem.</span>
            )}
          </div>
        )}
          </>
        )}
      </div>
      <div className="transport">
        <button
          aria-label="Voltar um quadro"
          onClick={() => onTime(Math.max(rangeStart, time - 1 / project.settings.fps))}
        >
          <SkipBack size={17} />
        </button>
        <button
          className="play primary"
          aria-label={playing ? "Pausar" : "Reproduzir montagem"}
          disabled={!ready || !duration}
          onClick={toggle}
        >
          {playing ? <Pause size={20} /> : <Play size={20} />}
        </button>
        <button
          aria-label="Avançar um quadro"
          onClick={() =>
            onTime(Math.min(seekEnd, time + 1 / project.settings.fps))
          }
        >
          <SkipForward size={17} />
        </button>
        <label className="time-entry">
          <input
            aria-label="Posição em segundos"
            type="text"
            inputMode="decimal"
            value={timeText}
            onFocus={() => {
              timeInputFocused.current = true;
            }}
            onBlur={() => {
              timeInputFocused.current = false;
              commitTime();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            onChange={(e) => {
              const next = e.target.value;
              setTimeText(next);
              setTimeNote("");
              // Busca ao digitar (como no 0.5): o campo só confirmava no blur,
              // então preencher o campo sem sair dele nunca movia a prévia.
              const result = parseTimeInput(next, duration);
              if (result.ok) {
                onTime(clamp(result.value, rangeStart, seekEnd));
                if (result.clamped)
                  setTimeNote(
                    `Tempo limitado ao fim do vídeo (${duration.toFixed(2)} s).`,
                  );
              }
            }}
          />
          <span>/ {rangeEnd.toFixed(2)} s</span>
          {timeNote && <span className="time-note">{timeNote}</span>}
        </label>
      </div>
    </section>
  );
}
