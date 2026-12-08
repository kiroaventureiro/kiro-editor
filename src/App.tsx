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
 * Passos (7): 0 Importação → 1 Corte seco → 2 Velocidade → 3 Volume →
 * 4 Cortes → 5 Legendas → 6 Publicação. A Importação é só a zona de
 * importação — o vídeo importado já entra na montagem como primeiro
 * beat, sem precisar selecionar nada. O corte seco mostra a PROPOSTA
 * antes de aplicar: o sistema corta por trás e apresenta SÓ o vídeo,
 * em tela cheia, para a pessoa assistir e aprovar (ou não cortar).
 * A regra da prévia vale para todos os cards: a prévia é só o vídeo +
 * os controles de reprodução (play, voltar, tempo) — e o vídeo tem que
 * carregar e tocar; uma prévia que não carrega é bug, não estado válido
 * (se não carregar, a prévia diz por quê e o que fazer).
 *
 * A história continua sendo a fonte da verdade (Fase 0): importar e
 * adicionar mídia cria beats; dividir, duplicar e excluir clipes na
 * timeline escrevem de volta nos beats.
 *
 * Compatibilidade com o teste e2e (tests/browser.mjs): a MediaLibrary e
 * a Timeline ficam montadas no DOM em TODOS os passos (dentro dos cards
 * de Importação e de Cortes, ocultas fora deles) — o teste conta
 * `.asset-card` e `.clip` depois do reload, na landing. A PRÉVIA é uma
 * instância só por vez (correção 2026-12-07: três instâncias montadas
 * ao mesmo tempo disputavam o decodificador de hardware do iPhone e a
 * prévia visível não carregava o .mov HEVC) — ela só monta no passo
 * ativo, ou na revisão em tela cheia. A navegação do teste usa os
 * botões do rodapé de cada card ("Continuar para …") e o atalho de
 * teclado 8 para ir à Publicação; a exportação abre pelo botão
 * "Exportar episódio" do passo Publicação.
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
import Timeline from "./components/Timeline";
import SessionsPanel, {
  type DryCutPanelState,
  type ExportSummary,
  type TransitionMode,
} from "./components/SessionsPanel";
import { createEmptyProject, projectPresets } from "./editor/project";
import type { Clip, KiroProject, MediaAsset, ProjectSettings } from "./editor/types";
import { historyReducer } from "./editor/history";
import { assetUsage } from "./editor/assets";
import {
  activeEpisode,
  addBeat,
  allBeats,
  applyStoryToProject,
  beatStartTime,
  checkStory,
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
  validateClipEdit,
  writeBackClip,
  type Beat,
  type Episode,
  type Scene,
  type Story,
} from "./editor/story";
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

const ASPECT_OPTIONS: { value: ProjectSettings["aspectRatio"]; label: string }[] = [
  { value: "9:16", label: "Reels / Shorts · 9:16" },
  { value: "16:9", label: "YouTube · 16:9" },
  { value: "1:1", label: "Quadrado · 1:1" },
  { value: "4:5", label: "Feed · 4:5" },
  { value: "2:3", label: "Retrato · 2:3" },
  { value: "4:3", label: "Clássico · 4:3" },
  { value: "21:9", label: "Ultrawide · 21:9" },
];

