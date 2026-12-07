/**
 * KIRO Editor — Fase 1 (revisão radical-mínima, 2026-12-06): só o card.
 *
 * Layout: tela cheia preta (100dvh, sem rolagem da página) → UM card roxo
 * centralizado por vez, que rola POR DENTRO. Não há faixa superior, nem
 * cabeçalho de passo, nem texto de passo: no assistente, só o card aparece,
 * e cada card só tem a informação da sua etapa — nada de excesso. A home é
 * mínima — só o logo, uma linha curta e UM botão para começar a edição; os
 * projetos existentes ficam num link discreto.
 *
 * Passos (6): 0 Importação → 1 Legendas → 2 Cortes → 3 Transições →
 * 4 Áudio → 5 Publicação. A Importação é só a zona de importação e os
 * arquivos importados — o vídeo importado já entra na montagem como
 * primeiro beat, sem precisar selecionar nada; o SRT vive no passo
 * Legendas; o formato do projeto é escolhido no passo Publicação, junto
 * ao preset.
 *
 * A história continua sendo a fonte da verdade (Fase 0): importar e
 * adicionar mídia cria beats; dividir, duplicar e excluir clipes na
 * timeline escrevem de volta nos beats.
 *
 * Compatibilidade com o teste e2e (tests/browser.mjs): a MediaLibrary e a
 * Timeline ficam montadas no DOM em TODOS os passos (dentro dos cards de
 * Importação e de Cortes, ocultas fora deles) — o teste conta `.asset-card`
 * e `.clip` depois do reload, na landing. O Preview é uma instância só por
 * vez e aparece nos cards de Legendas, Cortes e Publicação. A navegação do
 * teste usa os botões do rodapé de cada card ("Continuar para …") e o
 * atalho de teclado 6 para ir à Publicação; a exportação abre pelo botão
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
import ClipAdjustments from "./components/ClipAdjustments";
import Timeline from "./components/Timeline";
import SessionsPanel, { type ExportSummary } from "./components/SessionsPanel";
import { createEmptyProject, projectPresets } from "./editor/project";
import type { Clip, KiroProject, MediaAsset, ProjectSettings } from "./editor/types";
import { historyReducer } from "./editor/history";
import { assetUsage } from "./editor/assets";
import {
  activeEpisode,
  addBeat,
  allBeats,
  applyStoryToProject,
  attachCaptionClip,
  beatStartTime,
  checkStory,
  createEpisode,
  duplicateBeat,
  ensureImportTarget,
  findBeat,
  findBeatByClip,
  migrateLegacyProject,
  moveBeat,
  moveBeatToScene,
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

/** Os 6 passos do assistente — um card por vez, sempre nesta ordem. */
const WIZARD_STEPS = [
  { id: "importacao", label: "Importação" },
  { id: "legendas", label: "Legendas" },
  { id: "cortes", label: "Cortes" },
  { id: "transicoes", label: "Transições" },
  { id: "audio", label: "Áudio" },
  { id: "publicacao", label: "Publicação" },
] as const;

