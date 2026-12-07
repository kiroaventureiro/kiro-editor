/**
 * Painéis das sessões (Fase 1): uma decisão por tela.
 *
 * Legendas — revisão do texto que aparece na tela, um trecho por vez.
 * O vídeo já está pronto: não se escreve fala, só se ajusta a legenda.
 * Cortes — um cartão por beat inteiro, reordenar dentro da cena e entre
 * cenas, registro de cortes sempre visível, com motivo e Restaurar.
 * Transições / Áudio — painéis "automático": mostram o padrão aplicado
 * e o que a sessão vai decidir na Fase 2 (sem botão morto).
 * Publicação — check da história com "Ir para o beat", capa por beat,
 * preset com dimensões e formato real, legenda + hashtags, exportar.
 */
import { useState } from "react";
import {
  SESSION_META,
  type SessionId,
} from "../editor/sessions";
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
import { presetById, presetsFor } from "../editor/exportPresets";
import type { ProjectSettings } from "../editor/types";

export interface ExportSummary {
  duration: number;
  format: string;
  presetLabel: string;
}

interface SessionsPanelProps {
  story: Story;
  session: SessionId;
  onUpdateBeat: (beatId: string, patch: Partial<Beat>) => void;
  onUpdateScene: (sceneId: string, patch: Partial<Scene>) => void;
  onUpdateEpisode: (patch: Partial<Episode>) => void;
  onMoveBeat: (beatId: string, direction: -1 | 1) => void;
  onMoveBeatToScene: (beatId: string, direction: -1 | 1) => void;
  onCutBeat: (
    beatId: string,
    opts?: { confirmRequired?: boolean; confirmHook?: boolean; reason?: string },
  ) => void;
  onRestoreCut: (cutId: string) => void;
  onSelectBeat: (beatId: string) => void;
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
}

const KIND_LABELS: Record<BeatKind, string> = {
  fala: "Fala",
  reacao: "Reação",
  piada: "Piada",
  silencio: "Silêncio",
  musica: "Música",
  texto: "Texto",
};

export default function SessionsPanel(props: SessionsPanelProps) {
  const { story, session } = props;
  const episode = activeEpisode(story);
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null);
  const [cutReason, setCutReason] = useState("");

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

  return (
    <section className="sessions-panel" aria-label="Sessão">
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
        </div>
      )}

      {session === "cortes" && (
        <div className="session-body">
          <p className="panel-tip">
            Cada cartão é um beat inteiro — uma fala, uma reação, uma piada.
            Cortar tira o beat inteiro, nunca metade da fala. Reordene com
            as setas; tudo que é cortado fica no registro abaixo e pode
            voltar com um clique.
          </p>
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
                    <button onClick={() => props.onSelectBeat(beat.id)}>
                      Ver na prévia
                    </button>
                    <button
                      aria-label="Mover beat para cima"
                      title="Mover beat para cima"
                      onClick={() => props.onMoveBeat(beat.id, -1)}
                    >
                      ↑
                    </button>
                    <button
                      aria-label="Mover beat para baixo"
                      title="Mover beat para baixo"
                      onClick={() => props.onMoveBeat(beat.id, 1)}
                    >
                      ↓
                    </button>
                    <button
                      aria-label="Mover beat para a cena anterior"
                      title="Mover beat para a cena anterior"
                      disabled={si === 0}
                      onClick={() => props.onMoveBeatToScene(beat.id, -1)}
                    >
                      ← cena
                    </button>
                    <button
                      aria-label="Mover beat para a cena seguinte"
                      title="Mover beat para a cena seguinte"
                      disabled={si === episode.scenes.length - 1}
                      onClick={() => props.onMoveBeatToScene(beat.id, 1)}
                    >
                      cena →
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

      {(session === "transicoes" || session === "audio") && (
        <div className="session-body">
          <p className="panel-tip">
            <strong>{SESSION_META[session].label} — automático</strong>
          </p>
          <p>{SESSION_META[session].autoNote}</p>
          <p className="panel-tip">
            {session === "transicoes" &&
              `Agora: ${episode.scenes.length} cena(s) ligadas por corte seco.`}
            {session === "audio" &&
              `Agora: ${allBeats(story).filter((b) => b.clip.type === "audio").length} clipe(s) de áudio, com o volume original.`}
          </p>
          <p className="panel-tip">{SESSION_META[session].autoFuture}</p>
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
