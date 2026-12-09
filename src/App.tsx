/**
 * KIRO Editor — estrutura v2 (2026-12-07): o editor trabalha por trás,
 * o card mostra o mínimo.
 *
 * Layout: tela cheia (100dvh, sem rolagem da página) → UM card por vez,
 * sem faixa superior nem cabeçalho de passo: só o card aparece, e cada
 * card só tem a informação da sua etapa — nada de excesso. A home é
 * mínima — só o logo, uma linha curta e UM botão para começar a edição;
 * os projetos existentes ficam num link discreto.
 *
 * Importação → Cortar silêncios → Dividir vídeo → Transições → Velocidade → Volume → Áudio → Legendas automáticas
 * → Modelos → Efeitos → Texto → Posição na tela → Inserir mídia → Camadas → Efeitos do vídeo → Exportação.
 * O vídeo importado já entra na montagem. Os cortes sugeridos são
 * apresentados em tela cheia para ouvir e aprovar antes de salvar.
 * A regra da prévia vale para todos os cards: a prévia é só o vídeo +
 * os controles de reprodução (play, voltar, tempo) — e o vídeo tem que
 * carregar e tocar; uma prévia que não carrega é bug, não estado válido
 * (se não carregar, a prévia diz por quê e o que fazer).
 *
 * A história continua sendo a fonte da edição. A timeline é gerada
 * internamente, sem um painel de trilhas. Só uma prévia monta por vez
 * para não disputar o decodificador no celular.
 */
