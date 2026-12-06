/**
 * Barra e painéis das sessões (Fase 0): Escrita, Cortes e Publicação
 * funcionam; Transições, Legendas e Áudio rodam como padrões automáticos
 * do canal (a sessão própria vem na Fase 2).
 *
 * Uma decisão por tela: cada sessão mostra só o que ela decide, e a barra
 * mostra o estado de cada uma (feita ✓, em andamento, aviso ⚠).
 */
import { useState } from "react";
import {
  SESSION_META,
  SESSION_ORDER,
  sessionStatus,
  type SessionId,
} from "../editor/sessions";
import {
  activeEpisode,
  checkStory,
  type Beat,
  type Scene,
  type Story,
} from "../editor/story";
import { presetsFor } from "../editor/exportPresets";

interface SessionsPanelProps {
  story: Story;
  session: SessionId;
  onSession: (s: SessionId) => void;
  onUpdateBeat: (beatId: string, patch: Partial<Beat>) => void;
  onUpdateScene: (sceneId: string, patch: Partial<Scene>) => void;
  onCutBeat: (
    beatId: string,
    opts?: { confirmRequired?: boolean; confirmHook?: boolean },
  ) => void;
  onRestoreCut: (cutId: string) => void;
  onSelectBeat: (beatId: string) => void;
  onOpenExport: () => void;
  presetId: string;
  aspectRatio: import("../editor/types").ProjectSettings["aspectRatio"];
  onPresetChange: (id: string) => void;
  onBegin: () => void;
  onEnd: () => void;
}

export default function SessionsPanel(props: SessionsPanelProps) {
  const { story, session, onSession } = props;
  const episode = activeEpisode(story);
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null);

  const cutBeat = (beat: Beat) => {
    if ((beat.required || beat.hook) && pendingConfirm !== beat.id) {
      setPendingConfirm(beat.id);
      return;
    }
    setPendingConfirm(null);
    props.onCutBeat(beat.id, {
      confirmRequired: true,
      confirmHook: true,
    });
  };

  return (
    <section className="sessions-panel" aria-label="Sessões da história">
      <div className="session-bar" role="tablist" aria-label="Sessões">
        {SESSION_ORDER.map((id) => {
          const meta = SESSION_META[id];
          const status = sessionStatus(story, id);
          const active = id === session;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={active}
              disabled={!meta.available}
              title={meta.available ? undefined : meta.autoNote}
              className={`session-tab ${active ? "active" : ""} status-${status}`}
              onClick={() => onSession(id)}
            >
              <span className="session-number">{meta.shortcut}</span>
              {meta.label}
              <span className="session-status" aria-label={status}>
                {status === "feita" ? "✓" : status === "aviso" ? "⚠" : "•"}
              </span>
              {!meta.available && <small> automático</small>}
            </button>
          );
        })}
      </div>

      {session === "escrita" && (
        <div className="session-body">
          <p className="panel-tip">
            Episódio <strong>{episode.title}</strong> — escreva as falas de
            cada cena. O gancho é o primeiro beat: o que faz o espectador
            ficar nos 2 primeiros segundos.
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
                <div key={beat.id} className="beat-row">
                  <span className="beat-kind">{beat.kind}</span>
                  <textarea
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
                  <label className="beat-check">
                    <input
                      type="checkbox"
                      checked={beat.hook}
                      onChange={(e) =>
                        props.onUpdateBeat(beat.id, {
                          hook: e.target.checked,
                        })
                      }
                    />
                    Gancho
                  </label>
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
              ))}
              {!scene.beats.length && (
                <p className="panel-tip">
                  Esta cena ainda não tem beats. Importe um vídeo e adicione
                  à timeline para criar os beats, ou escreva o roteiro e
                  importe a mídia depois.
                </p>
              )}
            </fieldset>
          ))}
        </div>
      )}

      {session === "cortes" && (
        <div className="session-body">
          <p className="panel-tip">
            Cada cartão é um beat inteiro — uma fala, uma reação, uma piada.
            Cortar tira o beat inteiro, nunca metade da fala. Tudo que é
            cortado fica no registro abaixo e pode voltar com um clique.
          </p>
          {episode.scenes.map((scene, si) => (
            <fieldset key={scene.id} className="scene-block">
              <legend>
                Cena {si + 1} · {scene.title}
              </legend>
              {scene.beats.map((beat) => (
                <div key={beat.id} className="beat-card">
                  <div>
                    <strong>{beat.text.trim() || "(beat sem texto)"}</strong>
                    <small>
                      {" "}
                      · {beat.kind} · {beat.clip.duration.toFixed(1)} s
                      {beat.required ? " · obrigatório" : ""}
                      {beat.hook ? " · gancho" : ""}
                    </small>
                  </div>
                  <div className="beat-actions">
                    <button onClick={() => props.onSelectBeat(beat.id)}>
                      Ver na timeline
                    </button>
                    {pendingConfirm === beat.id ? (
                      <>
                        <button
                          className="danger"
                          onClick={() => cutBeat(beat)}
                        >
                          Cortar mesmo assim
                        </button>
                        <button onClick={() => setPendingConfirm(null)}>
                          Cancelar
                        </button>
                      </>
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
          {story.cutLog.filter((c) => !c.restored).length > 0 && (
            <fieldset className="scene-block cut-log">
              <legend>Registro de cortes</legend>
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
                      </small>
                    </div>
                    <button onClick={() => props.onRestoreCut(cut.id)}>
                      Restaurar
                    </button>
                  </div>
                ))}
            </fieldset>
          )}
        </div>
      )}

      {session === "publicacao" && (
        <div className="session-body">
          <p className="panel-tip">
            O check da história lista exatamente o que falta antes de
            publicar — episódio, cena e beat.
          </p>
          <StoryCheck story={story} onSelectBeat={props.onSelectBeat} />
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
          </label>
          <button className="primary" onClick={props.onOpenExport}>
            Exportar episódio
          </button>
        </div>
      )}
    </section>
  );
}

function StoryCheck({
  story,
  onSelectBeat,
}: {
  story: Story;
  onSelectBeat: (beatId: string) => void;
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
            <button onClick={() => onSelectBeat(issue.beatId!)}>
              Ir para o beat
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
