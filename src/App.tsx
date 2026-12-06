/**
 * KIRO Editor — Fase 1: o fluxo guiado por sessões.
 *
 * Layout: topo (projeto, episódio, formato, Biblioteca, Exportar) →
 * barra de sessões (sempre visível) → canvas + painel da sessão →
 * timeline gerada embaixo (visão, não fonte).
 *
 * A história continua sendo a fonte da verdade (Fase 0): importar e
 * adicionar mídia cria beats; dividir, duplicar e excluir clipes na
 * timeline escrevem de volta nos beats; a Biblioteca vive num drawer
 * sobre o painel da sessão.
 */
import {
  Download,
  FolderOpen,
  Save,
  Plus,
  Film,
  X,
} from "lucide-react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import MediaLibrary from "./components/MediaLibrary";
import Preview from "./components/Preview";
import ClipAdjustments from "./components/ClipAdjustments";
import Timeline from "./components/Timeline";
import SessionBar from "./components/SessionBar";
import SessionsPanel, { type ExportSummary } from "./components/SessionsPanel";
import { createEmptyProject, projectPresets } from "./editor/project";
import type { Clip, KiroProject, MediaAsset, ProjectSettings } from "./editor/types";
import { historyReducer } from "./editor/history";
import {
  activeEpisode,
  addBeat,
  addScene,
  allBeats,
  applyStoryToProject,
  attachCaptionClip,
  beatStartTime,
  duplicateBeat,
  episodeDuration,
  findBeat,
  findBeatByClip,
  migrateLegacyProject,
  moveBeat,
  moveBeatToScene,
  removeBeat,
  restoreCut,
  setHook,
  splitBeat,
  updateBeatClip,
  updateEpisode,
  validateClipEdit,
  writeBackClip,
  type Beat,
  type Episode,
  type Scene,
  type Story,
} from "./editor/story";
import {
  nextSession,
  SESSION_ORDER,
  type SessionId,
} from "./editor/sessions";
import {
  defaultPresetFor,
  presetById,
  presetsFor,
} from "./editor/exportPresets";
import { canExportResolution, proUpsellMessage } from "./editor/plan";
import {
  changeSpeed,
  clamp,
  frameTime,
  parseSrt,
  projectDuration,
  removeClips,
  split,
  trim,
} from "./editor/operations";
import {
  cleanProject,
  download,
  getProject,
  hydrate,
  inspectFile,
  listProjects,
  loadLast,
  putMedia,
  saveProject,
  validateProject,
} from "./editor/storage";
import { recordingFormat, renderVideo } from "./editor/engine";

const ASPECT_OPTIONS: { value: ProjectSettings["aspectRatio"]; label: string }[] = [
  { value: "9:16", label: "Reels / Shorts · 9:16" },
  { value: "16:9", label: "YouTube · 16:9" },
  { value: "1:1", label: "Quadrado · 1:1" },
  { value: "4:5", label: "Feed · 4:5" },
  { value: "2:3", label: "Retrato · 2:3" },
  { value: "4:3", label: "Clássico · 4:3" },
  { value: "21:9", label: "Ultrawide · 21:9" },
];

