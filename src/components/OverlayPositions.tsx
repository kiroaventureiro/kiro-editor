import { useState } from "react";
import { OVERLAY_POSITIONS, type OverlayPosition } from "../editor/overlayPosition";
import type { TimedText } from "../editor/timedText";

function PositionOptions({ label, current, onChange }: {
  label: string; current: OverlayPosition; onChange: (position: OverlayPosition) => void;
}) {
  return <div className="caption-model-grid overlay-position-grid" role="group" aria-label={label}>
    {OVERLAY_POSITIONS.map(({ id, label }) => <button type="button" key={id}
      aria-pressed={current === id} className={current === id ? "caption-model-active" : ""}
      onClick={() => onChange(id)}>
      <span className="overlay-position-icon" data-position={id} aria-hidden="true"><i /></span>
      <strong>{label}</strong>
    </button>)}
  </div>;
}

export function OverlayPositions({ captions, texts, captionPosition, onCaptionChange, onTextChange, onPreview }: {
  captions: boolean; texts: TimedText[]; captionPosition?: OverlayPosition;
  onCaptionChange: (position: OverlayPosition) => void;
  onTextChange: (id: string, position: OverlayPosition) => void;
  onPreview: (textId?: string) => void;
}) {
  const [selectedId, setSelectedId] = useState("");
  const selected = texts.find(c => c.id === selectedId) ?? texts[0];
  return <section className="sessions-panel" aria-label="Posição na tela">
    <div className="session-body">
      <h2>Posição na tela</h2>
      <p className="panel-tip">Escolha onde aparecem as legendas e cada texto que você adicionou.</p>
      <h3 className="caption-colors-title">Legendas da fala</h3>
      <PositionOptions label="Posição das legendas" current={captionPosition ?? "bottom"} onChange={onCaptionChange} />
      {captions ? <button type="button" onClick={() => onPreview()}>Ver posição da legenda</button>
        : <p className="panel-tip">Você pode escolher agora e gerar as legendas depois.</p>}
      <h3 className="caption-colors-title">Texto manual</h3>
      {selected ? <>
        <label className="timed-field">Qual texto?
          <select value={selected.id} onChange={e => setSelectedId(e.target.value)}>
            {texts.map(c => <option key={c.id} value={c.id}>{c.text.slice(0, 55)}</option>)}
          </select>
        </label>
        <PositionOptions label="Posição do texto manual" current={selected.position ?? "top"}
          onChange={position => onTextChange(selected.id, position)} />
        <button type="button" onClick={() => onPreview(selected.id)}>Ver posição do texto</button>
      </> : <p className="panel-tip">Se quiser mover um título ou aviso, adicione-o no card Texto primeiro.</p>}
    </div>
  </section>;
}