/** O padrão automático de cada sessão automática, como opção selecionada. */
const AUTO_OPTION: Record<string, { title: string; note: string }> = {
  transicoes: {
    title: "Corte seco entre cenas — automático",
    note: "As cenas são ligadas por corte seco, sem transição aplicada.",
  },
  audio: {
    title: "Áudio original — automático",
    note: "Sem redução automática de volume durante a fala.",
  },
};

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
    [focus, setFocus] = useState(false);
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
  const storyErrors = story
    ? checkStory(story).filter((i) => i.level === "erro").length
    : 0;
  // Quantos clipes da montagem usam cada asset — alimenta o botão de
  // excluir da biblioteca (0 = pode sair direto).
  const usageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of project.assets)
      counts[a.id] = assetUsage(project, a.id).clipIds.length;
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
    const id = setTimeout(() => {
      void enqueueSave(project)
        .then(() => {
          if (current.current === project) {
            dirty.current = false;
          }
        })
        .catch((e: Error) => {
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
    setScreen("wizard");
    setStep(1); // Legendas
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

  // Assistente — navegação entre os passos.
  const goStep = (n: number) => {
    setExportConfirm(false);
    setScreen("wizard");
    setStep(Math.max(0, Math.min(WIZARD_STEPS.length - 1, n)));
  };
  const goHome = () => {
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
        if (screen === "wizard" && step === 2 && story) {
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
        // Atalhos das sessões (1–6): Legendas..Publicação.
        e.preventDefault();
        goStep(Number(e.key));
      } else if (e.key === "Enter" && !target.closest("button")) {
        // Enter avança um passo no assistente.
        if (screen === "wizard") {
          e.preventDefault();
          goStep(step + 1);
        }
      } else if (e.key === "Escape") {
        // Esc volta um passo; no primeiro passo, volta para o Início.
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
    const base = current.current.story ?? migrateLegacyProject(current.current);
    const { story: withTarget, sceneId } = ensureImportTarget(base);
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
    const notAdded: MediaAsset[] = [];
    if (imported.length) {
      // Importou, já está na montagem (2026-12-06): o vídeo entra como
      // beat na última cena — primeiro clipe/beat, quando é o primeiro
      // arquivo — e o fluxo já segue para a edição (passo Legendas).
      // Não existe mais "selecionar o vídeo" depois de importar: quem
      // importa, já está editando. O botão "+" da biblioteca saiu junto.
      // Regressão 2026-12-07: o add é verificado — se o vídeo não entrar
      // na montagem, o aviso diz isso em vez de anunciar sucesso, e o
      // fluxo só avança para Legendas quando pelo menos um vídeo entrou.
      edit((p) => ({ ...p, assets: [...p.assets, ...imported] }));
      for (const asset of imported) if (!add(asset)) notAdded.push(asset);
      if (notAdded.length < imported.length) {
        setScreen("wizard");
        setStep(1);
      }
    }
    // Aviso do App: a confirmação de sucesso nunca some — o aviso HEVC
    // (e as falhas) se SOMAM a ela. Antes, importar um .mov num aparelho
    // sem suporte a HEVC trocava "importado e já na montagem" só pelo
    // aviso, e o usuário ficava sem confirmação de que o vídeo entrou.
    const addedAssets = imported.filter((a) => !notAdded.includes(a));
    const parts: string[] = [];
    if (addedAssets.length === 1)
      parts.push(
        `"${addedAssets[0].name}" importado e já na montagem — revise a legenda.`,
      );
    else if (addedAssets.length > 1)
      parts.push(
        `${addedAssets.length} arquivos importados e já na montagem — revise a legenda.`,
      );
    if (notAdded.length)
      parts.push(
        `Não foi possível colocar na montagem: ${notAdded.map((a) => a.name).join(", ")}. Importe de novo.`,
      );
    if (failures.length)
      parts.push(
        `Não foi possível importar ${failures.length} arquivo(s): ${failures.join(" ")}`,
      );
    for (const w of new Set(
      imported.map((a) => a.warning).filter((w): w is string => Boolean(w)),
    ))
      parts.push(w);
    setNotice(parts.join(" "));
    setBusy(false);
    void navigator.storage?.persist?.().catch(() => {});
  };
  /**
   * Revisão do assistente (2026-12-06) — excluir o vídeo da biblioteca.
   * Sem uso: tira o asset do projeto e apaga o blob. Em uso (a
   * confirmação no card já perguntou): corta os beats que usam ele via
   * `removeBeat` — vão para o registro de cortes, reversível com
   * Restaurar — e depois exclui o asset.
   */
  const deleteAsset = (asset: MediaAsset, removeFromTimeline: boolean) => {
    const usage = assetUsage(current.current, asset.id);
    if (usage.clipIds.length > 0 && !removeFromTimeline) return;
    const warnings: string[] = [];
    if (usage.beatIds.length > 0 && current.current.story) {
      let nextStory = current.current.story;
      for (const beatId of usage.beatIds) {
        const result = removeBeat(nextStory, beatId, {
          confirmRequired: true,
          confirmHook: true,
          reason: "Vídeo excluído da biblioteca",
        });
        if (!result.removed) continue;
        nextStory = result.story;
        warnings.push(...result.warnings);
      }
      edit((p) => ({
        ...applyStoryToProject(p, nextStory),
        assets: p.assets.filter((a) => a.id !== asset.id),
      }));
    } else if (usage.clipIds.length > 0) {
      edit((p) => ({
        ...removeClips(p, usage.clipIds, false),
        assets: p.assets.filter((a) => a.id !== asset.id),
      }));
    } else {
      edit((p) => ({
        ...p,
        assets: p.assets.filter((a) => a.id !== asset.id),
      }));
    }
    setSelected([]);
    setSelectedBeatId(null);
    void deleteMedia(asset.id).catch(() => {});
    setNotice(
      `"${asset.name}" excluído da biblioteca.` +
        (warnings.length ? ` ${warnings.join(" ")}` : ""),
    );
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
    setExportConfirm(false);
    const withStory = ensureStory(p);
    current.current = withStory;
    dispatch({ type: "load", project: withStory });
    setProjects(null);
    setPresetId(defaultPresetFor(withStory.settings).id);
    // Retoma onde parou: com beats, direto nos Cortes; vazio, na Importação.
    const beats = withStory.story ? allBeats(withStory.story).length : 0;
    setScreen("wizard");
    setStep(beats ? 2 : 0);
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
  // Props compartilhadas pelos cards do assistente.
  const previewProps = {
    project,
    time,
    playing,
    onTime: setTime,
    onPlaying: setPlaying,
    focus,
    onFocus: () => setFocus((v) => !v),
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
  const panelProps = {
    onUpdateBeat: updateBeat,
    onUpdateScene: updateScene,
    onUpdateEpisode: updateEpisodeFields,
    onMoveBeat: moveBeatHandler,
    onMoveBeatToScene: moveBeatToSceneHandler,
    onCutBeat: cutBeat,
    onRestoreCut: restoreCutEntry,
    onSelectBeat: selectBeat,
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
  // Legenda ativa no instante atual — o passo Legendas mostra a prévia
  // com a legenda do beat em laranja, como no mockup H1.
  const activeCaptionBeat = useMemo(() => {
    if (!story) return null;
    for (const beat of allBeats(story)) {
      const start = beatStartTime(story, beat.id) ?? beat.clip.start;
      if (time >= start && time < start + beat.clip.duration) return beat;
    }
    return null;
  }, [story, time]);
  const activeCaption = activeCaptionBeat
    ? activeCaptionBeat.caption?.text ?? activeCaptionBeat.text
    : "";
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
   * O conteúdo de cada passo (6 passos, 2026-12-06). Todos os cards
   * ficam montados no DOM (o ativo visível, os demais ocultos): a
   * MediaLibrary (Importação) e a Timeline (Cortes) precisam existir
   * sempre — o teste e2e conta `.asset-card` e `.clip` depois do
   * reload, na landing. O Preview é uma instância só por vez e aparece
   * nos passos 1, 2 e 5.
   */
  const stepBody = (i: number) => {
    if (i === 0)
      return (
        <>
          <MediaLibrary
            assets={project.assets}
            onImport={importFiles}
            onRelink={relink}
            busy={busy}
            onDeleteAsset={deleteAsset}
            assetUsageCount={(id) => usageCounts[id] ?? 0}
          />
          {stepFooter(0)}
        </>
      );
    if (i === 1)
      return (
        <>
          <div className="wizard-preview wizard-preview-compact">
            <Preview {...previewProps} />
          </div>
          {activeCaption && (
            <p className="wizard-preview-caption">{activeCaption}</p>
          )}
          <label className="srt-import">
            Importar legendas SRT
            <input
              aria-label="Importar legendas SRT"
              hidden
              type="file"
              accept=".srt,.vtt"
              onChange={(e) => {
                if (e.target.files?.[0])
                  void importCaptions(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </label>
          {story && (
            <SessionsPanel story={story} session="legendas" {...panelProps} />
          )}
          {stepFooter(1)}
        </>
      );
    if (i === 2)
      return (
        <>
          <div className="wizard-preview">
            <Preview {...previewProps} />
          </div>
          <ClipAdjustments
            clip={selectedClip}
            locked={locked}
            onChange={updateClip}
            onBegin={begin}
            onEnd={end}
          />
          {story && (
            <SessionsPanel story={story} session="cortes" {...panelProps} />
          )}
          <details className="timeline-details">
            <summary>Ver timeline</summary>
            <Timeline {...timelineProps} />
          </details>
          {stepFooter(2)}
        </>
      );
    if (i === 3 || i === 4) {
      const session = (["transicoes", "audio"] as const)[i - 3];
      const option = AUTO_OPTION[session];
      return (
        <>
          <div className="wizard-auto-option">
            <span className="wizard-auto-check" aria-hidden="true">
              ✓
            </span>
            <div>
              <strong>{option.title}</strong>
              <span>{option.note}</span>
            </div>
            <span className="wizard-auto-seal">Selecionado</span>
          </div>
          {story && (
            <SessionsPanel story={story} session={session} {...panelProps} />
          )}
          {stepFooter(i)}
        </>
      );
    }
    return (
      <>
        <div className="wizard-preview wizard-preview-hero">
          <Preview {...previewProps} />
        </div>
        {story && (
          <SessionsPanel story={story} session="publicacao" {...panelProps} />
        )}
        {stepFooter(5)}
      </>
    );
  };
  const stepWidthClass = (i: number) => {
    if (focus) return "wizard-card-xwide";
    if (i === 5) return "wizard-card-xwide";
    if (i === 2) return "wizard-card-wide";
    return "";
  };

  if (!loaded) return <div className="loading">Abrindo seu estúdio…</div>;
  return (
    <div className={`wizard-shell ${focus ? "wizard-focus" : ""}`}>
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
            Edite seu vídeo passo a passo: importe, legende, corte e
            publique.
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
            aria-label={`Passo ${i + 1} de 6: ${meta.label}`}
          >
            {stepBody(i)}
          </section>
        ))}
      </main>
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