/** Os passos do assistente — um card por vez, sempre nesta ordem. */
const WIZARD_STEPS = [
  { id: "importacao", label: "Importação" },
  { id: "corte-seco", label: "Cortar silêncios" },
  { id: "velocidade", label: "Velocidade" },
  { id: "volume", label: "Volume" },
  { id: "legendas", label: "Legendas automáticas" },
  { id: "modelos", label: "Modelos" },
  { id: "efeitos", label: "Efeitos de legenda" },
  { id: "texto", label: "Texto" },
  { id: "publicacao", label: "Publicação" },
] as const;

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
    [exportOpen, setExportOpen] = useState(false),
    [resolution, setResolution] = useState(720),
    [progress, setProgress] = useState<number | null>(null);
  // Assistente: a tela (landing ou um passo) e o passo atual (0–5).
  // A tela inicial é a Importação quando o projeto está vazio; com
  // conteúdo (assets ou beats), a landing — o teste e2e depende disso.
  const [screen, setScreen] = useState<"landing" | "wizard">("wizard"),
    [step, setStep] = useState(0),
    // "Exportar mesmo assim" (check com erros) — vive aqui para o rodapé
    // do card de Publicação e o botão do corpo usarem a mesma decisão.
    [exportConfirm, setExportConfirm] = useState(false);
  // Fase 1 — sessões da história, zona segura, clipe selecionado na sessão.
  const [presetId, setPresetId] = useState(() =>
      defaultPresetFor(createEmptyProject().settings).id,
    ),
    [safeZone, setSafeZone] = useState(() =>
      typeof window === "undefined" ? false : window.innerWidth <= 768,
    ),
    [selectedBeatId, setSelectedBeatId] = useState<string | null>(null),
    [exportSummary, setExportSummary] = useState<ExportSummary | null>(null);
  const [targetTrack, setTargetTrack] = useState("video-1");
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
          kind: "corte-seco" | "velocidade" | "volume" | "cortes" | "legendas";
          draftStory: Story | null;
          sourceStory?: Story;
          actualCut?: { seconds: number; count: number };
          manual?: boolean;
        }
    >(null);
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
  const visiblePresets = presetsFor(project.settings.aspectRatio);
  const activePreset =
    visiblePresets.find((p) => p.id === presetId) ?? visiblePresets[0];
  const story = project.story;
  const episode = story ? activeEpisode(story) : null;
  const stepKey = resumeKey(project);
  useEffect(() => {
    if (!loaded || screen !== "wizard") return;
    try { localStorage.setItem(stepKey, WIZARD_STEPS[step].id); } catch { /* Storage can be unavailable. */ }
  }, [loaded, screen, step, stepKey]);
  const storyErrors = story
    ? checkStory(story).filter((i) => i.level === "erro").length
    : 0;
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
  const goToBeat = (beatId: string) => {
    setScreen("wizard");
    setStep(4); // Legendas automáticas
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
    if (n !== 4 && captionJob.current) cancelSpeech();
    setExportConfirm(false);
    setScreen("wizard");
    setStep(Math.max(0, Math.min(WIZARD_STEPS.length - 1, n)));
  };
  const goHome = () => {
    if (captionJob.current) cancelSpeech();
    setScreen("landing");
  };
  /**
   * Exportar a partir do card de Publicação (botão do corpo e botão
   * primário do rodapé): com erros no check, o primeiro clique só arma a
   * confirmação ("Exportar mesmo assim"); o segundo abre o diálogo.
   */
  const requestExport = () => {
    if (storyErrors > 0 && !exportConfirm) {
      setExportConfirm(true);
      return;
    }
    setExportConfirm(false);
    setPlaying(false);
    setExportOpen(true);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (exporting || busy || !loaded || projects || exportOpen) return;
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
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        // No passo Cortes, as setas ↑↓ andam entre os beats.
        if (screen === "wizard" && step === 7 && story) {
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
      } else if (e.key >= "1" && Number(e.key) < WIZARD_STEPS.length) {
        // Atalhos dos passos (1–8): Corte seco..Publicação.
        e.preventDefault();
        goStep(Number(e.key));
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
      const required = used.filter((c) => c.assetId === id).reduce(
        (n, c) => Math.max(n, (c.sourceIn ?? 0) + c.duration * (c.speed ?? 1)), 0,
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
    cancelSpeech();
    await enqueueSave(current.current);
    setPlaying(false);
    setTime(0);
    setSelected([]);
    setSelectedBeatId(null);
    setExportSummary(null);
    setExportConfirm(false);
    setDryCut(null);
    dryCutRun.current = null;
    const withStory = ensureStory(p);
    current.current = withStory;
    dispatch({ type: "load", project: withStory });
    setProjects(null);
    setPresetId(defaultPresetFor(withStory.settings).id);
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
        const n = saved !== null ? WIZARD_STEPS.findIndex(s => s.id === saved)
          : v4 !== null ? oldV4 >= 6 ? oldV4 + 1 : oldV4
            : v3 !== null ? oldV3 >= 5 ? oldV3 + 2 : oldV3
              : previous === 5 ? 4 : previous === 6 ? 8 : previous;
        if (Number.isInteger(n) && n >= 0 && n < WIZARD_STEPS.length) destination = n;
      } catch { /* The safe fallback starts with Corte seco. */ }
    }
    setScreen("wizard");
    setStep(destination);
  };
  /** Landing → "Importar vídeo": cria um episódio novo e abre a Importação. */
  const newEpisode = () => {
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
  const panelProps = {
    onUpdateBeat: updateBeat,
    onUpdateScene: updateScene,
    onUpdateEpisode: updateEpisodeFields,
    onCutBeat: cutBeat,
    onRestoreCut: restoreCutEntry,
    onSelectBeat: selectBeat,
    onPreviewBeat: (beatId: string) => {
      selectBeat(beatId);
      openReview("cortes");
    },
    onGoToBeat: goToBeat,
    onOpenExport: requestExport,
    presetId: activePreset.id,
    aspectRatio: project.settings.aspectRatio,
    onAspectChange: onAspect,
    aspectOptions: ASPECT_OPTIONS,
    onPresetChange: (id: string) => {
      const next = presetById(id);
      setPresetId(next.id);
      setResolution(next.resolution);
      updateEpisodeFields({ exportPresetId: next.id });
    },
    recordingFormatLabel:
      format?.extension.toUpperCase() ?? "Indisponível",
    exportSummary,
    onCopyCaption: () => void copyCaption(),
    selectedBeatId,
    onBegin: begin,
    onEnd: end,
    exportConfirm,
    onExportConfirmChange: setExportConfirm,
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
      if (step === 1) openDryCutReview();
      else if (step === 2) openReview("velocidade");
      else if (step === 3) openReview("volume");
      else if (step === 4) openReview("legendas");
      else if (step === 5) openReview("legendas");
      else if (step === 6) previewCaptionEffect();
      else if (step === 7) openReview("cortes");
    },
  };
  const timelineProps = {
    project,
    selected,
    time,
    onSeek: setTime,
    onSelect: select,
    onMove: onTimelineMove,
    onBegin: begin,
    onEnd: end,
    onSplit: divide,
    onDelete: remove,
    onDuplicate: duplicate,
    onUndo: () => historyStep("undo"),
    onRedo: () => historyStep("redo"),
    canUndo: !!history.past.length,
    canRedo: !!history.future.length,
    onTrack: (id: string, patch: Partial<{ name: string; locked: boolean }>) =>
      edit((p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id === id ? { ...t, ...patch } : t,
        ),
      })),
    onAddTrack: (type: "video" | "audio") => {
      if (current.current.story) {
        setNotice(
          "As trilhas são geradas pela história — importe um vídeo, que ele já entra na montagem como um beat.",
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
        <button className="primary" onClick={requestExport}>
          {exportConfirm && storyErrors > 0
            ? "Exportar mesmo assim"
            : "Exportar episódio"}
        </button>
      ) : (
        <button className="primary" onClick={() => goStep(i + 1)}>
          {`Continuar para ${WIZARD_STEPS[i + 1].label}`}
        </button>
      )}
    </div>
  );
  /**
   * O conteúdo de cada passo (7 passos, estrutura v2 2026-12-07). Todos
   * os cards ficam montados no DOM (o ativo visível, os demais ocultos):
   * a MediaLibrary (Importação) e a Timeline (Cortes) precisam existir
   * sempre — o teste e2e conta `.asset-card` e `.clip` depois do reload,
   * na landing. A PRÉVIA é uma instância só por vez — ela só monta no
   * passo ativo (Publicação) ou na revisão em tela cheia (o overlay):
   * três instâncias montadas ao mesmo tempo disputavam o decodificador
   * do iPhone e a prévia visível não carregava o .mov HEVC.
   *
   * Cada card mostra só UMA decisão + o resultado em uma linha + um
   * botão; o trabalho roda por trás (pílula "Trabalhando…") e o vídeo é
   * apresentado em tela cheia, pelo botão "Ver o vídeo", para aprovar.
   */
  const stepBody = (i: number) => {
    // A prévia só monta no passo ativo — nunca junto com a revisão.
    const showPreview = i === step && !review;
    if (i === 0)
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
          {stepFooter(0)}
        </>
      );
    // Corte seco: trabalha por trás, propõe antes de aplicar, revisa o
    // vídeo em tela cheia. O "Trabalhando…" aparece no topo do card.
    if (i === 1)
      return (
        <>
          {story && (
            <SessionsPanel story={story} session="corte-seco" {...panelProps} />
          )}
          {stepFooter(1)}
        </>
      );
    // Velocidade: 5 presets de um toque; a legenda acompanha sozinha.
    if (i === 2)
      return (
        <>
          {story && (
            <SessionsPanel story={story} session="velocidade" {...panelProps} />
          )}
          {stepFooter(2)}
        </>
      );
    // Volume: cinco porcentagens com 100% no centro.
    if (i === 3)
      return (
        <>
          {story && (
            <SessionsPanel story={story} session="volume" {...panelProps} />
          )}
          {stepFooter(3)}
        </>
      );
    if (i === 4)
      return (
        <>
          {episode && <SpeechPanel key={episode.id} cues={episode.speechCaptions?.cues ?? []}
            stale={!!episode.speechCaptions && episode.speechCaptions.basis !== captionBasis(episode)}
            state={speechState} available={project.assets.some(a => a.type === "video") && Boolean(firstVideoBeat())}
            onGenerate={quality => void generateSpeechCaptions(quality)} onCancel={cancelSpeech}
            onChange={cues => episode.speechCaptions && updateEpisodeFields({ speechCaptions: { ...episode.speechCaptions, cues } })}
            onPreview={() => openReview("legendas")} onImport={file => void importCaptions(file)}
          />}
          {stepFooter(4)}
        </>
      );
    if (i === 5) {
      return <>
        {episode && <CaptionModels selected={episode.captionLetterStyle} hasCaptions={!!firstCaption}
          onSelect={captionLetterStyle => updateEpisodeFields({ captionLetterStyle })}
          onPreview={() => firstCaption && openReview("legendas", firstCaption.start + Math.min(.1, firstCaption.duration / 2))} />}
        {stepFooter(5)}
      </>;
    }
    if (i === 6) return <>
      {episode && <CaptionEffects selected={episode.captionEffect} hasCaptions={!!firstCaption}
        onSelect={captionEffect => updateEpisodeFields({ captionEffect })} onPreview={previewCaptionEffect} />}
      {stepFooter(6)}
    </>;
    if (i === 7)
      return (
        <>
          {episode && <TextPanel key={episode.id} cues={episode.manualText ?? []}
            duration={videoDuration(project)}
            onChange={manualText => updateEpisodeFields({ manualText })}
            onPreview={() => openReview("cortes")}>
            <details className="timeline-details">
              <summary>Montagem avançada (opcional)</summary>
              {story && <SessionsPanel story={story} session="cortes" {...panelProps} />}
              <details className="timeline-details">
                <summary>Ver timeline</summary>
                <Timeline {...timelineProps} />
              </details>
            </details>
          </TextPanel>}
          {stepFooter(7)}
        </>
      );
    // Publicação: check da história, capa, legenda e exportar. É o único
    // passo com a prévia dentro do card (para escolher a capa vendo o
    // quadro) — e só monta quando este é o passo ativo.
    return (
      <>
        {showPreview && (
          <div className="wizard-preview wizard-preview-hero">
            <Preview {...previewProps} />
          </div>
        )}
        {story && (
          <SessionsPanel story={story} session="publicacao" {...panelProps} />
        )}
        {stepFooter(8)}
      </>
    );
  };
  const stepWidthClass = (i: number) => {
    if (i === 8) return "wizard-card-xwide";
    if (i === 4) return "wizard-card-wide";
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
      <main className="wizard-main" inert={exportOpen || !!projects || busy}>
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
            aria-label={review ? "Assistir ao vídeo" : "Marcar trechos de silêncio"}
          >
            <div className="review-card">
              <div className="review-overlay-video">
                <Preview
                  {...previewProps}
                  project={
                    review?.draftStory
                      ? applyStoryToProject(project, review.draftStory)
                      : project
                  }
                />
              </div>
              {review ? <div className="review-overlay-actions">
                {review.kind === "corte-seco" && review.actualCut && (
                  <p className="review-volume">
                    Prévia: {review.actualCut.count} {review.actualCut.count === 1 ? "trecho removido" : "trechos removidos"} · {cutTime(review.actualCut.seconds)} a menos. Nada foi salvo ainda.
                  </p>
                )}
                {review.kind === "volume" && (
                  <p className="review-volume">Volume do vídeo: {volumePercent(episode?.volumeLevel)}% do original</p>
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