import {
  Download,
  FolderOpen,
  Upload,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import MediaLibrary from "./components/MediaLibrary";
import Preview from "./components/Preview";
import { VideoTransitionPanel } from "./components/VideoTransitionPanel";
import { videoJoins, type VideoTransitionId } from "./editor/videoTransitions";
import { VideoSections, sectionLabel, sectionTime } from "./components/VideoSections";
import { canDivideVideo, divideVideo } from "./editor/videoSections";
import { VideoLooks } from "./components/VideoLooks";
import { CreatorAudio } from "./components/CreatorAudio";
import { InsertMediaCard, MediaLayersCard } from "./components/MediaLayers";
import type { MediaLayer } from "./editor/mediaLayers";
import type { AudioLayerKind } from "./editor/audioMix";
import { OverlayPositions } from "./components/OverlayPositions";
import SessionsPanel, {
  type DryCutPanelState,
  type TransitionMode,
} from "./components/SessionsPanel";
import { createEmptyProject } from "./editor/project";
import type { Clip, KiroProject, MediaAsset } from "./editor/types";
import { historyReducer } from "./editor/history";
import { assetUsage } from "./editor/assets";
import {
  activeEpisode,
  addBeat,
  allBeats,
  applyStoryToProject,
  beatStartTime,
  createEpisode,
  duplicateBeat,
  ensureImportTarget,
  episodeDuration,
  findBeat,
  findBeatByClip,
  migrateLegacyProject,
  removeBeat,
  restoreCut,
  splitBeat,
  updateBeatClip,
  updateEpisode,
  type Beat,
  type Episode,
  type Scene,
  type Story,
} from "./editor/story";
import {
  defaultPresetFor,
  presetsFor,
} from "./editor/exportPresets";
import { canExportResolution } from "./editor/plan";
import {
  changeSpeed,
  clamp,
  frameTime,
  parseSrt,
  projectDuration,
  removeClips,
  split,
} from "./editor/operations";
import {
  cleanProject,
  deleteMedia,
  download,
  getMediaBlob,
  getProject,
  hydrate,
  inspectFile,
  listProjects,
  loadLast,
  putMedia,
  saveProject,
  validateProject,
} from "./editor/storage";
import {
  analyzeVideoAudio,
  applyDryCut,
  DEFAULT_DRY_CUT_OPTIONS,
  proposeDryCutForBeat,
  proposeManualDryCut,
  selectDryCutRanges,
  speechSpansFromBeat,
  type SilenceCut,
  type DryCutOptions,
  type DryCutProposal,
} from "./editor/drycut";
import {
  applySpeed,
  applyVolumeLevel,
  episodeDurationAfterSpeed,
  volumeForClip,
  volumePercent,
  type VolumeLevel,
} from "./editor/ritmo";
import { recordingFormat, renderVideo } from "./editor/engine";
import { buildProjectBackup, openProjectBackup } from "./editor/backup";

import { SpeechPanel, TextPanel, type SpeechState } from "./components/TimedTextPanels";
import { captionBasis, captionCues, videoDuration } from "./editor/timedText";
import { CaptionEffects } from "./components/CaptionEffects";
import { CaptionModels } from "./components/CaptionModels";
import type { SpeechQuality } from "./editor/transcription";

const dryCutBasis = (beat: Beat) => JSON.stringify([
  beat.id, beat.clip.assetId, beat.clip.duration, beat.clip.sourceIn, beat.clip.sourceOut,
  beat.clip.speed, speechSpansFromBeat(beat),
]);
const cutTime = (seconds: number) => `${seconds.toFixed(2).replace(".", ",")} s`;
const lastAudioFrame = (p: KiroProject) => {
  const duration = videoDuration(p);
  return Math.max(0, duration - Math.min(duration, 1 / p.settings.fps));
};

/** Os passos do assistente — um card por vez, sempre nesta ordem. */
const WIZARD_STEPS = [
  { id: "importacao", label: "Importação" },
  { id: "corte-seco", label: "Cortar silêncios" },
  { id: "dividir", label: "Dividir vídeo" },
  { id: "transicoes", label: "Transições" },
  { id: "velocidade", label: "Velocidade" },
  { id: "volume", label: "Volume" },
  { id: "audio", label: "Áudio" },
  { id: "legendas", label: "Legendas automáticas" },
  { id: "modelos", label: "Modelos" },
  { id: "efeitos", label: "Efeitos de legenda" },
  { id: "texto", label: "Texto" },
  { id: "posicao", label: "Posição na tela" },
  { id: "inserir-midia", label: "Inserir mídia" },
  { id: "camadas", label: "Camadas" },
  { id: "visual", label: "Efeitos do vídeo" },
  { id: "publicacao", label: "Exportação" },
] as const;

// Existing keyboard shortcuts still target the same cards after adding Áudio.
const SHORTCUT_STEPS = [
  "publicacao", "corte-seco", "velocidade", "volume", "legendas", "modelos", "efeitos", "texto", "posicao", "visual",
] as const;
const stepIndex = (id: string) => WIZARD_STEPS.findIndex(step => step.id === id);

function resumeKey(p: KiroProject) {
  return `kiro-editor-step-v5:${p.id}:${p.story?.activeEpisodeId ?? "default"}`;
}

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
  const [notice, setNotice] = useState("");
  const [saveState, setSaveState] = useState<"saving" | "saved" | "error">("saved");
  const [projects, setProjects] = useState<KiroProject[] | null>(null),
    [progress, setProgress] = useState<number | null>(null);
  // Assistente: a tela inicial ou o card ativo.
  // A tela inicial é a Importação quando o projeto está vazio; com
  // conteúdo (assets ou beats), a landing — o teste e2e depende disso.
  const [screen, setScreen] = useState<"landing" | "wizard">("wizard"),
    [step, setStep] = useState(0);
  const [safeZone, setSafeZone] = useState(() =>
      typeof window === "undefined" ? false : window.innerWidth <= 768,
    ),
    [selectedBeatId, setSelectedBeatId] = useState<string | null>(null);
  // Estrutura v2 — corte seco: a análise roda por trás (o card mostra
  // só a pílula "Trabalhando…"), a proposta é mostrada antes de aplicar
  // e o vídeo cortado é apresentado em tela cheia para aprovar.
  const [dryCut, setDryCut] = useState<DryCutPanelState | null>(null),
    // A energia do áudio analisada (guardada para recalcular a proposta
    // quando o "Avançado" muda, sem decodificar de novo).
    [dryCutEnergy, setDryCutEnergy] = useState<{
      energy: number[];
      windowSeconds: number;
      beatId: string;
      assetId: string | undefined;
    } | null>(null),
    // A revisão em tela cheia: SÓ o vídeo + os controles de reprodução
    // + o botão de aprovar. Nada mais na tela enquanto assiste.
    [review, setReview] = useState<
      | null
      | {
          kind: "corte-seco" | "velocidade" | "volume" | "cortes" | "legendas" | "dividir" | "trecho" | "transicao" | "audio-position" | "audio-mix" | "camada";
          range?: { start: number; end: number };
          draftStory: Story | null;
          divisionProject?: KiroProject;
          sourceStory?: Story;
          actualCut?: { seconds: number; count: number };
          manual?: boolean;
        }
    >(null);
  const [sectionId, setSectionId] = useState("");
  const [transitionId, setTransitionId] = useState("");
  const [textSectionId, setTextSectionId] = useState("");
  const [visualSectionId, setVisualSectionId] = useState("");
  const [audioSectionId, setAudioSectionId] = useState("");
  const [audioStart, setAudioStart] = useState(0);
  const [mediaSectionId, setMediaSectionId] = useState("");
  const [mediaLayerId, setMediaLayerId] = useState("");
  const lastDivision = useRef<KiroProject | null>(null);
  const captionJob = useRef<AbortController | null>(null);
  const [speechState, setSpeechState] = useState<SpeechState | null>(null);
  const abort = useRef<AbortController | null>(null),
    dirty = useRef(false),
    ready = useRef(false),
    saveChain = useRef(Promise.resolve()),
    repairInput = useRef<HTMLInputElement>(null),
    repairAssetId = useRef<string | null>(null);
  const exporting = progress !== null;
  const selectedClip = project.tracks
    .flatMap((t) => t.clips)
    .find((c) => c.id === selected.at(-1));
  const locked = project.tracks.some(
    (t) => t.locked && t.clips.some((c) => c.id === selectedClip?.id),
  );
  const format = recordingFormat();
  const story = project.story;
  const episode = story ? activeEpisode(story) : null;
  const stepKey = resumeKey(project);
  useEffect(() => {
    if (!loaded || screen !== "wizard") return;
    try { localStorage.setItem(stepKey, WIZARD_STEPS[step].id); } catch { /* Storage can be unavailable. */ }
  }, [loaded, screen, step, stepKey]);
  // Quantos clipes da montagem usam cada asset — alimenta o botão de
  // excluir da biblioteca (0 = pode sair direto).
  const usageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of project.assets) {
      const usage = assetUsage(project, a.id);
      counts[a.id] = usage.clipIds.length;
    }
    return counts;
  }, [project]);
  const enqueueSave = useCallback((p: KiroProject) => {
    const next = saveChain.current.catch(() => {}).then(() => saveProject(p));
    saveChain.current = next;
    return next;
  }, []);
  useEffect(() => {
    let alive = true;
    void loadLast()
      .then((p) => {
        if (alive && p) {
          const withStory = ensureStory(p);
          dispatch({ type: "load", project: withStory });
          // Projeto com conteúdo abre na landing (escolher: importar um
          // vídeo novo ou editar); vazio vai direto para a Importação.
          if (
            withStory.assets.length > 0 ||
            (withStory.story && allBeats(withStory.story).length > 0)
          )
            setScreen("landing");
        }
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
    setSaveState("saving");
    const id = setTimeout(() => {
      void enqueueSave(project)
        .then(() => {
          if (current.current === project) {
            dirty.current = false;
            setSaveState("saved");
          }
        })
        .catch((e: Error) => {
          if (current.current !== project) return;
          setSaveState("error");
          setNotice(
            `Armazenamento indisponível ou cheio. Baixe uma cópia do projeto. ${e.message}`,
          );
        });
    }, 180);
    return () => clearTimeout(id);
  }, [project, loaded, enqueueSave]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current || abort.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const flush = () => {
      if (ready.current && dirty.current) void enqueueSave(current.current).catch(() => {});
    };
    const hidden = () => { if (document.hidden) flush(); };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [enqueueSave]);
  const edit = (fn: (p: KiroProject) => KiroProject) => {
    const next = fn(current.current);
    if (next === current.current) return;
    const stamped = { ...next, updatedAt: new Date().toISOString() };
    current.current = stamped;
    dirty.current = true;
    setSaveState("saving");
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
    edit((p) => {
      if (!p.story) return p;
      const assetId = p.story.cutLog.find((cut) => cut.id === cutId)?.beat.clip.assetId;
      const story = restoreCut(p.story, cutId);
      if (story === p.story) return p;
      const next = applyStoryToProject(p, story);
      return { ...next, assets: next.assets.map((a) => a.id === assetId ? { ...a, archived: false } : a) };
    });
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
  const begin = () => dispatch({ type: "begin" }),
    end = () => dispatch({ type: "end" });
  /**
   * Fase 1 — ajuste do clipe escreve de volta no beat (transformação,
   * volume, velocidade, fades). A legenda é derivada do beat: editar o
   * texto de um clipe de legenda muda a legenda do beat no passo Legendas.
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
        "A legenda nasce do beat — edite no passo Legendas.",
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
  const manualSave = async () => {
    try {
      await enqueueSave(current.current);
      dirty.current = false;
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

  const backupCurrentProject = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const p = current.current;
      const backup = await buildProjectBackup(p);
      download(backup, `${safeName(p.name)}.kiroproj`);
      setNotice("Cópia completa baixada, com edição e mídias. Guarde o arquivo para abrir em outro navegador.");
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  };
  // Assistente — navegação entre os passos.
  const cancelSpeech = () => {
    captionJob.current?.abort();
    captionJob.current = null;
    setSpeechState(null);
  };
  const goStep = (n: number) => {
    if (WIZARD_STEPS[n]?.id !== "legendas" && captionJob.current) cancelSpeech();
    setScreen("wizard");
    setStep(Math.max(0, Math.min(WIZARD_STEPS.length - 1, n)));
  };
  const goHome = () => {
    if (captionJob.current) cancelSpeech();
    setScreen("landing");
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (exporting || busy || !loaded || projects) return;
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable="true"]'))
        return;
      if (review || manualCut) {
        if (e.key === "Escape") {
          e.preventDefault();
          setPlaying(false);
          if (review) {
            setReview(null);
            if (manualCut) setTime(manualCut.resumeAt);
          } else setManualCut(null);
        }
        return;
      }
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
      } else if (/^[0-9]$/.test(e.key)) {
        // 1–9 percorrem os cards de edição; 0 abre Exportação.
        e.preventDefault();
        goStep(stepIndex(SHORTCUT_STEPS[Number(e.key)]));
      } else if (e.key === "Enter" && !target.closest("button")) {
        // Enter avança um passo no assistente (nunca com a revisão aberta).
        if (screen === "wizard" && !review) {
          e.preventDefault();
          goStep(step + 1);
        }
      } else if (e.key === "Escape") {
        // Esc fecha a revisão primeiro; depois volta um passo; no
        // primeiro passo, volta para o Início.
        if (screen === "wizard") {
          e.preventDefault();
          if (step > 0) goStep(step - 1);
          else goHome();
        }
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
   * Regressão 2026-12-07 (auto-import): devolve se o vídeo ENTROU na
   * montagem. Antes, sem cena no episódio ativo, o add desistia em
   * silêncio (`if (!lastScene) return`) e o `importFiles` anunciava
   * "já na montagem" sem nada na timeline — o usuário ficava sem
   * conseguir editar e sem nenhum botão para incluir o vídeo. Agora o
   * destino é garantido por `ensureImportTarget` e o clipe é conferido
   * nas trilhas depois do edit: sem clipe na montagem, é falha — e quem
   * importa vê a falha no aviso em vez de um sucesso mentiroso.
   */
  const add = (asset: MediaAsset): boolean => {
    const type = asset.type === "audio" ? "audio" : "video",
      id = crypto.randomUUID();
    const duration = asset.type === "image" ? 4 : asset.duration!;
    const base = current.current.story ?? migrateLegacyProject(current.current);
    const { story: withTarget, sceneId } = ensureImportTarget(base);
    const clip: Clip = {
      id,
      assetId: asset.id,
      name: asset.name,
      type,
      start: 0,
      duration,
      sourceIn: 0,
      sourceOut: duration,
      volume: volumeForClip(type, activeEpisode(withTarget).volumeLevel),
      speed: 1,
    };
    const kind =
      asset.type === "audio" ? "musica" : asset.type === "image" ? "reacao" : "fala";
    const result = addBeat(withTarget, sceneId, {
      kind,
      clip,
      text: asset.type === "audio" ? asset.name : "",
    });
    if (!result.beatId) return false;
    edit((p) => applyStoryToProject(p, result.story));
    const landed = current.current.tracks.some((t) =>
      t.clips.some((c) => c.id === id),
    );
    if (!landed) return false;
    const start = beatStartTime(result.story, result.beatId) ?? 0;
    setSelected([id]);
    setSelectedBeatId(result.beatId);
    setTime(start);
    return true;
  };
  const importFiles = async (files: FileList | null) => {
    if (!files?.length || busy) return;
    setBusy(true);
    setPlaying(false);
    const added: MediaAsset[] = [];
    const failures: string[] = [];
    try {
      for (const file of Array.from(files)) {
        let id: string | undefined;
        try {
          const info = await inspectFile(file);
          const assetId = id = crypto.randomUUID();
          const path = await putMedia(assetId, file);
          const saved = await getMediaBlob(assetId);
          if (!saved || saved.size !== file.size || saved.size === 0)
            throw new Error(`"${file.name}" não foi salvo por inteiro neste navegador.`);
          const asset = { ...info, id: assetId, path };
          edit((p) => ({ ...p, assets: [...p.assets, asset] }));
          if (!add(asset)) throw new Error(`"${file.name}" não entrou na montagem.`);
          added.push(asset);
        } catch (e) {
          failures.push(error(e));
          if (id) {
            // Preserve a blob already referenced by an edit, even on an unexpected error.
            const failedId = id;
            if (!assetUsage(current.current, failedId).clipIds.length) {
              edit((p) => p.assets.some((a) => a.id === failedId)
                ? { ...p, assets: p.assets.filter((a) => a.id !== failedId) }
                : p);
              await deleteMedia(failedId).catch(() => {});
            }
          }
        }
      }
      if (added.length) {
        setDryCut(null);
        setDryCutEnergy(null);
        dryCutRun.current = null;
        setScreen("wizard");
        setStep(1);
      }
      const parts: string[] = [];
      if (added.length === 1)
        parts.push(`"${added[0].name}" importado e já na montagem — vamos tirar os silêncios.`);
      else if (added.length > 1)
        parts.push(`${added.length} arquivos importados e já na montagem — vamos tirar os silêncios.`);
      if (failures.length)
        parts.push(`Não foi possível importar ${failures.length} arquivo(s): ${failures.join(" ")}`);
      parts.push(...new Set(added.flatMap((a) => a.warning ? [a.warning] : [])));
      setNotice(parts.join(" "));
    } finally {
      setBusy(false);
    }
    void navigator.storage?.persist?.().catch(() => {});
  };
  const importAudioLayer = async (file: File, kind: AudioLayerKind) => {
    const initial = current.current;
    if (!initial.story || videoDuration(initial) <= 0) throw new Error("Importe um vídeo primeiro.");
    const initialEpisodeId = initial.story.activeEpisodeId;
    const id = crypto.randomUUID();
    const info = await inspectFile(file);
    if (info.type !== "audio" || !info.duration) throw new Error("Escolha um arquivo de áudio compatível.");
    const duration = info.duration;
    try {
      const path = await putMedia(id, file);
      const saved = await getMediaBlob(id);
      if (!saved?.size || saved.size !== file.size) throw new Error("Não foi possível salvar o áudio por inteiro.");
      const p = current.current, s = p.story;
      if (p.id !== initial.id || !s || s.activeEpisodeId !== initialEpisodeId || videoDuration(p) <= 0)
        throw new Error("O projeto mudou. Escolha o ponto e tente inserir novamente.");
      const ep = activeEpisode(s);
      const start = clamp(audioStart, 0, lastAudioFrame(p));
      const layer = { id: crypto.randomUUID(), assetId: id, name: info.name.replace(/\.[^.]+$/, ""), kind, start, duration };
      const nextStory = updateEpisode(s, ep.id, { audioLayers: [...(ep.audioLayers ?? []), layer] });
      edit(p => applyStoryToProject({ ...p, assets: [...p.assets, { ...info, id, path }] }, nextStory));
      void navigator.storage?.persist?.().catch(() => {});
    } catch (e) {
      await deleteMedia(id).catch(() => {});
      throw e;
    }
  };
  const importMediaLayer = async (file: File) => {
    const initial = current.current;
    if (!initial.story || videoDuration(initial) <= 0) throw new Error("Importe um vídeo primeiro.");
    const initialEpisodeId = initial.story.activeEpisodeId;
    const section = mediaSectionId || undefined;
    const id = crypto.randomUUID();
    const info = await inspectFile(file);
    const kind = info.type;
    if (kind !== "image" && kind !== "video") throw new Error("Escolha uma foto ou um vídeo.");
    if (kind === "video" && !info.duration) throw new Error("O vídeo não tem duração válida.");
    try {
      const path = await putMedia(id, file);
      const saved = await getMediaBlob(id);
      if (!saved?.size || saved.size !== file.size) throw new Error("Não foi possível salvar a mídia por inteiro.");
      const p = current.current, s = p.story;
      if (p.id !== initial.id || !s || s.activeEpisodeId !== initialEpisodeId || videoDuration(p) <= 0)
        throw new Error("O projeto mudou. Escolha o trecho e tente inserir novamente.");
      if (section && !p.tracks.some(t => t.type === "video" && t.clips.some(c => c.id === section)))
        throw new Error("Esse trecho mudou. Escolha onde a mídia deve aparecer.");
      const ep = activeEpisode(s);
      const layer: MediaLayer = { id: crypto.randomUUID(), assetId: id,
        name: info.name.replace(/\.[^.]+$/, ""), kind, sectionId: section, mediaDuration: info.duration,
        x: 0, y: 24, scale: .5 };
      const nextStory = updateEpisode(s, ep.id, { mediaLayers: [...(ep.mediaLayers ?? []), layer] });
      edit(p => applyStoryToProject({ ...p, assets: [...p.assets, { ...info, id, path }] }, nextStory));
      setMediaLayerId(layer.id);
      void navigator.storage?.persist?.().catch(() => {});
    } catch (e) {
      await deleteMedia(id).catch(() => {});
      throw e;
    }
  };
  const changeMediaLayers = (fn: (layers: MediaLayer[]) => MediaLayer[]) => {
    editStory(s => {
      const ep = activeEpisode(s);
      return updateEpisode(s, ep.id, { mediaLayers: fn(ep.mediaLayers ?? []) });
    });
  };
  const archiveAsset = (asset: MediaAsset, removeFromTimeline: boolean) => {
    const p = current.current;
    const usage = assetUsage(p, asset.id);
    if ((usage.clipIds.length || usage.beatIds.length) && !removeFromTimeline) return;
    const warnings: string[] = [];
    let next = p;
    if (p.story && usage.beatIds.length) {
      let story = p.story;
      for (const beatId of usage.beatIds) {
        const result = removeBeat(story, beatId, {
          confirmRequired: true,
          confirmHook: true,
          reason: "Mídia arquivada",
        });
        if (!result.removed) return;
        story = result.story;
        warnings.push(...result.warnings);
      }
      next = applyStoryToProject(p, story);
    } else if (usage.clipIds.length) {
      next = removeClips(p, usage.clipIds, false);
    }
    if (next.story?.episodes.some(ep => ep.audioLayers?.some(layer => layer.assetId === asset.id)
        || ep.mediaLayers?.some(layer => layer.assetId === asset.id))) {
      const story = {
        ...next.story,
        episodes: next.story.episodes.map(ep => ({
          ...ep, audioLayers: ep.audioLayers?.filter(layer => layer.assetId !== asset.id),
          mediaLayers: ep.mediaLayers?.filter(layer => layer.assetId !== asset.id),
        })),
      };
      next = applyStoryToProject(next, story);
    }
    // The original must still exist after reloading to make cut restoration real.
    edit(() => ({
      ...next,
      assets: next.assets.map((a) => a.id === asset.id ? { ...a, archived: true } : a),
    }));
    setSelected([]);
    setSelectedBeatId(null);
    setNotice(`"${asset.name}" arquivado. O original ficou salvo neste navegador.` +
      (warnings.length ? ` ${warnings.join(" ")}` : ""));
  };
  const unarchiveAsset = (id: string) => {
    edit((p) => ({ ...p, assets: p.assets.map((a) => a.id === id ? { ...a, archived: false } : a) }));
    setNotice("Arquivo voltou à biblioteca. A montagem não foi alterada.");
  };
  const relink = async (id: string, file: File) => {
    setBusy(true);
    try {
      const p = current.current;
      const old = p.assets.find((a) => a.id === id);
      if (!old) throw new Error("Este arquivo não pertence ao projeto aberto.");
      const info = await inspectFile(file);
      if (info.type !== old.type)
        throw new Error("Escolha um arquivo do mesmo tipo.");
      const used = [
        ...p.tracks.flatMap((t) => t.clips),
        ...(p.story?.episodes.flatMap((ep) => ep.scenes.flatMap((sc) => sc.beats.map((b) => b.clip))) ?? []),
        ...(p.story?.cutLog.filter((c) => !c.restored).map((c) => c.beat.clip) ?? []),
      ];
      const required = Math.max(
        used.filter((c) => c.assetId === id).reduce(
          (n, c) => Math.max(n, (c.sourceIn ?? 0) + c.duration * (c.speed ?? 1)), 0,
        ),
        ...(p.story?.episodes.flatMap(ep => [
          ...(ep.audioLayers ?? []).filter(c => c.assetId === id).map(c => c.duration),
          ...(ep.mediaLayers ?? []).filter(c => c.assetId === id).map(c => c.mediaDuration ?? 0),
        ]) ?? []),
      );
      if (info.duration !== undefined && info.duration + 0.01 < required)
        throw new Error(
          "O arquivo é mais curto que os trechos usados na edição.",
        );
      if (current.current.id !== p.id) throw new Error("Abra o projeto original para reconectar a mídia.");
      const path = await putMedia(id, file);
      setDryCut(null);
      setDryCutEnergy(null);
      dryCutRun.current = null;
      setReview((r) => r?.kind === "corte-seco" ? null : r);
      edit((p) => ({
        ...p,
        assets: p.assets.map((a) =>
          a.id === id ? { ...a, ...info, warning: info.warning, path } : a,
        ),
      }));
      setNotice("Mídia reconectada. Seus cortes e legendas foram preservados.");
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  };
  const switchProject = async (p: KiroProject) => {
    setAudioStart(0); setAudioSectionId(""); setMediaSectionId(""); setMediaLayerId("");
    setSectionId(""); setTextSectionId(""); setVisualSectionId(""); setTransitionId("");
    cancelSpeech();
    await enqueueSave(current.current);
    setPlaying(false);
    setTime(0);
    setSelected([]);
    setSelectedBeatId(null);
    setDryCut(null);
    dryCutRun.current = null;
    const withStory = ensureStory(p);
    current.current = withStory;
    dispatch({ type: "load", project: withStory });
    setProjects(null);
    const beats = withStory.story ? allBeats(withStory.story).length : 0;
    let destination = beats ? 1 : 0;
    if (beats) {
      try {
        const saved = localStorage.getItem(resumeKey(withStory));
        const v4 = saved === null ? localStorage.getItem(resumeKey(withStory).replace("-v5:", "-v4:")) : null;
        const v3 = saved === null && v4 === null ? localStorage.getItem(resumeKey(withStory).replace("-v5:", "-v3:")) : null;
        const legacy = saved === null && v4 === null && v3 === null ? localStorage.getItem(resumeKey(withStory).replace("-v5:", ":")) : null;
        const previous = legacy === null ? Number.NaN : Number(legacy);
        const oldV3 = Number(v3);
        const oldV4 = Number(v4);
        const n = saved !== null ? stepIndex(saved)
          : v4 !== null ? oldV4 === 7 ? 10 : oldV4 >= 6 ? oldV4 + 1 : oldV4
            : v3 !== null ? oldV3 === 6 ? 10 : oldV3 >= 5 ? oldV3 + 2 : oldV3
              : previous === 5 ? 4 : previous === 6 ? 10 : previous;
        const withAudio = n >= 4 ? n + 3 : n >= 2 ? n + 2 : n;
        const migrated = saved !== null ? n : withAudio >= 12 ? withAudio + 2 : withAudio;
        if (Number.isInteger(migrated) && migrated >= 0 && migrated < WIZARD_STEPS.length) destination = migrated;
      } catch { /* The safe fallback starts with Corte seco. */ }
    }
    setScreen("wizard");
    setStep(destination);
  };
  /** Landing → "Importar vídeo": cria um episódio novo e abre a Importação. */
  const newEpisode = () => {
    setAudioStart(0); setAudioSectionId(""); setMediaSectionId(""); setMediaLayerId("");
    setSectionId(""); setTextSectionId(""); setVisualSectionId(""); setTransitionId("");
    const s = current.current.story ?? migrateLegacyProject(current.current);
    const ep = createEpisode(`Episódio ${s.episodes.length + 1}`);
    ep.scenes[0].episodeId = ep.id;
    editStory((prev) => ({
      ...prev,
      episodes: [...prev.episodes, ep],
      activeEpisodeId: ep.id,
    }));
    setSelected([]);
    setSelectedBeatId(null);
    setTime(0);
    setPlaying(false);
    setDryCut(null);
    dryCutRun.current = null;
    setScreen("wizard");
    setStep(0);
    setNotice("Novo episódio criado. Importe o vídeo para começar.");
  };
  /** Landing → "Editar vídeo": abre a lista de projetos como um card. */
  const openProjects = () => {
    setPlaying(false);
    void enqueueSave(current.current)
      .then(listProjects)
      .then(setProjects)
      .catch((e) => setNotice(error(e)));
  };
  const openFile = async (file?: File) => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const complete = file.name.toLowerCase().endsWith(".kiroproj");
      if (!complete && file.size > 20 * 1024 * 1024)
        throw new Error("O arquivo de edição deve ter no máximo 20 MB.");
      const p = complete
        ? await openProjectBackup(file)
        : await hydrate(validateProject(JSON.parse(await file.text())));
      if (!complete) p.id = crypto.randomUUID();
      await switchProject(ensureStory(p));
      await enqueueSave(current.current);
      setNotice(complete
        ? "Cópia completa aberta com as mídias e sem alterar o projeto original."
        : "Cópia aberta. Reconecte os arquivos que estiverem ausentes.");
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  };
  const importCaptions = async (file: File) => {
    cancelSpeech();
    const projectAtStart = current.current;
    if (!projectAtStart.story) return;
    const ep = activeEpisode(projectAtStart.story);
    try {
      const duration = videoDuration(projectAtStart);
      if (file.size > 2 * 1024 * 1024) throw new Error("O arquivo de legendas deve ter até 2 MB.");
      const clips = parseSrt(await file.text()).sort((a, b) => a.start - b.start);
      const cues = captionCues(clips.map(c => ({ timestamp: [c.start, c.start + c.duration], text: c.text ?? "" })), duration);
      if (!cues.length) throw new Error("O arquivo não tem legendas no intervalo deste vídeo.");
      if (current.current.id !== projectAtStart.id || !current.current.story ||
        activeEpisode(current.current.story).id !== ep.id ||
        captionBasis(activeEpisode(current.current.story)) !== captionBasis(ep)) return;
      updateEpisodeFields({ speechCaptions: { basis: captionBasis(ep), cues, kind: "srt" } });
      setSpeechState({ status: "result", message: `${cues.length} legenda(s) importada(s). Confira na prévia.` });
    } catch (e) { setSpeechState({ status: "result", message: error(e) }); }
  };
  const generateSpeechCaptions = async (quality: SpeechQuality) => {
    if (captionJob.current) return;
    const snapshot = current.current;
    if (!snapshot.story) return;
    const ep = activeEpisode(snapshot.story);
    const basis = captionBasis(ep);
    const controller = new AbortController();
    captionJob.current = controller;
    setSpeechState({ status: "reading", quality });
    try {
      const { montageSpeech, recognizeSpeech } = await import("./editor/transcription");
      const pcm = await montageSpeech(snapshot, controller.signal);
      const chunks = pcm ? await recognizeSpeech(pcm, controller.signal, status => setSpeechState({ status, quality }), quality) : [];
      const live = current.current.story && activeEpisode(current.current.story);
      if (controller.signal.aborted || current.current.id !== snapshot.id || !live || live.id !== ep.id) return;
      if (captionBasis(live) !== basis) throw new Error("A montagem mudou. Gere as legendas novamente.");
      const cues = captionCues(chunks, videoDuration(snapshot));
      if (!cues.length) {
        setSpeechState({ status: "result", message: "Não encontrei falas para legendar. Nada foi alterado." });
        return;
      }
      updateEpisodeFields({ speechCaptions: { basis, cues, kind: "auto" } });
      setSpeechState({ status: "result", message: `${cues.length} legenda(s) criada(s). Revise o texto antes de exportar.` });
    } catch (e) {
      if (!controller.signal.aborted) setSpeechState({ status: "result", message: error(e) });
    } finally {
      if (captionJob.current === controller) captionJob.current = null;
    }
  };
  /**
   * Estrutura v2 — corte seco: a análise roda por trás quando o passo
   * abre (o card mostra só a pílula "Trabalhando…"); a proposta é
   * mostrada antes de aplicar e o vídeo cortado é apresentado em tela
   * cheia para aprovar. O corte seco vale para o primeiro beat de vídeo
   * do episódio (o vídeo importado).
   */
  const dryCutRun = useRef<string | null>(null);
  const [manualCut, setManualCut] = useState<{
    story: Story;
    beat: Beat;
    offset: number;
    resumeAt: number;
    adding: boolean;
    start: number | null;
    ranges: SilenceCut[];
    error?: string;
  } | null>(null);
  const [excludedCuts, setExcludedCuts] = useState<number[]>([]);
  const setAnalysisProposal = (beat: Beat, proposal: DryCutProposal, options: DryCutOptions) => {
    setExcludedCuts([]);
    setDryCut({
      status: proposal.cuts.length ? "proposed" : "no-cuts",
      proposal: proposal.cuts.length ? proposal : undefined,
      basis: dryCutBasis(beat),
      options,
    });
  };
  const firstVideoBeat = (): Beat | null => {
    const s = current.current.story;
    if (!s) return null;
    return (
      allBeats(s).find(
        (b) => b.clip.type === "video" && b.clip.assetId,
      ) ?? null
    );
  };
  useEffect(() => {
    if (screen !== "wizard" || step !== 1 || dryCut || !story) return;
    const beat = firstVideoBeat();
    if (!beat || dryCutRun.current === beat.id) return;
    const episode = activeEpisode(story);
    if (episode.dryCut?.applied) {
      const actual = episode.dryCut;
      const newDuration = episodeDuration(story);
      setDryCut({
        status: "applied", options: DEFAULT_DRY_CUT_OPTIONS,
        proposal: { beatId: beat.id, cuts: [], originalDuration: newDuration + actual.removedSeconds,
          newDuration, removedSeconds: actual.removedSeconds, silenceCount: actual.silenceCount },
      });
      return;
    }
    dryCutRun.current = beat.id;
    setDryCut({ status: "working", options: DEFAULT_DRY_CUT_OPTIONS });
    // Sem flag `alive` de limpeza: o efeito re-roda a cada edição da
    // história, e a limpeza mataria a análise em curso (o setDryCut de
    // "working" já re-renderiza e dispararia a limpeza). A guarda é o
    // próprio dryCutRun: um resultado atrasado de outro vídeo é descartado.
    void (async () => {
      try {
        const blob = await getMediaBlob(beat.clip.assetId!);
        if (!blob || blob.size === 0)
          throw new Error(
            "O arquivo do vídeo não está salvo neste navegador — importe de novo.",
          );
        const analysis = await analyzeVideoAudio(blob);
        if (dryCutRun.current !== beat.id) return;
        const active = firstVideoBeat();
        if (!active || active.id !== beat.id || active.clip.assetId !== beat.clip.assetId) {
          dryCutRun.current = null;
          setDryCut(null);
          return;
        }
        const proposal = proposeDryCutForBeat(active, analysis.energy, analysis.windowSeconds);
        setDryCutEnergy({
          energy: analysis.energy,
          windowSeconds: analysis.windowSeconds,
          beatId: beat.id, assetId: beat.clip.assetId,
        });
        setAnalysisProposal(active, proposal, DEFAULT_DRY_CUT_OPTIONS);
      } catch (e) {
        if (dryCutRun.current !== beat.id) return;
        setDryCut({
          status: "error",
          error:
            e instanceof Error
              ? e.message
              : "Não foi possível analisar o áudio — siga sem o corte seco.",
          options: DEFAULT_DRY_CUT_OPTIONS,
        });
      }
    })();
  }, [screen, step, dryCut, story]);
  // Moving through the wizard can change speed, trim bounds or captions.
  // Never reuse timestamps computed for a different state of the clip.
  useEffect(() => {
    if (screen !== "wizard" || step !== 1 || !dryCut?.basis || !dryCutEnergy) return;
    const beat = firstVideoBeat();
    if (beat && dryCutBasis(beat) === dryCut.basis) return;
    if (!beat || beat.id !== dryCutEnergy.beatId || beat.clip.assetId !== dryCutEnergy.assetId) {
      dryCutRun.current = null;
      setDryCutEnergy(null);
      setDryCut(null);
      return;
    }
    setAnalysisProposal(beat, proposeDryCutForBeat(beat, dryCutEnergy.energy, dryCutEnergy.windowSeconds, dryCut.options), dryCut.options);
  }, [screen, step, story, dryCut, dryCutEnergy]);
  /** Optar por não cortar os silêncios e seguir para Velocidade. */
  const skipDryCut = () => {
    updateEpisodeFields({
      dryCut: {
        applied: false,
        removedSeconds: 0,
        silenceCount: 0,
        at: new Date().toISOString(),
      },
    });
    setDryCut((d) => d?.status === "proposed" ? { ...d, status: "skipped" } : d);
    setManualCut(null);
    setReview(null);
    goStep(2);
  };
  const reviewSilenceCuts = (s: Story, proposal: DryCutProposal): boolean => {
    if (!proposal.cuts.length || proposal.removedSeconds <= 0) return false;
    const result = applyDryCut(s, proposal);
    const seconds = episodeDuration(s) - episodeDuration(result.story);
    if (result.applied.length !== proposal.cuts.length || seconds <= 0) return false;
    setNotice("");
    setTime(0);
    setPlaying(false);
    setReview({
      kind: "corte-seco", draftStory: result.story, sourceStory: s,
      actualCut: { count: result.applied.length, seconds }, manual: proposal.manual,
    });
    return true;
  };
  const openDryCutReview = () => {
    const s = current.current.story;
    const proposal = dryCut?.proposal;
    const beat = s && proposal ? findBeat(s, proposal.beatId)?.beat : null;
    if (!s || !proposal?.cuts.length || !beat || dryCut?.status === "applied" || dryCut?.basis !== dryCutBasis(beat)) return;
    const chosen = proposal.cuts.filter((_, index) => !excludedCuts.includes(index));
    if (!chosen.length) return;
    if (!reviewSilenceCuts(s, selectDryCutRanges(proposal, chosen, beat.clip.speed ?? 1))) {
      setDryCut({ status: "error", options: dryCut?.options ?? DEFAULT_DRY_CUT_OPTIONS, error: "Não consegui montar a prévia desses cortes. Nada foi alterado. Você pode marcar os trechos manualmente." });
    }
  };
  const openManualCut = () => {
    const s = current.current.story;
    const beat = firstVideoBeat();
    if (!s || !beat) return;
    const offset = beatStartTime(s, beat.id) ?? 0;
    setTime(offset);
    setPlaying(false);
    setNotice("");
    setManualCut({ story: s, beat, offset, resumeAt: offset, adding: true, start: null, ranges: [] });
  };
  const markManualCut = (end: boolean) => {
    if (!manualCut?.adding) return;
    setPlaying(false);
    const mark = Math.round((time - manualCut.offset) * 100) / 100;
    if (!end) {
      setManualCut({ ...manualCut, start: mark, error: undefined });
      return;
    }
    if (manualCut.start === null) return;
    const ranges = [...manualCut.ranges, { start: manualCut.start, end: mark }].sort((a, b) => a.start - b.start);
    try {
      proposeManualDryCut(manualCut.beat, ranges);
      setManualCut({ ...manualCut, ranges, adding: false, start: null, error: undefined });
    } catch (e) {
      setManualCut({ ...manualCut, error: e instanceof Error ? e.message : "Não consegui marcar o trecho." });
    }
  };
  const reviewManualCut = () => {
    if (!manualCut || !manualCut.ranges.length || manualCut.start !== null) return;
    try {
      if (current.current.story !== manualCut.story)
        throw new Error("A montagem mudou. Volte e marque os trechos de novo.");
      const proposal = proposeManualDryCut(manualCut.beat, manualCut.ranges);
      if (!reviewSilenceCuts(manualCut.story, proposal))
        throw new Error("Não consegui montar a prévia. Nada foi alterado.");
      setManualCut({ ...manualCut, resumeAt: time });
    } catch (e) {
      setManualCut({ ...manualCut, error: e instanceof Error ? e.message : "Nada foi alterado." });
    }
  };
  /** Abrir a revisão em tela cheia do vídeo como está agora. */
  const openReview = (
    kind: "velocidade" | "volume" | "cortes" | "legendas",
    at = 0,
  ) => {
    setNotice("");
    setTime(at);
    setPlaying(false);
    setReview({ kind, draftStory: null });
  };
  /** Aprovar o que a revisão mostrou e avançar um passo. */
  const confirmReview = () => {
    if (!review) return;
    if (review.kind === "corte-seco" && review.draftStory) {
      if (!review.actualCut?.count || review.actualCut.seconds <= 0 || current.current.story !== review.sourceStory) {
        setReview(null);
        setPlaying(false);
        setNotice("A montagem mudou. Reveja a proposta antes de aprovar.");
        return;
      }
      const draft = review.draftStory;
      const actual = review.actualCut;
      const episodeId = draft.activeEpisodeId;
      edit((p) => applyStoryToProject(p, {
        ...draft,
        episodes: draft.episodes.map((ep) => ep.id === episodeId ? {
          ...ep, dryCut: {
            applied: Boolean(actual?.count), removedSeconds: actual?.seconds ?? 0,
            silenceCount: actual?.count ?? 0, at: new Date().toISOString(),
          }
        } : ep)
      }));
      const newDuration = episodeDuration(draft);
      if (actual) setDryCut({
        status: "applied", options: dryCut?.options ?? DEFAULT_DRY_CUT_OPTIONS,
        proposal: { beatId: "", cuts: [], originalDuration: newDuration + actual.seconds,
          newDuration, removedSeconds: actual.seconds, silenceCount: actual.count, manual: review.manual },
      });
      setManualCut(null);
    }
    setReview(null);
    setPlaying(false);
    setTime(0);
    goStep(step + 1);
  };
  /** Desfazer o corte seco aplicado (restaura os silêncios). */
  const undoDryCut = () => {
    const s = current.current.story;
    if (!s) return;
    let next = s;
    const sceneIds = new Set(activeEpisode(s).scenes.map((sc) => sc.id));
    for (const rec of s.cutLog.filter(
      (c) => sceneIds.has(c.sceneId) && !c.restored && c.reason?.startsWith("Corte seco:"),
    ).reverse())
      next = restoreCut(next, rec.id);
    edit((p) => applyStoryToProject(p, next));
    updateEpisodeFields({ dryCut: null });
    dryCutRun.current = null;
    setDryCutEnergy(null);
    setDryCut(null);
  };
  /** Recalcular a proposta com as opções do "Avançado". */
  const reproposeDryCut = (opts: DryCutOptions) => {
    const s = current.current.story;
    const energy = dryCutEnergy;
    if (!s || !energy) return;
    const beat = findBeat(s, energy.beatId)?.beat;
    if (!beat || beat.clip.assetId !== energy.assetId) return;
    const proposal = proposeDryCutForBeat(beat, energy.energy, energy.windowSeconds, opts);
    setAnalysisProposal(beat, proposal, opts);
  };
  /** Velocidade: um toque, absoluta — as legendas acompanham sozinhas. */
  const changeEpisodeSpeed = (speed: number) => {
    editStory((s) => applySpeed(s, speed));
  };
  const durationForSpeed = (speed: number) => {
    const s = current.current.story;
    return s ? episodeDurationAfterSpeed(s, speed) : 0;
  };
  /** Volume: ganho absoluto do vídeo; a trilha de áudio mantém metade dele. */
  const changeVolume = (level: VolumeLevel) => {
    editStory((s) => applyVolumeLevel(s, level));
  };
  /** Transição entre cenas: corte seco ou com fade (dissolve). */
  const changeTransitionMode = (mode: TransitionMode) => {
    const s = current.current.story;
    if (!s) return;
    const ep = activeEpisode(s);
    editStory((prev) => ({
      ...prev,
      episodes: prev.episodes.map((e) =>
        e.id === ep.id
          ? {
              ...e,
              transitionMode: mode,
              transitionType: mode === "com-transicao" ? "fade" : undefined,
              scenes: e.scenes.map((sc) => ({
                ...sc,
                transitionOut:
                  mode === "com-transicao" ? "fade" : undefined,
              })),
            }
          : e,
      ),
    }));
  };
  const repairMedia = (assetId: string) => {
    const asset = current.current.assets.find((a) => a.id === assetId);
    const input = repairInput.current;
    if (!asset || !input || busy) return;
    setPlaying(false);
    repairAssetId.current = asset.id;
    input.accept = `${asset.type}/*${asset.type === "video" ? ",.mov,.mp4,.m4v" : ""}`;
    input.click();
  };
  const exportVideo = async () => {
    const snapshot = current.current;
    if (abort.current || videoDuration(snapshot) <= 0 || !format) return;
    const episode = snapshot.story ? activeEpisode(snapshot.story) : undefined;
    const options = presetsFor(snapshot.settings.aspectRatio);
    const preset = options.find(p => p.id === episode?.exportPresetId && canExportResolution(p.resolution))
      ?? options.find(p => p.resolution === 720) ?? defaultPresetFor(snapshot.settings);
    setPlaying(false);
    setNotice("");
    const controller = new AbortController();
    abort.current = controller;
    setProgress(0);
    try {
      const result = await renderVideo(snapshot, preset.resolution, controller.signal, setProgress, {
        videoBitsPerSecond: preset.videoBitsPerSecond,
        audioBitsPerSecond: preset.audioBitsPerSecond,
      });
      if (controller.signal.aborted) return;
      download(result.blob, `${safeName(snapshot.name)}-${preset.resolution}p.${result.extension}`);
      setNotice(`Vídeo ${result.extension.toUpperCase()} exportado.`);
    } catch (e) {
      setNotice(error(e));
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };
  // Props compartilhadas pelos cards do assistente.
  // Estrutura v2: a prévia é mínima — só o vídeo + os controles de
  // reprodução (play, voltar, tempo), nada mais. E monta UMA instância
  // por vez (correção 2026-12-07: três instâncias montadas ao mesmo
  // tempo disputavam o decodificador do iPhone e a prévia visível não
  // carregava o .mov HEVC). Se o vídeo não carregar, a prévia diz por
  // quê e o que fazer (onRepairMedia), nunca é uma caixa preta.
  const previewProps = {
    project,
    time,
    playing,
    onTime: setTime,
    onPlaying: setPlaying,
    minimal: true,
    onRepairMedia: repairMedia,
    selectedClip: locked ? undefined : selectedClip,
    onTransform: updateClip,
    onBegin: begin,
    onEnd: end,
    safeZone,
    onToggleSafeZone: () => setSafeZone((v) => !v),
    fill: selectedClip?.fit ?? "conter",
    canFill: !!selectedClip && selectedClip.type === "video",
    onToggleFill: () => {
      if (!selectedClip) return;
      updateClip({
        fit: selectedClip.fit === "preencher" ? "conter" : "preencher",
      });
    },
  };
  const firstCaption = useMemo(() => project.tracks.filter(t => t.type === "text" && !t.muted)
    .flatMap(t => t.clips).filter(c => c.type === "text" && !c.id.startsWith("manual-overlay-"))
    .reduce<Clip | undefined>((first, c) => !first || c.start < first.start ? c : first, undefined), [project.tracks]);
  // A short lead-in lets the creator see the entrance after pressing Play.
  const previewCaptionEffect = () => {
    if (firstCaption) openReview("legendas", Math.max(0, firstCaption.start - .35));
  };
  const reviewPosition = (textId?: string) => {
    const clip = textId ? project.tracks.flatMap(t => t.clips).find(c => c.id === `manual-overlay-${textId}`) : firstCaption;
    if (clip) openReview("legendas", clip.start + Math.min(.25, clip.duration / 2));
  };
  const sections = useMemo(() => project.tracks.filter(t => t.type === "video")
    .flatMap(t => t.clips).filter(c => c.type === "video" && c.assetId)
    .sort((a,b) => a.start - b.start), [project.tracks]);
  const selectedSection = sections.find(c => c.id === sectionId) ?? sections[0];
  const textSection = sections.find(c => c.id === textSectionId);
  const visualSection = sections.find(c => c.id === visualSectionId);
  const audioSection = sections.find(c => c.id === audioSectionId) ?? selectedSection;
  const mutedSections = sections.filter(c => c.audioMuted === true).length;
  const divisionRange = review?.kind === "dividir" ? review.range : undefined;
  const divisionMarks = useMemo(() => divisionRange ? sections
    .map(clip => clip.start)
    .filter(at => at > divisionRange.start + .002 && at < divisionRange.end - .002) : [], [divisionRange, sections]);
  const joins = useMemo(() => videoJoins(sections), [sections]);
  const currentJoin = joins.find(join => join.id === transitionId) ?? joins[0];
  const openLimitedReview = (kind: "dividir" | "trecho" | "transicao" | "camada", start: number, end: number,
    at = start) => {
    setNotice("");
    setTime(at);
    setPlaying(false);
    // Playback does not change across a division; keep the open decoder.
    setReview({ kind, range: { start, end }, draftStory: null,
      divisionProject: kind === "dividir" ? current.current : undefined });
  };
  const changeVideoTransition = (value: VideoTransitionId) => {
    if (!currentJoin) return;
    const videoTransitions = { ...episode?.videoTransitions };
    if (value === "none") delete videoTransitions[currentJoin.id];
    else videoTransitions[currentJoin.id] = value;
    updateEpisodeFields({ videoTransitions });
  };
  const splitAt = frameTime(time, project.settings.fps);
  const splitSection = divisionRange ? sections.find(clip => canDivideVideo(clip, splitAt)) : undefined;
  const applyDivision = () => {
    const source = current.current;
    if (!source.story || !splitSection) return;
    const result = divideVideo(source.story, splitSection.id, splitAt);
    if (!result.secondId) return;
    lastDivision.current = source;
    edit(p => applyStoryToProject(p, result.story));
    setSectionId(result.secondId);
    setTransitionId(result.secondId);
    setTime(splitAt);
    setPlaying(false);
  };
  const undoDivision = () => {
    lastDivision.current = divisionMarks.length > 1 ? history.past.at(-2) ?? null : null;
    historyStep("undo");
  };
  const layerClips = useMemo(() => new Map(project.tracks.filter(track => track.type === "overlay")
    .flatMap(track => track.clips).map(clip => [clip.id, clip] as const)), [project.tracks]);
  const mediaItems = useMemo(() => (episode?.mediaLayers ?? []).map(layer => {
    const clip = layerClips.get(layer.id);
    return { ...layer, start: clip?.start ?? 0, duration: clip?.duration ?? 0, outside: !clip };
  }), [episode?.mediaLayers, layerClips]);
  const audioVideoEnd = videoDuration(project);
  const openAudioReview = (kind: "audio-position" | "audio-mix") => {
    if (!audioVideoEnd) return;
    setNotice("");
    setPlaying(false);
    setTime(kind === "audio-position" ? clamp(audioStart, 0, lastAudioFrame(project)) : 0);
    setReview({ kind, draftStory: null, range: { start: 0, end: audioVideoEnd } });
  };
  const panelProps = {
    onUpdateBeat: updateBeat,
    onUpdateScene: updateScene,
    onCutBeat: cutBeat,
    onRestoreCut: restoreCutEntry,
    onSelectBeat: selectBeat,
    onPreviewBeat: (beatId: string) => {
      selectBeat(beatId);
      openReview("cortes");
    },
    selectedBeatId,
    // Estrutura v2: corte seco, velocidade, volume, transições.
    dryCut,
    onDryCutSkip: skipDryCut,
    onDryCutReview: openDryCutReview,
    onDryCutManual: openManualCut,
    dryCutVideo: firstVideoBeat(),
    excludedCuts,
    onDryCutToggle: (index: number) => setExcludedCuts((list) =>
      list.includes(index) ? list.filter((i) => i !== index) : [...list, index]),
    onDryCutUndoAll: undoDryCut,
    onDryCutAdvanced: reproposeDryCut,
    speed: episode?.speed,
    onSpeedChange: changeEpisodeSpeed,
    durationForSpeed,
    volumeLevel: episode?.volumeLevel,
    onVolumeChange: changeVolume,
    transitionMode: episode?.transitionMode ?? "corte-seco",
    onTransitionModeChange: changeTransitionMode,
    onReviewVideo: () => {
      const id = WIZARD_STEPS[step].id;
      if (id === "corte-seco") openDryCutReview();
      else if (id === "velocidade" || id === "volume") openReview(id);
      else if (id === "legendas" || id === "modelos") openReview("legendas");
      else if (id === "efeitos") previewCaptionEffect();
    },
  };
  const stepFooter = (i: number) => (
    <div className="wizard-card-footer">
      <button onClick={() => (i === 0 ? goHome() : goStep(i - 1))}>
        {i === 0
          ? "Voltar para Início"
          : `Voltar para ${WIZARD_STEPS[i - 1].label}`}
      </button>
      {i === WIZARD_STEPS.length - 1 ? (
        <button className="primary" disabled={exporting || !format || videoDuration(project) <= 0}
          onClick={() => void exportVideo()}>
          <Download size={17} /> Exportar vídeo
        </button>
      ) : (
        <button className="primary" onClick={() => goStep(i + 1)}>
          {`Continuar para ${WIZARD_STEPS[i + 1].label}`}
        </button>
      )}
    </div>
  );
  /**
   * O conteúdo de cada passo. Todos
   * os cards ficam montados no DOM (o ativo visível, os demais ocultos):
   * a biblioteca permanece carregada durante o fluxo. A PRÉVIA só monta no
   * passo ativo (Exportação) ou na revisão em tela cheia (o overlay):
   * três instâncias montadas ao mesmo tempo disputavam o decodificador
   * do iPhone e a prévia visível não carregava o .mov HEVC.
   *
   * Cada card mostra só UMA decisão + o resultado em uma linha + um
   * botão; o trabalho roda por trás (pílula "Trabalhando…") e o vídeo é
   * apresentado em tela cheia, pelo botão "Ver o vídeo", para aprovar.
   */
  const stepBody = (i: number) => {
    // A prévia só monta no passo ativo — nunca junto com a revisão.
    const showPreview = i === step && !review && !exporting && screen === "wizard";
    if (WIZARD_STEPS[i].id === "importacao")
      return (
        <>
          <MediaLibrary
            assets={project.assets}
            onImport={importFiles}
            onRelink={relink}
            busy={busy}
            onDeleteAsset={archiveAsset}
            onUnarchiveAsset={unarchiveAsset}
            assetUsageCount={(id) => usageCounts[id] ?? 0}
            assetOverallCount={(id) => {
              const usage = assetUsage(project, id);
              return Math.max(usage.clipIds.length, usage.beatIds.length);
            }}
          />
          {stepFooter(i)}
        </>
      );
    // Corte seco: trabalha por trás, propõe antes de aplicar, revisa o
    // vídeo em tela cheia. O "Trabalhando…" aparece no topo do card.
    if (WIZARD_STEPS[i].id === "corte-seco")
      return (
        <>
          {story && (
            <SessionsPanel story={story} session="corte-seco" {...panelProps} />
          )}
          {stepFooter(i)}
        </>
      );
    // Velocidade: 5 presets de um toque; a legenda acompanha sozinha.
    if (WIZARD_STEPS[i].id === "dividir") return <>
      <VideoSections clips={sections} selected={selectedSection} onSelect={setSectionId}
        onMark={() => selectedSection && openLimitedReview("dividir", selectedSection.start,
          selectedSection.start + selectedSection.duration, selectedSection.start + selectedSection.duration / 2)}
        onPreview={() => selectedSection && openLimitedReview("trecho", selectedSection.start,
          selectedSection.start + selectedSection.duration)}
        onUndo={lastDivision.current && history.past.at(-1) === lastDivision.current ? () => historyStep("undo") : undefined} />
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "transicoes") return <>
      <VideoTransitionPanel joins={joins} selected={currentJoin} value={currentJoin && episode?.videoTransitions?.[currentJoin.id]}
        onSelect={setTransitionId} onChange={changeVideoTransition}
        onPreview={() => currentJoin && openLimitedReview("transicao", Math.max(currentJoin.left.start, currentJoin.at - 1.25),
          Math.min(currentJoin.right.start + currentJoin.right.duration, currentJoin.at + 1.25))} />
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "velocidade")
      return (
        <>
          {story && (
            <SessionsPanel story={story} session="velocidade" {...panelProps} />
          )}
          {stepFooter(i)}
        </>
      );
    // Volume: cinco porcentagens com 100% no centro.
    if (WIZARD_STEPS[i].id === "volume")
      return (
        <>
          {story && (
            <SessionsPanel story={story} session="volume" {...panelProps}
              clipAudioControls={audioSection && (
                <>
                  {sections.length > 1 && <label className="timed-field">Clipe para silenciar
                    <select value={audioSection.id} onChange={e => setAudioSectionId(e.currentTarget.value)}>
                      {sections.map((clip, i) => (
                        <option key={clip.id} value={clip.id}>
                          {sectionLabel(clip, i)}{clip.audioMuted === true ? " · sem som" : ""}
                        </option>
                      ))}
                    </select>
                  </label>}
                  <button type="button" onClick={() => editStory(s => updateBeatClip(s, audioSection.id, {
                    audioMuted: audioSection.audioMuted === true ? undefined : true,
                  }))}>
                    {audioSection.audioMuted === true ? "Reativar som do clipe" : "Silenciar clipe"}
                  </button>
                  {audioSection.audioMuted === true && (
                    <p className="panel-tip" role="status">Clipe sem som. Os outros áudios não mudam.</p>
                  )}
                </>
              )} />
          )}
          {stepFooter(i)}
        </>
      );
    if (WIZARD_STEPS[i].id === "audio") return <>
      {i === step && screen === "wizard" && <CreatorAudio
        key={episode?.id}
        canAdd={audioVideoEnd > 0}
        position={clamp(audioStart, 0, lastAudioFrame(project))}
        items={(episode?.audioLayers ?? []).map(layer => ({ ...layer, outside: layer.start >= audioVideoEnd }))}
        onImport={importAudioLayer}
        onChoosePosition={() => openAudioReview("audio-position")}
        onReview={() => openAudioReview("audio-mix")}
        onRemove={id => editStory(s => {
          const ep = activeEpisode(s);
          return updateEpisode(s, ep.id, { audioLayers: ep.audioLayers?.filter(layer => layer.id !== id) });
        })}
      />}
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "legendas")
      return (
        <>
          {episode && <SpeechPanel key={episode.id} cues={episode.speechCaptions?.cues ?? []}
            stale={!!episode.speechCaptions && episode.speechCaptions.basis !== captionBasis(episode)}
            state={speechState} available={project.assets.some(a => a.type === "video") && Boolean(firstVideoBeat())}
            onGenerate={quality => void generateSpeechCaptions(quality)} onCancel={cancelSpeech}
            onChange={cues => episode.speechCaptions && updateEpisodeFields({ speechCaptions: { ...episode.speechCaptions, cues } })}
            onPreview={() => openReview("legendas")} onImport={file => void importCaptions(file)}
          />}
          {stepFooter(i)}
        </>
      );
    if (WIZARD_STEPS[i].id === "modelos") {
      return <>
        {episode && <CaptionModels selected={episode.captionLetterStyle} hasCaptions={!!firstCaption}
          onSelect={captionLetterStyle => updateEpisodeFields({ captionLetterStyle })}
          onPreview={() => firstCaption && openReview("legendas", firstCaption.start + Math.min(.1, firstCaption.duration / 2))} />}
        {stepFooter(i)}
      </>;
    }
    if (WIZARD_STEPS[i].id === "efeitos") return <>
      {episode && <CaptionEffects selected={episode.captionEffect} hasCaptions={!!firstCaption}
        onSelect={captionEffect => updateEpisodeFields({ captionEffect })} onPreview={previewCaptionEffect} />}
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "texto")
      return (
        <>
          {episode && <TextPanel key={episode.id + ":" + (textSection?.id ?? "")} cues={episode.manualText ?? []}
            segment={textSection ? { clipId: textSection.id, start: textSection.start, end: textSection.start + textSection.duration,
              label: `o trecho ${sections.indexOf(textSection) + 1}` } : undefined}
            scopeControl={sections.length > 1 && <label className="timed-field">Colocar frase em
              <select aria-label="Colocar frase em" value={textSection?.id ?? ""} onChange={e => setTextSectionId(e.currentTarget.value)}>
                <option value="">Escolher início e fim</option>
                {sections.map((clip, i) => <option key={clip.id} value={clip.id}>{sectionLabel(clip, i)}</option>)}
              </select>
            </label>}
            duration={videoDuration(project)}
            onChange={manualText => updateEpisodeFields({ manualText })}
            onPreview={() => reviewPosition(episode.manualText?.[0]?.id)} />}
          {stepFooter(i)}
        </>
      );
    if (WIZARD_STEPS[i].id === "posicao") return <>
      {episode && <OverlayPositions key={episode.id} captions={!!firstCaption}
        texts={episode.manualText ?? []} captionPosition={episode.captionPosition}
        onCaptionChange={captionPosition => updateEpisodeFields({ captionPosition })}
        onTextChange={(id, position) => updateEpisodeFields({
          manualText: episode.manualText?.map(c => c.id === id ? { ...c, position } : c),
        })}
        onPreview={reviewPosition} />}
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "inserir-midia") return <>
      {i === step && screen === "wizard" && <InsertMediaCard key={episode?.id}
        sections={sections}
        sectionId={mediaSectionId}
        onSelectSection={setMediaSectionId}
        items={mediaItems}
        onImport={importMediaLayer}
        onRemove={id => changeMediaLayers(layers => layers.filter(layer => layer.id !== id))}
        canAdd={audioVideoEnd > 0}
      />}
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "camadas") return <>
      {i === step && screen === "wizard" && <MediaLayersCard key={episode?.id}
        items={mediaItems}
        selectedId={mediaLayerId}
        onSelect={setMediaLayerId}
        onChange={(id, patch) => changeMediaLayers(layers => layers.map(layer => layer.id === id ? { ...layer, ...patch } : layer))}
        onReorder={(id, direction) => changeMediaLayers(layers => {
          const next = [...layers];
          const from = next.findIndex(layer => layer.id === id);
          let to = from + direction;
          while (next[to] && !layerClips.has(next[to].id)) to += direction;
          if (from >= 0 && next[to]) [next[from], next[to]] = [next[to], next[from]];
          return next;
        })}
        onReview={id => {
          const clip = layerClips.get(id);
          if (clip) openLimitedReview("camada", clip.start, clip.start + clip.duration);
        }}
      />}
      {stepFooter(i)}
    </>;
    if (WIZARD_STEPS[i].id === "visual") return <>
      <VideoLooks look={visualSection?.videoLook ?? episode?.videoLook}
        onChange={videoLook => visualSection
          ? editStory(s => updateBeatClip(s, visualSection.id, { videoLook }))
          : updateEpisodeFields({ videoLook })}
        onPreview={() => openReview("legendas", visualSection ? visualSection.start + Math.min(.1, visualSection.duration / 2) : 0)}
        canPreview={videoDuration(project) > 0}>
        {sections.length > 1 && <label className="timed-field">Aplicar efeitos em
          <select aria-label="Aplicar efeitos em" value={visualSection?.id ?? ""} onChange={e => setVisualSectionId(e.currentTarget.value)}>
            <option value="">Vídeo inteiro</option>
            {sections.map((clip, i) => <option key={clip.id} value={clip.id}>{sectionLabel(clip, i)}</option>)}
          </select>
        </label>}
        {visualSection && <>
          {visualSection.videoLook && <button type="button" onClick={() => editStory(s =>
            updateBeatClip(s, visualSection.id, { videoLook: undefined }))}>Usar visual do vídeo inteiro</button>}
          <div className="section-actions" role="group" aria-label="Enquadramento do trecho">
            <button type="button" aria-pressed={visualSection.fit !== "preencher"} onClick={() => editStory(s =>
              updateBeatClip(s, visualSection.id, { fit: "conter" }))}>Mostrar imagem inteira</button>
            <button type="button" aria-pressed={visualSection.fit === "preencher"} onClick={() => editStory(s =>
              updateBeatClip(s, visualSection.id, { fit: "preencher" }))}>Preencher a tela</button>
          </div>
        </>}
      </VideoLooks>
      {stepFooter(i)}
    </>;
    return <>
      {showPreview && (
        <div className="wizard-preview wizard-preview-hero">
          <Preview {...previewProps} />
        </div>
      )}
      {!format && <p className="panel-tip">Este navegador não consegue exportar o vídeo.</p>}
      {stepFooter(i)}
    </>;
  };
  const stepWidthClass = (i: number) => {
    if (WIZARD_STEPS[i].id === "publicacao") return "wizard-card-xwide";
    if (WIZARD_STEPS[i].id === "legendas") return "wizard-card-wide";
    return "";
  };

  if (!loaded) return <div className="loading">Abrindo seu estúdio…</div>;
  return (
    <div className="wizard-shell" data-save-state={saveState}>
      {screen === "wizard" && !review && project.assets.length > 0 && (
        <span className="wizard-save-indicator" role="status">
          {saveState === "saving" ? "Salvando…" : saveState === "error" ? "Edição não salva" : "Salvo neste aparelho"}
        </span>
      )}
      <main className="wizard-main" inert={exporting || !!projects || busy}>
        <div
          className={`wizard-landing ${screen === "landing" ? "" : "wizard-hidden"}`}
        >
          <div className="landing-logo">
            <span className="brand-mark">K</span>
            <strong>
              KIRO <em>Editor</em>
            </strong>
          </div>
          <span className="landing-accent-bar" aria-hidden="true" />
          <p>
            Edite seu vídeo passo a passo: importe, corte os silêncios,
            acerte o ritmo e publique.
          </p>
          <button
            className="primary landing-start"
            onClick={newEpisode}
          >
            <Upload size={20} />
            Começar a editar vídeo
          </button>
          <button className="landing-existing" onClick={openProjects}>
            Editar um projeto existente
          </button>
        </div>
        {WIZARD_STEPS.map((meta, i) => (
          <section
            key={meta.id}
            className={`wizard-card ${stepWidthClass(i)} ${
              screen === "wizard" && step === i ? "" : "wizard-hidden"
            }`}
            aria-label={`Passo ${i + 1} de ${WIZARD_STEPS.length}: ${meta.label}`}
          >
            {stepBody(i)}
          </section>
        ))}
        {/* Revisão em tela cheia (estrutura v2 §4.4): SÓ o vídeo, com os
         * controles de reprodução (play, voltar, tempo) e UM botão
         * primário — "Aprovar e continuar". Nada mais na tela enquanto
         * assiste. O "Não cortar os silêncios" só existe no corte seco;
         * "Voltar" volta ao card, sem aplicar nada. */}
        {(review || manualCut) && (
          <div
            className="review-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={divisionRange ? "Marcar ponto de divisão" : review?.kind === "trecho" ? "Prévia do trecho"
              : review?.kind === "transicao" ? "Prévia da transição"
              : review?.kind === "audio-position" ? "Escolher início do áudio"
              : review?.kind === "audio-mix" ? "Ouvir no vídeo"
              : review?.kind === "camada" ? "Prévia da camada" : review ? "Assistir ao vídeo" : "Marcar trechos de silêncio"}
          >
            <div className="review-card">
              <div className="review-overlay-video">
                <Preview
                  {...previewProps}
                  range={review?.range}
                  project={
                    review?.draftStory
                      ? applyStoryToProject(project, review.draftStory)
                      : review?.divisionProject ?? project
                  }
                />
              </div>
              {divisionRange ? <div className="review-overlay-actions manual-cut">
                <p className="panel-tip">Toque ou arraste a agulha. Você pode dividir várias vezes sem sair daqui.</p>
                <div className="division-playhead">
                  <div className="division-ticks" aria-hidden="true">
                    {divisionMarks.map(at => (
                      <span key={at} style={{ left: `${(at - divisionRange.start) / (divisionRange.end - divisionRange.start) * 100}%` }} />
                    ))}
                  </div>
                  <input type="range" aria-label="Ponto de divisão" aria-valuetext={sectionTime(splitAt)}
                    min={divisionRange.start} max={divisionRange.end} step="any"
                    value={clamp(time, divisionRange.start, divisionRange.end)}
                    onChange={e => { setPlaying(false); setTime(e.currentTarget.valueAsNumber); }} />
                </div>
                <p className="manual-cut-summary">
                  <span>Posição: {sectionTime(splitAt)}</span>
                  <span role="status">{divisionMarks.length > 0
                    ? `${divisionMarks.length + 1} trechos` : "Nenhuma divisão"}</span>
                </p>
                <button type="button" className="primary" onClick={applyDivision}
                  disabled={!splitSection}>Dividir aqui</button>
                <div className="section-actions">
                  {divisionMarks.length > 0 && history.past.length > 0 && (
                    <button type="button" className="review-secondary" onClick={undoDivision}>
                      Desfazer última divisão
                    </button>
                  )}
                  <button type="button" className="review-secondary" onClick={() => {
                    setPlaying(false);
                    setReview(null);
                  }}>{divisionMarks.length ? "Concluir divisões" : "Voltar"}</button>
                </div>
              </div> : review?.kind === "audio-position" || review?.kind === "audio-mix" ? <div className="review-overlay-actions manual-cut">
                {review.kind === "audio-position" && <>
                  <p className="panel-tip">Mova a agulha até onde o próximo áudio deve começar.</p>
                  <div className="division-playhead">
                    <input type="range" aria-label="Início do próximo áudio" step="any" min={0} max={lastAudioFrame(project)}
                      value={clamp(time, 0, lastAudioFrame(project))}
                      onChange={e => { setPlaying(false); setTime(e.currentTarget.valueAsNumber); }} />
                  </div>
                  <button type="button" className="primary" onClick={() => {
                    setAudioStart(clamp(frameTime(time, project.settings.fps), 0, lastAudioFrame(project)));
                    setPlaying(false);
                    setReview(null);
                  }}>Usar este ponto</button>
                </>}
                <button type="button" className="review-secondary" onClick={() => {
                  setPlaying(false);
                  setReview(null);
                }}>Voltar</button>
              </div> : review?.kind === "trecho" || review?.kind === "transicao" || review?.kind === "camada" ? <div className="review-overlay-actions">
                <p className="panel-tip">{review.kind === "trecho" ? "Prévia só do trecho selecionado."
                  : review.kind === "camada" ? "Prévia do trecho com a camada inserida." : "Prévia só da passagem escolhida."}</p>
                <button type="button" className="review-secondary" onClick={() => { setPlaying(false); setReview(null); }}>Voltar</button>
              </div> : review ? <div className="review-overlay-actions">
                {review.kind === "corte-seco" && review.actualCut && (
                  <p className="review-volume">
                    Prévia: {review.actualCut.count} {review.actualCut.count === 1 ? "trecho removido" : "trechos removidos"} · {cutTime(review.actualCut.seconds)} a menos. Nada foi salvo ainda.
                  </p>
                )}
                {review.kind === "volume" && (
                  <p className="review-volume">
                    Volume do vídeo: {volumePercent(episode?.volumeLevel)}% do original
                    {mutedSections > 0 && ` · ${mutedSections} ${mutedSections === 1 ? "clipe sem som" : "clipes sem som"}`}
                  </p>
                )}
                <button className="primary" onClick={confirmReview}>
                  Aprovar e continuar
                </button>
                {review.kind === "corte-seco" && (
                  <button className="review-secondary" onClick={skipDryCut}>
                    Não cortar os silêncios
                  </button>
                )}
                <button
                  className="review-secondary"
                  onClick={() => {
                    setReview(null);
                    setPlaying(false);
                    if (manualCut) setTime(manualCut.resumeAt);
                  }}
                >
                  {manualCut ? "Voltar para os cortes" : "Voltar"}
                </button>
              </div> : manualCut && (
                <div className="review-overlay-actions manual-cut">
                  <p className="panel-tip">
                    {!manualCut.adding
                      ? "Adicione outro trecho ou revise todos juntos."
                      : manualCut.start === null
                        ? "Arraste a barra até o início do trecho e toque em Marcar início."
                        : "Vá até o fim do trecho e toque em Marcar fim e adicionar."}
                  </p>
                  <input
                    className="manual-cut-scrub"
                    type="range"
                    aria-label="Posição no clipe"
                    min={0}
                    max={manualCut.beat.clip.duration}
                    step={0.01}
                    value={clamp(time - manualCut.offset, 0, manualCut.beat.clip.duration)}
                    onChange={(e) => {
                      setPlaying(false);
                      setTime(manualCut.offset + e.currentTarget.valueAsNumber);
                    }}
                  />
                  <div className="manual-cut-marks">
                    {!manualCut.adding ? (
                      <button className="manual-cut-add" onClick={() => setManualCut({ ...manualCut, adding: true, error: undefined })}>
                        + Adicionar outro corte
                      </button>
                    ) : manualCut.start === null ? (
                      <button onClick={() => markManualCut(false)}>Marcar início</button>
                    ) : (
                      <button onClick={() => markManualCut(true)}>Marcar fim e adicionar</button>
                    )}
                    {manualCut.adding && (manualCut.start !== null || manualCut.ranges.length > 0) && (
                      <button onClick={() => setManualCut({
                        ...manualCut, adding: manualCut.ranges.length === 0, start: null, error: undefined,
                      })}>Cancelar marcação</button>
                    )}
                  </div>
                  <p className="manual-cut-summary" role="status">
                    {manualCut.ranges.length === 1 ? "1 corte na lista" : `${manualCut.ranges.length} cortes na lista`}
                    {manualCut.start !== null && ` · Início: ${cutTime(manualCut.start)}`}
                  </p>
                  {manualCut.error && <p className="panel-tip" role="alert">{manualCut.error}</p>}
                  {manualCut.ranges.length > 0 && (
                    <ul className="drycut-ranges" aria-label="Trechos marcados">
                      {manualCut.ranges.map((range, index) => (
                        <li key={range.start}>
                          <span>{cutTime(range.start)} a {cutTime(range.end)}</span>
                          <button aria-label={`Remover marcação ${index + 1}`} onClick={() => setManualCut({
                            ...manualCut,
                            ranges: manualCut.ranges.filter((_, i) => i !== index),
                            adding: manualCut.adding || manualCut.ranges.length === 1,
                            error: undefined,
                          })}>Remover</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button className="primary" disabled={!manualCut.ranges.length || manualCut.start !== null} onClick={reviewManualCut}>
                    {manualCut.ranges.length === 1 ? "Revisar 1 corte" : `Revisar ${manualCut.ranges.length} cortes`}
                  </button>
                  <button className="review-secondary" onClick={() => { setPlaying(false); setManualCut(null); }}>Voltar</button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
      <input ref={repairInput} type="file" hidden aria-label="Reconectar mídia da prévia"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          const id = repairAssetId.current;
          e.currentTarget.value = "";
          repairAssetId.current = null;
          if (file && id) void relink(id, file);
        }}
      />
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
            <button type="button" disabled={busy} onClick={() => void backupCurrentProject()}>
              <Download size={16} /> Baixar projeto com mídias
            </button>
            <label className="button">
              <FolderOpen size={16} />
              Abrir cópia do projeto
              <input
                hidden
                type="file"
                accept=".kiroproj,.json"
                aria-label="Abrir cópia do projeto"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  void openFile(file);
                }}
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
      {exporting && (
        <div className="modal-backdrop">
          <section className="modal" role="dialog" aria-modal="true" aria-label="Exportando vídeo">
            <h2>Exportando vídeo</h2>
            <progress aria-label="Progresso da exportação" max={100} value={progress ?? 0} />
            <p className="panel-tip">{Math.round(progress ?? 0)}% · Mantenha esta tela aberta até terminar.</p>
            <button type="button" onClick={() => abort.current?.abort()}>Cancelar exportação</button>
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
