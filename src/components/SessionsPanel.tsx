/**
 * Painéis das sessões (estrutura v2): uma decisão por tela, o mínimo
 * possível no card — o resto acontece por trás.
 *
 * Corte seco — a proposta (antes → depois, quantos silêncios saíram),
 * "Ver o vídeo" para assistir ao corte e aprovar, ou não cortar.
 * Velocidade — presets de um toque, com a duração nova; as legendas
 * acompanham sozinhas. Volume — um controle só (Baixo · Normal · Alto);
 * a música baixa sozinha durante a fala. Cortes — um cartão por beat
 * inteiro, a chave com transição / corte seco, registro de cortes com
 * Restaurar. Legendas — revisão do texto que aparece na tela, um trecho
 * por vez (o vídeo já está pronto: não se escreve fala). Publicação —
 * check da história com "Ir para o beat", capa por beat, preset com
 * dimensões e formato real, legenda + hashtags, exportar.
 */
import { useState } from "react";
import { type SessionId } from "../editor/sessions";
import {
  activeEpisode,
  allBeats,
  beatStartTime,
  checkStory,
  type Beat,
  type BeatKind,
  type Episode,
  type Scene,
  type Story,
} from "../editor/story";
import {
  DEFAULT_DRY_CUT_OPTIONS,
  selectDryCutRanges,
  type DryCutOptions,
  type DryCutProposal,
} from "../editor/drycut";
import {
  SPEED_PRESETS,
  VOLUME_LEVELS,
  type VolumeLevel,
} from "../editor/ritmo";
import { presetById, presetsFor } from "../editor/exportPresets";
import type { ProjectSettings } from "../editor/types";

export interface ExportSummary {
  duration: number;
  format: string;
  presetLabel: string;
}

/** Estado do corte seco no card (o App é o dono; o painel só mostra). */
export interface DryCutPanelState {
  status: "working" | "proposed" | "no-cuts" | "applied" | "skipped" | "error";
  proposal?: DryCutProposal;
  basis?: string;
  error?: string;
  options: DryCutOptions;
}

export type TransitionMode = "corte-seco" | "com-transicao";

interface SessionsPanelProps {
  story: Story;
  session: SessionId;
  onUpdateBeat: (beatId: string, patch: Partial<Beat>) => void;
  onUpdateScene: (sceneId: string, patch: Partial<Scene>) => void;
  onUpdateEpisode: (patch: Partial<Episode>) => void;
  onCutBeat: (
    beatId: string,
    opts?: { confirmRequired?: boolean; confirmHook?: boolean; reason?: string },
  ) => void;
  onRestoreCut: (cutId: string) => void;
  onSelectBeat: (beatId: string) => void;
  /** Abrir a revisão em tela cheia no beat escolhido. */
  onPreviewBeat: (beatId: string) => void;
  onGoToBeat: (beatId: string) => void;
  onOpenExport: () => void;
  presetId: string;
  aspectRatio: ProjectSettings["aspectRatio"];
  /** O formato do projeto mora aqui (junto ao preset) desde a revisão
   * radical-mínima: saiu do passo Importação, que é só a zona de importação. */
  onAspectChange: (r: ProjectSettings["aspectRatio"]) => void;
  aspectOptions: { value: ProjectSettings["aspectRatio"]; label: string }[];
  onPresetChange: (id: string) => void;
  recordingFormatLabel: string;
  exportSummary: ExportSummary | null;
  onCopyCaption: () => void;
  selectedBeatId: string | null;
  onBegin: () => void;
  onEnd: () => void;
  /**
   * Revisão do assistente (2026-12-06): a confirmação "exportar mesmo
   * assim" vive no App, não aqui — o rodapé do card de Publicação (o
   * botão primário do assistente) e o botão "Exportar episódio" do corpo
   * usam a mesma confirmação, e o App é quem decide abrir o diálogo.
   */
  exportConfirm: boolean;
  onExportConfirmChange: (v: boolean) => void;
  // ---- estrutura v2 ----
  /** O corte seco (proposta, análise, erro) — null quando não há vídeo. */
  dryCut: DryCutPanelState | null;
  /** Optar por não cortar os silêncios e seguir para Velocidade. */
  onDryCutSkip: () => void;
  /** Abrir a revisão em tela cheia do vídeo com o corte aplicado. */
  onDryCutReview: () => void;
  onDryCutManual: () => void;
  dryCutVideo: Beat | null;
  excludedCuts: number[];
  onDryCutToggle: (index: number) => void;
  /** Desfazer o corte seco aplicado (restaura os silêncios). */
  onDryCutUndoAll: () => void;
  /** Recalcular a proposta (depois de mudar o "Avançado"). */
  onDryCutAdvanced: (opts: DryCutOptions) => void;
  /** A velocidade escolhida (undefined = ainda não escolhida). */
  speed: number | undefined;
  onSpeedChange: (speed: number) => void;
  /** Duração do episódio com a velocidade dada (para a linha do card). */
  durationForSpeed: (speed: number) => number;
  /** O nível de volume escolhido (undefined = ainda não escolhido). */
  volumeLevel: VolumeLevel | undefined;
  onVolumeChange: (level: VolumeLevel) => void;
  /** Como as cenas emendam no passo Cortes. */
  transitionMode: TransitionMode;
  onTransitionModeChange: (mode: TransitionMode) => void;
  /** Abrir a revisão em tela cheia do vídeo (qualquer passo). */
  onReviewVideo: () => void;
}

