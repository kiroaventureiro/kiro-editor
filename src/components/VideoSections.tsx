import type { Clip } from "../editor/types";

export const sectionTime = (n: number) => n.toFixed(2).replace(".", ",") + " s";
export const sectionLabel = (clip: Clip, index: number) =>
  `Trecho ${index + 1} · ${sectionTime(clip.start)} a ${sectionTime(clip.start + clip.duration)}`;

export function VideoSections({ clips, selected, onSelect, onMark, onText, onVisual, onUndo }: {
  clips: Clip[]; selected?: Clip;
  onSelect: (id: string) => void; onMark: () => void; onText: () => void; onVisual: () => void; onUndo?: () => void;
}) {
  return <section className="sessions-panel" aria-label="Dividir vídeo">
    <div className="session-body">
      <h2>Dividir vídeo</h2>
      <p className="panel-tip">Separe o vídeo em trechos sem apagar nada. Depois, você pode colocar uma frase ou mudar o visual só no trecho escolhido.</p>
      {selected ? <>
        <label className="timed-field">Qual trecho?
          <select aria-label="Qual trecho?" value={selected.id} onChange={e => onSelect(e.currentTarget.value)}>
            {clips.map((clip, i) => <option key={clip.id} value={clip.id}>{sectionLabel(clip, i)}</option>)}
          </select>
        </label>
        <button type="button" className="primary" onClick={onMark}>Escolher ponto de divisão</button>
        {onUndo && <button type="button" onClick={onUndo}>Desfazer última divisão</button>}
        <div className="section-actions">
          <button type="button" onClick={onText}>Frase neste trecho</button>
          <button type="button" onClick={onVisual}>Visual deste trecho</button>
        </div>
      </> : <p className="panel-tip">Importe um vídeo para começar.</p>}
    </div>
  </section>;
}
