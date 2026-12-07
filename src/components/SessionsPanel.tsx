/**
 * Painéis das sessões (Fase 1): uma decisão por tela.
 *
 * Escrita — roteiro e falas, gancho exclusivo, tipo do beat, legenda na
 * tela, adicionar beat/cena.
 * Cortes — um cartão por beat inteiro, reordenar dentro da cena e entre
 * cenas, registro de cortes sempre visível, com motivo e Restaurar.
 * Transições / Legendas / Áudio — painéis "automático": mostram o padrão
 * aplicado e o que a sessão vai decidir na Fase 2 (sem botão morto).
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
  onAddBeat: (sceneId: string) => void;
  onAddScene: () => void;
  onSetHook: (beatId: string) => void;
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

  const focusBeatText = (beatId: string) => {
    document.getElementById(`beat-text-${beatId}`)?.focus();
  };

  return (
    <section className="sessions-panel" aria-label="Sessão">
      {session === "escrita" && (
        <div className="session-body">
          <p className="panel-tip">
            Episódio <strong>{episode.title}</strong> — escreva as falas de
            cada cena. O gancho é o primeiro beat: o que faz o espectador
            ficar nos 2 primeiros segundos. Um beat pode nascer sem mídia:
            escreva o roteiro e importe o vídeo depois.
          </p>
          {episode.scenes.map((scene, si) => (
            <fieldset key={scene.id} className="scene-block">
              <legend>
                Cena {si + 1} · {scene.title}
              </legend>
              <label>
                Título da cena
                <input
                  value={scene.title}
                  onFocus={props.onBegin}
                  onBlur={props.onEnd}
                  onChange={(e) =>
                    props.onUpdateScene(scene.id, { title: e.target.value })
                  }
                />
              </label>
              <label>
                O que esta cena precisa entregar?
                <input
                  value={scene.purpose}
                  placeholder="Ex.: revelar que o fantasma é o cachorro"
                  onFocus={props.onBegin}
                  onBlur={props.onEnd}
                  onChange={(e) =>
                    props.onUpdateScene(scene.id, { purpose: e.target.value })
                  }
                />
              </label>
              {scene.beats.map((beat) => (
                <div
                  key={beat.id}
                  className={`beat-row ${props.selectedBeatId === beat.id ? "beat-selected" : ""}`}
                >
                  <div className="beat-row-top">
                    <select
                      aria-label="Tipo do beat"
                      value={beat.kind}
                      onChange={(e) =>
                        props.onUpdateBeat(beat.id, {
                          kind: e.target.value as BeatKind,
                        })
                      }
                    >
                      {(Object.keys(KIND_LABELS) as BeatKind[]).map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                    <button
                      className={beat.hook ? "hook-on" : ""}
                      aria-pressed={beat.hook}
                      title="Marcar este beat como o gancho dos 2 primeiros segundos"
                      onClick={() => props.onSetHook(beat.id)}
                    >
                      {beat.hook ? "★ Gancho" : "Marcar gancho"}
                    </button>
                    <label className="beat-check">
                      <input
                        type="checkbox"
                        checked={beat.required}
                        onChange={(e) =>
                          props.onUpdateBeat(beat.id, {
                            required: e.target.checked,
                          })
                        }
                      />
                      Obrigatório
                    </label>
                    <span className="beat-duration">
                      {beat.clip.duration.toFixed(1)} s
                    </span>
                    {story.characters.length > 0 && (
                      <select
                        aria-label="Personagem do beat"
                        value={beat.speakerId ?? ""}
                        onChange={(e) =>
                          props.onUpdateBeat(beat.id, {
                            speakerId: e.target.value || undefined,
                          })
                        }
                      >
                        <option value="">Sem personagem</option>
                        {story.characters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <textarea
                    id={`beat-text-${beat.id}`}
                    aria-label={`Fala do beat (${beat.kind})`}
                    rows={2}
                    value={beat.text}
                    placeholder="A fala, a reação ou a piada deste beat…"
                    onFocus={props.onBegin}
                    onBlur={props.onEnd}
                    onChange={(e) =>
                      props.onUpdateBeat(beat.id, { text: e.target.value })
                    }
                  />
                  {beat.kind === "fala" && !beat.text.trim() && (
                    <p className="beat-warning">
                      ⚠ Falta a fala deste beat.{" "}
                      <button onClick={() => focusBeatText(beat.id)}>
                        Escrever agora
                      </button>
                    </p>
                  )}
                  <label className="beat-caption-label">
                    Legenda na tela
                    <input
                      value={
                        beat.caption?.text ??
                        (beat.kind === "fala" ? beat.text : "")
                      }
                      placeholder="Padrão: a própria fala"
                      onFocus={props.onBegin}
                      onBlur={props.onEnd}
                      onChange={(e) =>
                        props.onUpdateBeat(beat.id, {
                          caption: e.target.value.trim()
                            ? { text: e.target.value, styleId: "reel" }
                            : null,
                        })
                      }
                    />
                  </label>
                  {beat.speechStart !== undefined &&
                    beat.speechEnd !== undefined && (
                      <small className="beat-speech">
                        Fala em {beat.speechStart.toFixed(1)}–
                        {beat.speechEnd.toFixed(1)} s do clipe — aparar fora
                        desse intervalo.
                      </small>
                    )}
                  {beat.clip.type === "video" && !beat.clip.assetId && (
                    <small className="beat-speech">
                      Sem mídia ainda — importe o vídeo na Biblioteca e
                      adicione à timeline.
                    </small>
                  )}
                </div>
              ))}
              {!scene.beats.length && (
                <p className="panel-tip">
                  Esta cena ainda não tem beats.
                </p>
              )}
              <button onClick={() => props.onAddBeat(scene.id)}>
                + Adicionar beat
              </button>
            </fieldset>
          ))}
          <button className="primary" onClick={props.onAddScene}>
            + Nova cena
          </button>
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

      {(session === "transicoes" ||
        session === "legendas" ||
        session === "audio") && (
        <div className="session-body">
          <p className="panel-tip">
            <strong>{SESSION_META[session].label} — automático</strong>
          </p>
          <p>{SESSION_META[session].autoNote}</p>
          <p className="panel-tip">
            {session === "transicoes" &&
              `Agora: ${episode.scenes.length} cena(s) ligadas por corte seco.`}
            {session === "legendas" &&
              `Agora: ${allBeats(story).filter((b) => b.caption || (b.kind === "fala" && b.text.trim())).length} fala(s) com legenda na tela, no estilo Reel do canal.`}
            {session === "audio" &&
              `Agora: ${allBeats(story).filter((b) => b.clip.type === "audio").length} clipe(s) de áudio, com o volume original.`}
          </p>
          {session === "legendas" && (
            <div className="caption-review">
              {allBeats(story).map((beat) => {
                const start = beatStartTime(story, beat.id) ?? beat.clip.start;
                const text = beat.caption?.text ?? beat.text;
                return (
                  <div className="caption-row" key={beat.id}>
                    <span className="caption-row-time">
                      {start.toFixed(1)} s · {beat.kind}
                    </span>
                    <input
                      aria-label={`Legenda do beat ${beat.kind} em ${start.toFixed(1)} segundos`}
                      value={text}
                      onChange={(e) => props.onUpdateBeat(beat.id, { text: e.target.value })}
                    />
                  </div>
                );
              })}
            </div>
          )}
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