const KIND_LABELS: Record<BeatKind, string> = {
  fala: "Fala",
  reacao: "Reação",
  piada: "Piada",
  silencio: "Silêncio",
  musica: "Música",
  texto: "Texto",
};

const cutTime = (n: number) => `${n.toFixed(2).replace(".", ",")} s`;
const fmt = (n: number) => `${n.toFixed(1).replace(".", ",")} s`;

export default function SessionsPanel(props: SessionsPanelProps) {
  const { story, session } = props;
  const episode = activeEpisode(story);
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null);
  const [cutReason, setCutReason] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const cutBeat = (beat: Beat) => {
    if ((beat.required || beat.hook) && pendingConfirm !== beat.id) {
      setPendingConfirm(beat.id);
      setCutReason("");
      return;
    }
    setPendingConfirm(null);
    props.onCutBeat(beat.id, {
      confirmRequired: true,
      confirmHook: true,
      reason: cutReason.trim() || undefined,
    });
    setCutReason("");
  };

  const suggested = props.dryCut?.proposal;
  const sourceIn = props.dryCutVideo?.clip.sourceIn ?? 0;
  const cutSpeed = props.dryCutVideo?.clip.speed ?? 1;
  const chosen = suggested && selectDryCutRanges(
    suggested, suggested.cuts.filter((_, i) => !props.excludedCuts.includes(i)), cutSpeed,
  );
  const canRecalculate = props.dryCut?.status === "proposed" || props.dryCut?.status === "no-cuts";

  return (
    <section className="sessions-panel" aria-label="Sessão">
      {session === "corte-seco" && (
        <div className="session-body">
          {!props.dryCut && <p className="panel-tip">Importe um vídeo para procurar pausas no áudio.</p>}
          {allBeats(story).filter((b) => b.clip.type === "video" && b.clip.assetId).length > 1 &&
            props.dryCut?.status !== "applied" && (
            <p className="panel-tip">Esta análise é do primeiro clipe de vídeo da montagem.</p>
          )}
          {props.dryCut?.status === "working" && (
            <p className="working-pill" role="status">
              <span className="working-dot" aria-hidden="true" />
              Analisando o áudio…
            </p>
          )}
          {props.dryCut?.status === "error" && (
            <p className="panel-tip" role="status">
              {props.dryCut.error ?? "Não consegui analisar o áudio. Nada foi alterado."}
            </p>
          )}
          {props.dryCut?.status === "no-cuts" && (
            <p className="panel-tip" role="status">
              Não encontrei pausas seguras para cortar automaticamente. Nada foi alterado.
              A análise procura áudio bem baixo e preserva as bordas da fala. Música, ruído ou pausas curtas podem impedir a detecção.
            </p>
          )}
          {props.dryCut?.status === "proposed" && suggested && chosen && (
            <>
              <p className="drycut-result" aria-live="polite">
                {chosen.silenceCount === 0 ? "Nenhum trecho selecionado" : <>
                  {cutTime(chosen.originalDuration)} → {cutTime(chosen.newDuration)} ·{" "}
                  {cutTime(chosen.removedSeconds)} a menos
                </>}
              </p>
              <p className="panel-tip">
                {suggested.silenceCount} {suggested.silenceCount === 1 ? "pausa sugerida" : "pausas sugeridas"}.
                Desmarque os trechos que quiser manter. Nada foi cortado ainda.
              </p>
              <ul className="drycut-ranges" aria-label="Pausas sugeridas no clipe">
                {suggested.cuts.map((cut, index) => (
                  <li key={cut.start}>
                    <label>
                      <input type="checkbox" checked={!props.excludedCuts.includes(index)} onChange={() => props.onDryCutToggle(index)} />
                      {cutTime((cut.start - sourceIn) / cutSpeed)} a {cutTime((cut.end - sourceIn) / cutSpeed)}
                    </label>
                  </li>
                ))}
              </ul>
              <button className="primary" disabled={!chosen.cuts.length} onClick={props.onDryCutReview}>
                Ver o vídeo com os cortes
              </button>
            </>
          )}
          {props.dryCut && props.dryCut.status !== "working" && props.dryCut.status !== "applied" && (
            <div className="manual-cut-marks">
              {props.dryCutVideo && <button onClick={props.onDryCutManual}>Marcar trechos manualmente</button>}
              {props.dryCut.status !== "skipped" && <button onClick={props.onDryCutSkip}>Não cortar os silêncios</button>}
            </div>
          )}
          {canRecalculate && props.dryCut && (
              <details
                className="advanced-details"
                open={advancedOpen}
                onToggle={(e) =>
                  setAdvancedOpen(
                    (e.target as HTMLDetailsElement).open,
                  )
                }
              >
                <summary>Avançado</summary>
                <label>
                  Silêncio mínimo para cortar (s)
                  <input
                    aria-label="Silêncio mínimo para cortar em segundos"
                    type="number"
                    min={0.3}
                    max={3}
                    step={0.1}
                    value={props.dryCut.options.minSilence}
                    onChange={(e) =>
                      props.onDryCutAdvanced({
                        ...props.dryCut!.options,
                        minSilence: Math.min(3, Math.max(0.3, Number(e.target.value) || DEFAULT_DRY_CUT_OPTIONS.minSilence)),
                      })
                    }
                  />
                </label>
                <label>
                  Margem ao redor da fala (s)
                  <input
                    aria-label="Margem de segurança ao redor da fala em segundos"
                    type="number"
                    min={0}
                    max={1}
                    step={0.1}
                    value={props.dryCut.options.margin}
                    onChange={(e) =>
                      props.onDryCutAdvanced({
                        ...props.dryCut!.options,
                        margin: Math.min(1, Math.max(0, Number(e.target.value))),
                      })
                    }
                  />
                </label>
                <button
                  onClick={() =>
                    props.onDryCutAdvanced(DEFAULT_DRY_CUT_OPTIONS)
                  }
                >
                  Voltar ao padrão
                </button>
              </details>
          )}
          {props.dryCut?.status === "applied" && props.dryCut.proposal && (
            <>
              <p className="drycut-result">
                ✓ Corte aplicado:{" "}
                {fmt(props.dryCut.proposal.originalDuration)} →{" "}
                {fmt(props.dryCut.proposal.newDuration)}
              </p>
              <p className="panel-tip">
                {props.dryCut.proposal.silenceCount}{" "}
                {props.dryCut.proposal.silenceCount === 1 ? "trecho removido" : "trechos removidos"}.
                O vídeo original não foi alterado.
              </p>
              <button onClick={props.onDryCutUndoAll}>
                Desfazer o corte seco
              </button>
            </>
          )}
          {props.dryCut?.status === "skipped" && (
            <>
              <p className="panel-tip">
                Você optou por não cortar os silêncios — o vídeo segue
                inteiro.
              </p>
              {chosen && chosen.cuts.length > 0 && <button onClick={props.onDryCutReview}>
                Rever a proposta
              </button>}
            </>
          )}
        </div>
      )}

      {session === "velocidade" && (
        <div className="session-body">
          <div className="speed-presets" role="group" aria-label="Velocidade">
            {SPEED_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={props.speed === preset}
                className={props.speed === preset ? "active" : ""}
                onClick={() => props.onSpeedChange(preset)}
              >
                {String(preset).replace(".", ",")}×
              </button>
            ))}
          </div>
          <p className="panel-tip">
            {props.speed !== undefined
              ? `${fmt(props.durationForSpeed(1))} → ${fmt(props.durationForSpeed(props.speed))}`
              : "Escolha uma velocidade — 1× é o ritmo original."}
          </p>
          <p className="panel-tip">As legendas acompanham sozinhas.</p>
          {props.speed !== undefined && (
            <button className="primary" onClick={props.onReviewVideo}>
              Ver o vídeo
            </button>
          )}
        </div>
      )}

      {session === "volume" && (
        <div className="session-body">
          <div className="volume-levels" role="group" aria-label="Volume">
            {(Object.keys(VOLUME_LEVELS) as VolumeLevel[]).map((level) => (
              <button
                key={level}
                type="button"
                aria-pressed={props.volumeLevel === level}
                className={props.volumeLevel === level ? "active" : ""}
                onClick={() => props.onVolumeChange(level)}
              >
                {level === "baixo"
                  ? "Baixo"
                  : level === "normal"
                    ? "Normal"
                    : "Alto"}
              </button>
            ))}
          </div>
          <p className="panel-tip">
            {props.volumeLevel === "alto"
              ? "A voz fica mais alta que a música."
              : props.volumeLevel === "baixo"
                ? "A voz fica mais baixa — a música acompanha."
                : "A voz fica clara por cima da música. A música baixa sozinha durante a fala."}
          </p>
          {props.volumeLevel !== undefined && (
            <button className="primary" onClick={props.onReviewVideo}>
              Ver o vídeo
            </button>
          )}
        </div>
      )}

      {session === "cortes" && (
        <div className="session-body">
          <p className="panel-tip">
            Cada cartão é um beat inteiro — uma fala, uma reação, uma piada.
            Cortar tira o beat inteiro, nunca metade da fala. Tudo que é
            cortado fica no registro abaixo e pode voltar com um clique.
          </p>
          <div className="transition-toggle" role="group" aria-label="Transição entre cenas">
            <button
              type="button"
              aria-pressed={props.transitionMode === "corte-seco"}
              className={props.transitionMode === "corte-seco" ? "active" : ""}
              onClick={() => props.onTransitionModeChange("corte-seco")}
            >
              Corte seco
            </button>
            <button
              type="button"
              aria-pressed={props.transitionMode === "com-transicao"}
              className={props.transitionMode === "com-transicao" ? "active" : ""}
              onClick={() => props.onTransitionModeChange("com-transicao")}
            >
              Com transição
            </button>
          </div>
          <p className="panel-tip">
            {props.transitionMode === "com-transicao"
              ? "As cenas emendam com fade (dissolve) de 0,3 s."
              : "As cenas emendam direto, sem transição."}
          </p>
          <button className="primary" onClick={props.onReviewVideo}>
            Ver o vídeo
          </button>
          {episode.scenes.map((scene, si) => (
            <fieldset key={scene.id} className="scene-block">
              <legend>
                Cena {si + 1} · {scene.title}
              </legend>
              {scene.beats.map((beat) => (
                <div
                  key={beat.id}
                  className={`beat-card ${props.selectedBeatId === beat.id ? "beat-selected" : ""}`}
                >
                  <div>
                    <strong>{beat.text.trim() || "(beat sem texto)"}</strong>
                    <small>
                      {" "}
                      · {KIND_LABELS[beat.kind]} ·{" "}
                      {beat.clip.duration.toFixed(1)} s
                      {beat.required ? " · obrigatório" : ""}
                      {beat.hook ? " · gancho" : ""}
                      {beat.kind === "silencio" ? " · candidato a corte" : ""}
                    </small>
                  </div>
                  <div className="beat-actions">
                    <button onClick={() => props.onPreviewBeat(beat.id)}>
                      Ver na prévia
                    </button>
                    {pendingConfirm === beat.id ? (
                      <span className="cut-confirm">
                        <span className="cut-confirm-text">
                          {beat.required
                            ? "Beat obrigatório: cortar deixa a cena incompleta."
                            : "Este é o gancho dos 2 primeiros segundos."}
                        </span>
                        <input
                          aria-label="Motivo do corte"
                          placeholder="Motivo do corte (opcional)"
                          value={cutReason}
                          onChange={(e) => setCutReason(e.target.value)}
                        />
                        <button
                          className="danger"
                          onClick={() => cutBeat(beat)}
                        >
                          Cortar mesmo assim
                        </button>
                        <button onClick={() => setPendingConfirm(null)}>
                          Cancelar
                        </button>
                      </span>
                    ) : (
                      <button
                        onClick={() => cutBeat(beat)}
                        title={
                          beat.required
                            ? "Beat obrigatório — o editor vai pedir confirmação"
                            : beat.hook
                              ? "Gancho — o editor vai pedir confirmação"
                              : "Cortar este beat inteiro"
                        }
                      >
                        Cortar beat
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {!scene.beats.length && (
                <p className="panel-tip">Nenhum beat nesta cena.</p>
              )}
            </fieldset>
          ))}
          <fieldset className="scene-block cut-log">
            <legend>Registro de cortes</legend>
            {story.cutLog.filter((c) => !c.restored).length === 0 && (
              <p className="panel-tip">
                Nenhum corte ainda — quando você cortar um beat, ele aparece
                aqui e pode voltar com Restaurar, no lugar exato.
              </p>
            )}
            {story.cutLog
              .filter((c) => !c.restored)
              .map((cut) => (
                <div key={cut.id} className="beat-card">
                  <div>
                    <strong>{cut.text.trim() || "(beat sem texto)"}</strong>
                    <small>
                      {" "}
                      · cortado em{" "}
                      {new Date(cut.at).toLocaleString("pt-BR")}
                      {cut.wasRequired ? " · era obrigatório" : ""}
                      {cut.wasHook ? " · era o gancho" : ""}
                      {cut.reason ? ` · motivo: ${cut.reason}` : ""}
                    </small>
                  </div>
                  <button onClick={() => props.onRestoreCut(cut.id)}>
                    Restaurar
                  </button>
                </div>
              ))}
            {story.cutLog.some((c) => c.restored) && (
              <details>
                <summary>
                  Cortes restaurados (
                  {story.cutLog.filter((c) => c.restored).length})
                </summary>
                {story.cutLog
                  .filter((c) => c.restored)
                  .map((cut) => (
                    <p key={cut.id} className="panel-tip">
                      {cut.text.trim() || "(beat sem texto)"} — restaurado.
                    </p>
                  ))}
              </details>
            )}
          </fieldset>
        </div>
      )}

      {session === "legendas" && (
        <div className="session-body">
          <p className="panel-tip">
            O vídeo já está pronto — aqui você só revisa o texto que
            aparece na tela, um trecho por vez. A legenda nasce do que já
            foi dito no vídeo; edite o texto e a prévia mostra na hora.
          </p>
          <div className="caption-review">
            {allBeats(story).map((beat) => {
              const start = beatStartTime(story, beat.id) ?? beat.clip.start;
              const text = beat.caption?.text ?? beat.text;
              return (
                <div className="caption-row" key={beat.id}>
                  <span className="caption-row-time">
                    {start.toFixed(1)} s · {KIND_LABELS[beat.kind]}
                  </span>
                  <input
                    aria-label={`Legenda do beat ${beat.kind} em ${start.toFixed(1)} segundos`}
                    value={text}
                    onFocus={props.onBegin}
                    onBlur={props.onEnd}
                    onChange={(e) =>
                      props.onUpdateBeat(beat.id, {
                        text: e.target.value,
                        caption: e.target.value.trim()
                          ? { text: e.target.value, styleId: "reel" }
                          : null,
                      })
                    }
                  />
                </div>
              );
            })}
          </div>
          <p className="panel-tip">
            O SRT importado cai aqui, um texto por trecho.
          </p>
          <button className="primary" onClick={props.onReviewVideo}>
            Ver o vídeo
          </button>
        </div>
      )}

      {session === "publicacao" && (
        <div className="session-body">
          <p className="panel-tip">
            O check da história lista exatamente o que falta antes de
            publicar — episódio, cena e beat.
          </p>
          <StoryCheck story={story} onGoToBeat={props.onGoToBeat} />
          <PublicationBody {...props} episode={episode} exportConfirm={props.exportConfirm} setExportConfirm={props.onExportConfirmChange} />
        </div>
      )}
    </section>
  );
}

function StoryCheck({
  story,
  onGoToBeat,
}: {
  story: Story;
  onGoToBeat: (beatId: string) => void;
}) {
  const issues = checkStory(story);
  if (!issues.length)
    return (
      <p className="panel-tip">
        ✓ História pronta: cenas com os beats obrigatórios, gancho nos 2
        primeiros segundos e falas com legenda.
      </p>
    );
  return (
    <ul className="story-check">
      {issues.map((issue, i) => (
        <li key={i} className={`issue-${issue.level}`}>
          <strong>{issue.level === "erro" ? "Falta: " : "Atenção: "}</strong>
          {issue.message}{" "}
          {issue.beatId && (
            <button onClick={() => onGoToBeat(issue.beatId!)}>
              Ir para o beat
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function PublicationBody(
  props: SessionsPanelProps & {
    episode: Episode;
    exportConfirm: boolean;
    setExportConfirm: (v: boolean) => void;
  },
) {
  const { story, episode } = props;
  const issues = checkStory(story);
  const errors = issues.filter((i) => i.level === "erro");
  const beats = allBeats(story);
  const defaultCover =
    beats.find((b) => b.required) ?? beats[0];
  const coverId = episode.coverBeatId ?? defaultCover?.id;
  const preset = presetById(props.presetId);
  const captionText = `${episode.caption ?? ""}\n${episode.hashtags ?? ""}`.trim();
  const captionLength = captionText.length;

  const exportNow = () => {
    // A confirmação de "exportar mesmo assim" (quando o check tem erros)
    // é decidida pelo App, em onOpenExport — o rodapé do card de
    // Publicação usa a mesma decisão.
    props.onOpenExport();
  };

  return (
    <>
      <label>
        Capa do episódio
        <span className="field-hint">
          O quadro que aparece antes do play. Clique num beat para ver o
          quadro na prévia.
        </span>
        <span className="cover-picker">
          {beats.map((beat) => (
            <button
              key={beat.id}
              type="button"
              className={coverId === beat.id ? "cover-option active" : "cover-option"}
              aria-pressed={coverId === beat.id}
              onClick={() => {
                props.onUpdateEpisode({ coverBeatId: beat.id });
                props.onSelectBeat(beat.id);
              }}
            >
              {beat.text.trim().slice(0, 40) || "(beat sem texto)"} ·{" "}
              {beat.clip.duration.toFixed(1)} s
            </button>
          ))}
          {!beats.length && (
            <span className="panel-tip">Nenhum beat ainda.</span>
          )}
        </span>
      </label>
      <label>
        Formato
        <select
          aria-label="Formato do projeto"
          value={props.aspectRatio}
          onChange={(e) =>
            props.onAspectChange(
              e.target.value as ProjectSettings["aspectRatio"],
            )
          }
        >
          {props.aspectOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="field-hint">
          O formato da montagem — o preset abaixo segue ele.
        </span>
      </label>
      <label>
        Preset de exportação
        <select
          aria-label="Preset de exportação"
          value={props.presetId}
          onChange={(e) => props.onPresetChange(e.target.value)}
        >
          {presetsFor(props.aspectRatio).map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <span className="field-hint">
          Saída: {preset.width} × {preset.height} ·{" "}
          {props.recordingFormatLabel} (neste navegador) ·{" "}
          {preset.description}
        </span>
      </label>
      <label>
        Legenda do post
        <textarea
          rows={3}
          value={episode.caption ?? ""}
          placeholder="A legenda que acompanha o vídeo na publicação…"
          onFocus={props.onBegin}
          onBlur={props.onEnd}
          onChange={(e) => props.onUpdateEpisode({ caption: e.target.value })}
        />
      </label>
      <label>
        Hashtags
        <input
          value={episode.hashtags ?? ""}
          placeholder="#anime #desenho #cartoon"
          onFocus={props.onBegin}
          onBlur={props.onEnd}
          onChange={(e) => props.onUpdateEpisode({ hashtags: e.target.value })}
        />
        <span className="field-hint">
          {captionLength} / 2200 caracteres
        </span>
      </label>
      {props.exportConfirm && errors.length > 0 && (
        <p className="panel-tip">
          ⚠ Ainda há {errors.length} erro(s) no check. Exportar mesmo assim
          pode publicar um episódio incompleto.
        </p>
      )}
      <button className="primary" onClick={exportNow}>
        {props.exportConfirm && errors.length
          ? "Exportar mesmo assim"
          : "Exportar episódio"}
      </button>
      {props.exportConfirm && errors.length > 0 && (
        <button onClick={() => props.setExportConfirm(false)}>
          Voltar e corrigir
        </button>
      )}
      {props.exportSummary && (
        <div className="export-summary">
          <p>
            ✓ Vídeo exportado: {props.exportSummary.duration.toFixed(1)} s ·{" "}
            {props.exportSummary.format} ·{" "}
            {props.exportSummary.presetLabel}
          </p>
          <button onClick={props.onCopyCaption}>Copiar legenda</button>
          <p className="panel-tip">
            Cole a legenda no Instagram, TikTok ou YouTube Shorts.
          </p>
        </div>
      )}
    </>
  );
}
