import { VIDEO_TRANSITIONS, type VideoJoin, type VideoTransitionId } from "../editor/videoTransitions";
import { sectionTime } from "./VideoSections";

export function VideoTransitionPanel({ joins, selected, value, onSelect, onChange, onPreview }: {
  joins: VideoJoin[]; selected?: VideoJoin; value?: VideoTransitionId;
  onSelect: (id: string) => void; onChange: (id: VideoTransitionId) => void; onPreview: () => void;
}) {
  return <section className="sessions-panel" aria-label="Transições">
    <div className="session-body">
      <h2>Transições</h2>
      <p className="panel-tip">Escolha como a imagem passa de um trecho pro outro. O áudio e a duração não mudam.</p>
      {selected ? <>
        <label className="timed-field">Entre quais trechos?
          <select aria-label="Emenda entre trechos" value={selected.id} onChange={e => onSelect(e.currentTarget.value)}>
            {joins.map(join => <option key={join.id} value={join.id}>Trecho {join.leftNumber} → {join.rightNumber} · {sectionTime(join.at)}</option>)}
          </select>
        </label>
        <div className="caption-model-grid transition-grid" role="group" aria-label="Tipo de transição">
          {VIDEO_TRANSITIONS.map(({ id, label, description }) => {
            const active = (value ?? "none") === id;
            return <button type="button" key={id} aria-label={label} aria-pressed={active}
              className={active ? "caption-model-active" : ""} onClick={() => onChange(id)}>
              <span className="transition-sample" data-transition={id} aria-hidden="true" />
              <strong>{label}</strong>
              <small>{description}</small>
            </button>;
          })}
        </div>
        <button className="primary" type="button" onClick={onPreview}>Ver a passagem</button>
      </> : <p className="panel-tip">Ainda não há dois trechos seguidos. Você pode voltar e dividir o vídeo ou continuar sem transição.</p>}
    </div>
  </section>;
}