export default function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({
    present: createEmptyProject(),
    past: [],
    future: [],
  }));
  const project = history.present,
    current = useRef(project);
  current.current = project;
  const [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState(""),
    [saveState, setSaveState] = useState("Carregando…"),
    [focus, setFocus] = useState(false),
    // Fase 1: a Biblioteca é um drawer sobre o painel da sessão — aberto
    // por padrão no computador (é o passo 1 do fluxo: colocar o vídeo),
    // fechado no celular.
    [drawer, setDrawer] = useState<"media" | "none">(() =>
      typeof window === "undefined" ? "none" : window.innerWidth > 768 ? "media" : "none",
    );
  const [projects, setProjects] = useState<KiroProject[] | null>(null),
    [exportOpen, setExportOpen] = useState(false),
    [resolution, setResolution] = useState(720),
    [progress, setProgress] = useState<number | null>(null);
  // Fase 1 — sessões da história, zona segura, clipe selecionado na sessão.
  const [session, setSession] = useState<SessionId>("escrita"),
    [presetId, setPresetId] = useState(() =>
      defaultPresetFor(createEmptyProject().settings).id,
    ),
    [safeZone, setSafeZone] = useState(() =>
      typeof window === "undefined" ? false : window.innerWidth <= 768,
    ),
    [selectedBeatId, setSelectedBeatId] = useState<string | null>(null),
    [exportSummary, setExportSummary] = useState<ExportSummary | null>(null),
    // No celular a timeline nasce recolhida, atrás do botão "Ver timeline".
    [showTimeline, setShowTimeline] = useState(() =>
      typeof window === "undefined" ? true : window.innerWidth > 768,
    );
  const [timelineHeight, setTimelineHeight] = useState(() =>
      typeof window === "undefined"
        ? 280
        : clamp(window.innerHeight * 0.38, 230, 310),
    );
  const [targetTrack, setTargetTrack] = useState("video-1");
  const abort = useRef<AbortController | null>(null),
    dirty = useRef(false),
    ready = useRef(false),
    saveChain = useRef(Promise.resolve());
  const exporting = progress !== null;
  const selectedClip = project.tracks
    .flatMap((t) => t.clips)
    .find((c) => c.id === selected.at(-1));
  const locked = project.tracks.some(
    (t) => t.locked && t.clips.some((c) => c.id === selectedClip?.id),
  );
  const format = recordingFormat();
  const visiblePresets = presetsFor(project.settings.aspectRatio);
  const activePreset =
    visiblePresets.find((p) => p.id === presetId) ?? visiblePresets[0];
  const story = project.story;
  const episode = story ? activeEpisode(story) : null;
  const episodeSeconds = story
    ? episodeDuration(story)
    : projectDuration(project);
  const enqueueSave = useCallback((p: KiroProject) => {
    const next = saveChain.current.catch(() => {}).then(() => saveProject(p));
    saveChain.current = next;
    return next;
  }, []);
  useEffect(() => {
    let alive = true;
    void loadLast()
      .then((p) => {
        if (alive && p)
          dispatch({ type: "load", project: ensureStory(p) });
      })
      .catch((e: Error) => {
        if (alive)
          setNotice(`Não foi possível recuperar o projeto: ${e.message}`);
      })
      .finally(() => {
        if (alive) {
          ready.current = true;
          setLoaded(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!loaded) return;
    dirty.current = true;
    setSaveState("Salvando…");
    const id = setTimeout(() => {
      void enqueueSave(project)
        .then(() => {
          if (current.current === project) {
            dirty.current = false;
            setSaveState("Salvo neste navegador");
          }
        })
        .catch((e: Error) => {
          setSaveState("Falha ao salvar");
          setNotice(
            `Armazenamento indisponível ou cheio. Baixe uma cópia do projeto. ${e.message}`,
          );
        });
    }, 450);
    return () => clearTimeout(id);
  }, [project, loaded, enqueueSave]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current || abort.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const hidden = () => {
      if (document.hidden && ready.current && dirty.current)
        void enqueueSave(current.current).catch(() => {});
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [enqueueSave]);
  const edit = (fn: (p: KiroProject) => KiroProject) => {
    const next = fn(current.current);
    if (next === current.current) return;
    const stamped = { ...next, updatedAt: new Date().toISOString() };
    current.current = stamped;
    dispatch({ type: "edit", project: stamped });
  };
  /**
   * A história é a fonte da verdade: toda mudança na história regenera a
   * timeline. Projetos do 0.5 (sem história) são migrados ao abrir: um
   * episódio de uma cena só, um beat por clipe, sem perda.
   */
  const ensureStory = (p: KiroProject): KiroProject =>
    p.story ? p : applyStoryToProject(p, migrateLegacyProject(p));
  const editStory = (fn: (s: Story) => Story) => {
    edit((p) => {
      const story = p.story ?? migrateLegacyProject(p);
      return applyStoryToProject(p, fn(story));
    });
  };
  const updateBeat = (beatId: string, patch: Partial<Beat>) => {
    editStory((s) => ({
      ...s,
      episodes: s.episodes.map((e) => ({
        ...e,
        scenes: e.scenes.map((sc) => ({
          ...sc,
          beats: sc.beats.map((b) =>
            b.id === beatId ? { ...b, ...patch } : b,
          ),
        })),
      })),
    }));
  };
  const updateScene = (sceneId: string, patch: Partial<Scene>) => {
    editStory((s) => ({
      ...s,
      episodes: s.episodes.map((e) => ({
        ...e,
        scenes: e.scenes.map((sc) =>
          sc.id === sceneId ? { ...sc, ...patch } : sc,
        ),
      })),
    }));
  };
  const updateEpisodeFields = (patch: Partial<Episode>) => {
    editStory((s) => updateEpisode(s, activeEpisode(s).id, patch));
  };
  const addBeatToScene = (sceneId: string) => {
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const result = addBeat(s, sceneId);
    if (!result.beatId) return;
    edit((p) => applyStoryToProject(p, result.story));
    selectBeat(result.beatId);
  };
  const addSceneToEpisode = () => {
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const result = addScene(s, activeEpisode(s).id);
    if (!result.sceneId) return;
    edit((p) => applyStoryToProject(p, result.story));
    setNotice("Nova cena criada. Escreva o que ela precisa entregar.");
  };
  const setHookBeat = (beatId: string) => {
    editStory((s) => setHook(s, beatId));
  };
  const moveBeatHandler = (beatId: string, direction: -1 | 1) => {
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const result = moveBeat(s, beatId, direction);
    if (!result.moved) {
      setNotice("O beat já está no limite da cena.");
      return;
    }
    edit((p) => applyStoryToProject(p, result.story));
  };
  const moveBeatToSceneHandler = (beatId: string, direction: -1 | 1) => {
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const result = moveBeatToScene(s, beatId, direction);
    if (!result.moved) {
      setNotice("Não há outra cena nessa direção.");
      return;
    }
    edit((p) => applyStoryToProject(p, result.story));
  };
  const cutBeat = (
    beatId: string,
    opts?: { confirmRequired?: boolean; confirmHook?: boolean; reason?: string },
  ) => {
    const story = current.current.story ?? migrateLegacyProject(current.current);
    const result = removeBeat(story, beatId, opts);
    if (!result.removed) {
      if (result.needsConfirmation) setNotice(result.needsConfirmation);
      return;
    }
    edit((p) =>
      applyStoryToProject(p, result.story),
    );
    if (result.warnings.length) setNotice(result.warnings.join(" "));
    setSelected([]);
    setSelectedBeatId((id) => (id === beatId ? null : id));
  };
  const restoreCutEntry = (cutId: string) => {
    editStory((s) => restoreCut(s, cutId));
  };
  const selectBeat = (beatId: string) => {
    const story = current.current.story;
    if (!story) return;
    const found = findBeat(story, beatId);
    if (!found) return;
    setSelected([found.beat.clip.id]);
    setSelectedBeatId(beatId);
    setTime(beatStartTime(story, beatId) ?? found.beat.clip.start);
  };
  const goToBeat = (beatId: string) => {
    setDrawer("none");
    setSession("escrita");
    selectBeat(beatId);
  };
  const begin = () => dispatch({ type: "begin" }),
    end = () => dispatch({ type: "end" });
  const select = (c: Clip, multiple = false) => {
    setSelected((ids) =>
      multiple
        ? ids.includes(c.id)
          ? ids.filter((id) => id !== c.id)
          : [...ids, c.id]
        : [c.id],
    );
    if (!multiple) {
      setTime(c.start);
      const s = current.current.story;
      const found = s ? findBeatByClip(s, c.id) : undefined;
      setSelectedBeatId(found ? found.beat.id : null);
    }
  };
  /**
   * Fase 1 — ajuste do clipe escreve de volta no beat (transformação,
   * volume, velocidade, fades). A legenda é derivada do beat: editar o
   * texto de um clipe de legenda muda a legenda do beat na Escrita.
   */
  const updateClip = (patch: Partial<Clip>) => {
    if (!selectedClip || locked) return;
    const s = current.current.story;
    if (selectedClip.id.startsWith("text-")) {
      const beatId = selectedClip.id.slice(5);
      if (patch.text !== undefined && s && findBeat(s, beatId)) {
        updateBeat(beatId, {
          caption: patch.text.trim()
            ? { text: patch.text, styleId: "reel" }
            : null,
        });
        return;
      }
      setNotice(
        "A legenda nasce da fala do beat — edite na sessão Escrita.",
      );
      return;
    }
    const found = s ? findBeatByClip(s, selectedClip.id) : undefined;
    if (found) {
      const base =
        patch.speed !== undefined
          ? changeSpeed(found.beat.clip, patch.speed)
          : found.beat.clip;
      editStory((story) =>
        updateBeatClip(story, selectedClip.id, { ...base, ...patch }),
      );
      return;
    }
    edit((p) => ({
      ...p,
      tracks: p.tracks.map((t) => ({
        ...t,
        clips: t.clips.map((c) =>
          c.id !== selectedClip.id
            ? c
            : patch.speed !== undefined
              ? { ...changeSpeed(c, patch.speed), ...patch }
              : { ...c, ...patch },
        ),
      })),
    }));
  };
  const historyStep = (type: "undo" | "redo") => {
    setPlaying(false);
    dispatch({ type: "end" });
    dispatch({ type });
    setSelected([]);
    setSelectedBeatId(null);
  };
  /**
   * Fase 1 — excluir na timeline corta o beat (com as regras de proteção:
   * obrigatório e gancho pedem confirmação e vão para o registro).
   */
  const remove = (ripple: boolean) => {
    const s = current.current.story;
    if (!s) {
      edit((p) => removeClips(p, selected, ripple));
      setSelected([]);
      return;
    }
    const notices: string[] = [];
    for (const id of selected.filter((i) => i.startsWith("text-"))) {
      updateBeat(id.slice(5), { caption: null });
    }
    let nextStory = s;
    for (const clipId of selected.filter((i) => !i.startsWith("text-"))) {
      const found = findBeatByClip(nextStory, clipId);
      if (!found) continue;
      const result = removeBeat(nextStory, found.beat.id, {});
      if (!result.removed) {
        if (result.needsConfirmation) notices.push(result.needsConfirmation);
        continue;
      }
      nextStory = result.story;
      notices.push(...result.warnings);
    }
    edit((p) => applyStoryToProject(p, nextStory));
    if (notices.length) setNotice(notices.join(" "));
    setSelected([]);
    setSelectedBeatId(null);
  };
  /** Fase 1 — duplicar na timeline duplica o beat (com cópia do clipe). */
  const duplicate = () => {
    const s = current.current.story;
    if (!s) {
      const ids: string[] = [];
      edit((p) => {
        const editable = p.tracks
          .filter((t) => !t.locked)
          .flatMap((t) => t.clips)
          .filter((c) => selected.includes(c.id));
        if (!editable.length) return p;
        const offset =
          Math.max(...editable.map((c) => c.start + c.duration)) -
          Math.min(...editable.map((c) => c.start));
        return {
          ...p,
          tracks: p.tracks.map((t) =>
            t.locked
              ? t
              : {
                  ...t,
                  clips: [
                    ...t.clips,
                    ...t.clips
                      .filter((c) => selected.includes(c.id))
                      .map((c) => {
                        const id = crypto.randomUUID();
                        ids.push(id);
                        return { ...c, id, start: c.start + offset };
                      }),
                  ],
                },
          ),
        };
      });
      setSelected(ids);
      return;
    }
    let nextStory = s;
    const newClipIds: string[] = [];
    for (const clipId of selected) {
      const found = findBeatByClip(nextStory, clipId);
      if (!found) continue;
      const result = duplicateBeat(nextStory, found.beat.id);
      if (!result.beatId) continue;
      nextStory = result.story;
      const created = findBeat(nextStory, result.beatId);
      if (created) newClipIds.push(created.beat.clip.id);
    }
    if (!newClipIds.length) return;
    edit((p) => applyStoryToProject(p, nextStory));
    setSelected(newClipIds);
  };
  /**
   * Fase 1 — S divide o beat selecionado no ponto atual. O corte não pode
   * cair dentro da fala (regra da cauda da palavra): só nas margens.
   */
  const divide = () => {
    const at = frameTime(time, project.settings.fps);
    const s = current.current.story;
    if (!s) {
      edit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.locked
            ? t
            : {
                ...t,
                clips: t.clips.flatMap((c) =>
                  selected.includes(c.id) ? split(c, at) : [c],
                ),
              },
        ),
      }));
      setSelected([]);
      return;
    }
    const clipId = selected.at(-1);
    if (!clipId) return;
    if (clipId.startsWith("text-")) {
      setNotice("A legenda não se divide — divida o beat dela.");
      return;
    }
    const found = findBeatByClip(s, clipId);
    if (!found) return;
    const result = splitBeat(s, found.beat.id, at);
    if (result.reason) {
      setNotice(result.reason);
      return;
    }
    if (!result.beatId) return;
    edit((p) => applyStoryToProject(p, result.story));
    selectBeat(result.beatId);
  };
  /**
   * Ajuste na timeline escreve de volta no beat (regra: só dentro dos
   * limites do beat). Mover o clipe é reordenar a história e não é
   * permitido pela timeline; aparar respeita a cauda da palavra.
   * Sem história (projeto 0.5 sem migrar), vale o comportamento antigo.
   */
  const onTimelineMove = (id: string, n: number, edge?: "start" | "end") => {
    const p = current.current;
    const clip = p.tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === id);
    if (!clip) return;
    const next = edge ? trim(clip, edge, n, p) : { ...clip, start: n };
    if (!p.story) {
      edit((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.locked
            ? t
            : {
                ...t,
                clips: t.clips.map((c) => (c.id === id ? next : c)),
              },
        ),
      }));
      return;
    }
    const validation = validateClipEdit(p.story, id, next, clip);
    if (!validation.ok) {
      setNotice(validation.reason);
      return;
    }
    edit((prev) => {
      const story = prev.story ?? migrateLegacyProject(prev);
      return applyStoryToProject(prev, writeBackClip(story, id, next));
    });
  };
  const manualSave = async () => {
    try {
      await enqueueSave(current.current);
      dirty.current = false;
      setSaveState("Salvo neste navegador");
      download(
        new Blob([JSON.stringify(cleanProject(current.current), null, 2)], {
          type: "application/json",
        }),
        `${safeName(current.current.name)}.kiroproj.json`,
      );
      setNotice(
        "Cópia da edição baixada. As mídias ficam neste navegador; mantenha também os arquivos originais.",
      );
    } catch (e) {
      setNotice(error(e));
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (exporting || busy || !loaded || projects || exportOpen) return;
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable="true"]'))
        return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void manualSave();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        historyStep(e.shiftKey ? "redo" : "undo");
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        historyStep("redo");
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicate();
      } else if (e.code === "Space" || e.key.toLowerCase() === "k") {
        // Espaço ou K: play/pause.
        e.preventDefault();
        if (projectDuration(project)) {
          if (time >= projectDuration(project)) setTime(0);
          setPlaying((v) => !v);
        }
      } else if (e.key.toLowerCase() === "j") {
        // J: voltar 5 s. L: avançar 5 s.
        e.preventDefault();
        setTime((t) => clamp(t - 5, 0, projectDuration(project)));
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        setTime((t) => clamp(t + 5, 0, projectDuration(project)));
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove(false);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        setTime((t) =>
          clamp(
            t + (e.key === "ArrowLeft" ? -1 : 1) / project.settings.fps,
            0,
            projectDuration(project),
          ),
        );
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        // Na sessão Cortes, as setas ↑↓ andam entre os beats.
        if (session === "cortes" && story) {
          const beats = allBeats(story);
          const idx = beats.findIndex((b) => b.id === selectedBeatId);
          const next =
            e.key === "ArrowDown"
              ? beats[Math.min(beats.length - 1, idx + 1)]
              : beats[Math.max(0, idx - 1)];
          if (next) {
            e.preventDefault();
            selectBeat(next.id);
          }
        }
      } else if (e.key >= "1" && e.key <= "6") {
        // Atalhos das sessões (1–6): todas as sessões, inclusive as automáticas.
        const id = SESSION_ORDER[Number(e.key) - 1];
        if (id) {
          e.preventDefault();
          setSession(id);
        }
      } else if (e.key === "Enter" && !target.closest("button")) {
        // Enter avança de sessão (a ordem é fixa: Escrita → Cortes → Publicação).
        e.preventDefault();
        setSession((s) => nextSession(s));
      } else if (e.key.toLowerCase() === "s" && selected.length) {
        // S divide o beat selecionado no ponto atual (só nas margens do beat).
        e.preventDefault();
        divide();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  /**
   * Fase 1 — adicionar mídia cria um beat na última cena do episódio
   * ativo (a timeline é gerada a partir da história). Vídeo vira beat de
   * fala, imagem vira beat de reação, áudio vira beat de música.
   */
  const add = (asset: MediaAsset) => {
    const type = asset.type === "audio" ? "audio" : "video",
      id = crypto.randomUUID();
    const duration = asset.type === "image" ? 4 : asset.duration!;
    const clip: Clip = {
      id,
      assetId: asset.id,
      name: asset.name,
      type,
      start: 0,
      duration,
      sourceIn: 0,
      sourceOut: duration,
      volume: 1,
      speed: 1,
    };
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const ep = activeEpisode(s);
    const lastScene = ep.scenes[ep.scenes.length - 1];
    if (!lastScene) return;
    const kind =
      asset.type === "audio" ? "musica" : asset.type === "image" ? "reacao" : "fala";
    const result = addBeat(s, lastScene.id, {
      kind,
      clip,
      text: asset.type === "audio" ? asset.name : "",
    });
    if (!result.beatId) return;
    edit((p) => applyStoryToProject(p, result.story));
    const start = beatStartTime(result.story, result.beatId) ?? 0;
    setSelected([id]);
    setSelectedBeatId(result.beatId);
    setTime(start);
  };
  const importFiles = async (files: FileList | null) => {
    if (!files?.length || busy) return;
    setBusy(true);
    setPlaying(false);
    const imported: MediaAsset[] = [],
      failures: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const info = await inspectFile(file),
          id = crypto.randomUUID(),
          path = await putMedia(id, file);
        imported.push({ ...info, id, path });
      } catch (e) {
        failures.push(error(e));
      }
    }
    if (imported.length) {
      // Importar vai só para a biblioteca — nada é jogado na timeline
      // sozinho. Quem quiser o vídeo na montagem adiciona ele.
      edit((p) => ({ ...p, assets: [...p.assets, ...imported] }));
    }
    setNotice(
      failures.length
        ? failures.join(" ")
        : `${imported.length} arquivo(s) importado(s) e armazenado(s).`,
    );
    setBusy(false);
    void navigator.storage?.persist?.().catch(() => {});
  };
  const relink = async (id: string, file: File) => {
    setBusy(true);
    try {
      const old = current.current.assets.find((a) => a.id === id)!;
      const info = await inspectFile(file);
      if (info.type !== old.type)
        throw new Error("Escolha um arquivo do mesmo tipo.");
      const required = current.current.tracks
        .flatMap((t) => t.clips)
        .filter((c) => c.assetId === id)
        .reduce(
          (n, c) =>
            Math.max(n, (c.sourceIn ?? 0) + c.duration * (c.speed ?? 1)),
          0,
        );
      if (info.duration !== undefined && info.duration + 0.01 < required)
        throw new Error(
          "O arquivo é mais curto que os trechos usados na edição.",
        );
      const path = await putMedia(id, file);
      edit((p) => ({
        ...p,
        assets: p.assets.map((a) =>
          a.id === id ? { ...a, ...info, path } : a,
        ),
      }));
      setNotice("Mídia reconectada.");
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  };
  const switchProject = async (p: KiroProject) => {
    await enqueueSave(current.current);
    setPlaying(false);
    setTime(0);
    setSelected([]);
    setSelectedBeatId(null);
    setExportSummary(null);
    setSession("escrita");
    const withStory = ensureStory(p);
    current.current = withStory;
    dispatch({ type: "load", project: withStory });
    setProjects(null);
    setPresetId(defaultPresetFor(withStory.settings).id);
  };
  const newProject = async () => {
    try {
      await switchProject(createEmptyProject());
      setNotice("Novo projeto criado. O anterior continua em Meus projetos.");
    } catch (e) {
      setNotice(error(e));
    }
  };
  const openFile = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024)
        throw new Error("O arquivo de edição deve ter no máximo 20 MB.");
      const p = await hydrate(validateProject(JSON.parse(await file.text())));
      p.id = crypto.randomUUID();
      await switchProject(ensureStory(p));
      setNotice("Cópia aberta. Reconecte os arquivos que estiverem ausentes.");
    } catch (e) {
      setNotice(error(e));
    }
  };
  /**
   * Fase 1 — "Adicionar texto" cria um beat de texto na última cena.
   * O clipe de texto é gerado pela história, como os demais.
   */
  const addText = () => {
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const ep = activeEpisode(s);
    const lastScene = ep.scenes[ep.scenes.length - 1];
    if (!lastScene) return;
    const clip: Clip = {
      id: crypto.randomUUID(),
      name: "Novo título",
      type: "text",
      start: 0,
      duration: 4,
      text: "Sua história",
      fontSize: 6,
    };
    const result = addBeat(s, lastScene.id, { kind: "texto", clip, text: "Sua história" });
    if (!result.beatId) return;
    edit((p) => applyStoryToProject(p, result.story));
    setSelected([clip.id]);
    setSelectedBeatId(result.beatId);
    setTime(beatStartTime(result.story, result.beatId) ?? 0);
  };
  /**
   * Fase 1 — importar SRT anexa cada legenda ao beat que ela cobre no
   * tempo (a legenda é fala real). Sem beat correspondente, vira um beat
   * de texto na última cena.
   */
  const importCaptions = async (file?: File) => {
    if (!file) return;
    try {
      const clips = parseSrt(await file.text());
      if (!clips.length)
        throw new Error("Não foram encontradas legendas SRT válidas.");
      let s = current.current.story ?? migrateLegacyProject(current.current);
      let attached = 0;
      for (const clip of clips) {
        const result = attachCaptionClip(s, clip);
        s = result.story;
        if (result.attached) attached++;
      }
      edit((p) => applyStoryToProject(p, s));
      setNotice(
        attached === clips.length
          ? `${clips.length} legenda(s) anexada(s) às falas dos beats.`
          : `${attached} de ${clips.length} legenda(s) anexada(s) às falas; o restante virou beat de texto.`,
      );
    } catch (e) {
      setNotice(error(e));
    }
  };
  const exportVideo = async () => {
    setPlaying(false);
    setProgress(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await enqueueSave(current.current);
      // Fase 1: o preset de exportação é real — o bitrate dele vai para o render.
      const result = await renderVideo(
        current.current,
        resolution,
        controller.signal,
        setProgress,
        {
          videoBitsPerSecond: activePreset.videoBitsPerSecond,
          audioBitsPerSecond: activePreset.audioBitsPerSecond,
        },
      );
      download(
        result.blob,
        `${safeName(project.name)}-${resolution}p.${result.extension}`,
      );
      setExportSummary({
        duration: projectDuration(current.current),
        format: result.extension.toUpperCase(),
        presetLabel: activePreset.label,
      });
      setNotice(`Vídeo ${result.extension.toUpperCase()} exportado.`);
      setExportOpen(false);
    } catch (e) {
      setNotice(error(e));
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };
  const copyCaption = async () => {
    if (!episode) return;
    const text = `${episode.caption ?? ""}\n${episode.hashtags ?? ""}`.trim();
    if (!text) {
      setNotice("Escreva a legenda na sessão Publicação antes de copiar.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Legenda copiada — cole no Instagram, TikTok ou YouTube Shorts.");
    } catch {
      setNotice("Não foi possível copiar. Selecione a legenda e copie manualmente.");
    }
  };
  const onAspect = (r: ProjectSettings["aspectRatio"]) => {
    edit((p) => ({
      ...p,
      settings: { ...p.settings, aspectRatio: r, ...projectPresets[r] },
    }));
    const next = defaultPresetFor({
      ...project.settings,
      aspectRatio: r,
      ...projectPresets[r],
    });
    setPresetId(next.id);
    setResolution(next.resolution);
  };
  const resizeTimeline = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const origin = e.clientY,
      old = timelineHeight;
    const move = (event: PointerEvent) => {
      setTimelineHeight(
        clamp(old + origin - event.clientY, 230, window.innerHeight * 0.65),
      );
    };
    const element = e.currentTarget;
    const stop = () => {
      element.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    element.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop, { once: true });
    window.addEventListener("pointercancel", stop, { once: true });
  };
  if (!loaded) return <div className="loading">Abrindo seu estúdio…</div>;
  return (
    <div
      className={`app-shell ${focus ? "focus" : ""} ${showTimeline ? "" : "timeline-hidden"}`}
      style={
        {
          "--timeline-height": `${timelineHeight}px`,
        } as React.CSSProperties
      }
    >
      <header className="topbar" inert={!!projects || exportOpen}>
        <div className="brand">
          <span className="brand-mark">K</span>
          <div>
            <strong>
              KIRO <em>Editor</em>
            </strong>
            <small>STUDIO · 0.5</small>
          </div>
        </div>
        <div className="project-name">
          <input
            aria-label="Nome do projeto"
            value={project.name}
            onFocus={begin}
            onBlur={end}
            onChange={(e) => edit((p) => ({ ...p, name: e.target.value }))}
          />
          <small className={saveState === "Falha ao salvar" ? "error" : ""}>
            {saveState}
          </small>
        </div>
        {episode && (
          <div className="episode-name">
            <input
              aria-label="Título do episódio"
              value={episode.title}
              onFocus={begin}
              onBlur={end}
              onChange={(e) => updateEpisodeFields({ title: e.target.value })}
            />
            <small>{formatDuration(episodeSeconds)}</small>
          </div>
        )}
        <label className="topbar-format">
          Formato
          <select
            aria-label="Formato do projeto"
            value={project.settings.aspectRatio}
            onChange={(e) =>
              onAspect(e.target.value as ProjectSettings["aspectRatio"])
            }
          >
            {ASPECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="top-actions">
          <button
            aria-pressed={drawer === "media"}
            onClick={() => setDrawer(drawer === "media" ? "none" : "media")}
          >
            <Film size={16} />
            <span>Mídia</span>
          </button>
          <button
            onClick={() => void newProject()}
            disabled={busy || exporting}
          >
            <Plus size={16} />
            <span>Novo</span>
          </button>
          <button
            onClick={() => {
              setPlaying(false);
              void enqueueSave(current.current)
                .then(listProjects)
                .then(setProjects)
                .catch((e) => setNotice(error(e)));
            }}
            disabled={busy || exporting}
          >
            <FolderOpen size={16} />
            <span>Projetos</span>
          </button>
          <button
            aria-label="Baixar cópia do projeto"
            title="Baixar cópia do projeto (Ctrl+S)"
            onClick={() => void manualSave()}
            disabled={busy || exporting}
          >
            <Save size={16} />
          </button>
          <button
            className="primary"
            onClick={() => {
              // Fase 1: vai para a Publicação (onde está o check) e abre o
              // diálogo de exportação — o mesmo comportamento do 0.5.
              setPlaying(false);
              setDrawer("none");
              setSession("publicacao");
              setExportOpen(true);
            }}
            disabled={busy || !projectDuration(project) || exporting}
          >
            <Download size={17} />
            <span>Exportar</span>
          </button>
        </div>
      </header>
      {story && (
        <SessionBar story={story} session={session} onSession={setSession} />
      )}
      <main className="stage-layout" inert={exportOpen || !!projects || busy}>
        <div className="stage-column">
          <Preview
            project={project}
            time={time}
            playing={playing}
            onTime={setTime}
            onPlaying={setPlaying}
            focus={focus}
            onFocus={() => setFocus(!focus)}
            selectedClip={locked ? undefined : selectedClip}
            onTransform={updateClip}
            onBegin={begin}
            onEnd={end}
            safeZone={safeZone}
            onToggleSafeZone={() => setSafeZone((v) => !v)}
            fill={selectedClip?.fit ?? "conter"}
            canFill={!!selectedClip && selectedClip.type === "video"}
            onToggleFill={() => {
              if (!selectedClip) return;
              updateClip({
                fit: selectedClip.fit === "preencher" ? "conter" : "preencher",
              });
            }}
          />
          <ClipAdjustments
            clip={selectedClip}
            locked={locked}
            onChange={updateClip}
            onBegin={begin}
            onEnd={end}
          />
        </div>
        <div className="session-column">
          {story && (
            <SessionsPanel
              story={story}
              session={session}
              onUpdateBeat={updateBeat}
              onUpdateScene={updateScene}
              onUpdateEpisode={updateEpisodeFields}
              onAddBeat={addBeatToScene}
              onAddScene={addSceneToEpisode}
              onSetHook={setHookBeat}
              onMoveBeat={moveBeatHandler}
              onMoveBeatToScene={moveBeatToSceneHandler}
              onCutBeat={cutBeat}
              onRestoreCut={restoreCutEntry}
              onSelectBeat={selectBeat}
              onGoToBeat={goToBeat}
              onOpenExport={() => {
                setPlaying(false);
                setExportOpen(true);
              }}
              presetId={activePreset.id}
              aspectRatio={project.settings.aspectRatio}
              onPresetChange={(id) => {
                const next = presetById(id);
                setPresetId(next.id);
                setResolution(next.resolution);
                updateEpisodeFields({ exportPresetId: next.id });
              }}
              recordingFormatLabel={
                format?.extension.toUpperCase() ?? "Indisponível"
              }
              exportSummary={exportSummary}
              onCopyCaption={() => void copyCaption()}
              selectedBeatId={selectedBeatId}
              onBegin={begin}
              onEnd={end}
            />
          )}
        </div>
      </main>
      <button
        className="timeline-toggle"
        aria-expanded={showTimeline}
        onClick={() => setShowTimeline((v) => !v)}
      >
        {showTimeline ? "Ocultar timeline" : "Ver timeline"}
      </button>
      <div
        className="timeline-resizer"
        role="separator"
        aria-label="Altura da timeline"
        aria-orientation="horizontal"
        onPointerDown={resizeTimeline}
      >
        <span />
      </div>
      <div className="timeline-region" inert={exportOpen || !!projects || busy}>
        <Timeline
          project={project}
          selected={selected}
          time={time}
          onSeek={setTime}
          onSelect={select}
          onMove={onTimelineMove}
          onBegin={begin}
          onEnd={end}
          onSplit={divide}
          onDelete={remove}
          onDuplicate={duplicate}
          onUndo={() => historyStep("undo")}
          onRedo={() => historyStep("redo")}
          canUndo={!!history.past.length}
          canRedo={!!history.future.length}
          onTrack={(id, patch) =>
            edit((p) => ({
              ...p,
              tracks: p.tracks.map((t) =>
                t.id === id ? { ...t, ...patch } : t,
              ),
            }))
          }
          onAddTrack={(type) => {
            if (current.current.story) {
              setNotice(
                "As trilhas são geradas pela história — adicione beats na sessão Escrita.",
              );
              return;
            }
            const id = crypto.randomUUID();
            edit((p) => ({
              ...p,
              tracks: [
                ...p.tracks,
                {
                  id,
                  name: `${type === "audio" ? "Áudio" : "Camada"} ${p.tracks.length + 1}`,
                  type,
                  clips: [],
                },
              ],
            }));
            setTargetTrack(id);
          }}
        />
      </div>
      <div
        className={`library-drawer ${drawer === "media" ? "open" : "closed"}`}
        inert={busy || !!projects || exportOpen}
      >
        <MediaLibrary
          tracks={project.tracks}
          targetTrack={targetTrack}
          onTargetTrack={setTargetTrack}
          assets={project.assets}
          onImport={importFiles}
          onAddToTimeline={add}
          onRelink={relink}
          busy={busy}
          onAddText={addText}
          onImportCaptions={importCaptions}
          hideTargetTrack={!!story}
        />
      </div>
      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button aria-label="Fechar aviso" onClick={() => setNotice("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {projects && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Meus projetos"
          >
            <div className="modal-heading">
              <h2>Meus projetos</h2>
              <button
                aria-label="Fechar projetos"
                onClick={() => setProjects(null)}
              >
                <X size={20} />
              </button>
            </div>
            <p>Projetos e mídias salvos neste navegador.</p>
            <label className="button">
              <FolderOpen size={16} />
              Abrir cópia .kiroproj.json
              <input
                aria-label="Abrir arquivo de projeto"
                hidden
                type="file"
                accept=".json"
                onChange={(e) => void openFile(e.target.files?.[0])}
              />
            </label>
            <div className="project-list">
              {projects.map((p) => (
                <button
                  key={p.id}
                  onClick={() =>
                    void getProject(p.id)
                      .then(switchProject)
                      .catch((e) => setNotice(error(e)))
                  }
                >
                  <strong>{p.name}</strong>
                  <small>
                    {p.tracks.reduce((n, t) => n + t.clips.length, 0)} clipes ·{" "}
                    {new Date(p.updatedAt).toLocaleString("pt-BR")}
                  </small>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
      {exportOpen && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Exportar vídeo"
          >
            <div className="modal-heading">
              <h2>Seu vídeo, pronto para sair</h2>
              <button
                aria-label="Fechar exportação"
                disabled={exporting}
                onClick={() => setExportOpen(false)}
              >
                <X size={20} />
              </button>
            </div>
            <p>A montagem completa, com textos, movimento e áudio.</p>
            <label>
              Preset de exportação
              <select
                aria-label="Preset de exportação"
                disabled={exporting}
                value={activePreset.id}
                onChange={(e) => {
                  const next = presetById(e.target.value);
                  setPresetId(next.id);
                  setResolution(next.resolution);
                }}
              >
                {visiblePresets.map((p) => (
                  <option
                    key={p.id}
                    value={p.id}
                    disabled={!canExportResolution(p.resolution)}
                  >
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="panel-tip">{activePreset.description}</p>
            <div className="export-specs">
              <span>
                Formato{" "}
                <strong>
                  {format?.extension.toUpperCase() ?? "Indisponível"}
                </strong>
              </span>
              <span>
                Saída{" "}
                <strong>
                  {activePreset.width} × {activePreset.height}
                </strong>
              </span>
              <span>
                Duração <strong>{projectDuration(project).toFixed(1)} s</strong>
              </span>
            </div>
            {!canExportResolution(activePreset.resolution) && (
              <p className="panel-tip">
                {proUpsellMessage("Exportação em 4K")}
              </p>
            )}
            <p className="panel-tip">
              Exportação local em tempo real. Mantenha esta aba visível e o
              dispositivo ativo até terminar. O formato depende do navegador
              {format
                ? ` — neste navegador: ${format.extension.toUpperCase()}`
                : ""}
              ; esta versão não faz conversão posterior para MP4.
            </p>
            {exporting ? (
              <>
                <progress
                  aria-label="Progresso da exportação"
                  max={100}
                  value={progress ?? 0}
                />
                <p>{Math.round(progress ?? 0)}% · Renderizando sua montagem</p>
                <button onClick={() => abort.current?.abort()}>
                  Cancelar exportação
                </button>
              </>
            ) : (
              <button
                className="primary"
                disabled={!format}
                onClick={() => void exportVideo()}
              >
                <Download size={17} />
                Gerar e baixar vídeo
              </button>
            )}
          </section>
        </div>
      )}
      {busy && (
        <div className="modal-backdrop">
          <div className="modal" role="status">
            <h2>Preparando arquivos…</h2>
            <p>Não feche a página enquanto os arquivos são armazenados.</p>
          </div>
        </div>
      )}
    </div>
  );
}
function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds.toFixed(0)} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}
function safeName(name: string) {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-|-$/g, "") || "kiro-editor"
  );
}
function error(e: unknown) {
  return e instanceof Error ? e.message : "Ocorreu um erro inesperado.";
}
