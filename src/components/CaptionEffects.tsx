import { ArrowUp, Circle, Minus, ScanLine } from "lucide-react";
import { CAPTION_EFFECTS, type CaptionEffectId } from "../editor/captionEffects";

const icons = { none: Minus, fade: Circle, rise: ArrowUp, pop: ScanLine };

export function CaptionEffects({ selected, hasCaptions, onSelect, onPreview }: {
  selected?: CaptionEffectId; hasCaptions: boolean;
  onSelect: (id: CaptionEffectId) => void; onPreview: () => void;
}) {
  return <section className="sessions-panel" aria-label="Efeitos de legenda">
    <div className="session-body">
      <h2>Efeitos de legenda</h2>
      <p className="panel-tip">Escolha como a legenda se mexe. A letra e a cor ficam como você escolheu em Modelos.</p>
      <div className="caption-model-grid caption-effect-grid" role="group" aria-label="Movimento da legenda">
        {CAPTION_EFFECTS.map(({ id, label, description }) => {
          const Icon = icons[id];
          const active = id === (selected ?? "none");
          return <button key={id} type="button" aria-label={label} aria-describedby={`effect-note-${id}`} aria-pressed={active}
            className={active ? "caption-model-active" : ""} onClick={() => onSelect(id)}>
            <Icon size={18} aria-hidden="true" />
            <strong>{label}</strong>
            <span id={`effect-note-${id}`}>{description}</span>
          </button>;
        })}
      </div>
      {!hasCaptions && <p className="panel-tip">Você já pode escolher um efeito. Gere ou importe legendas para vê-lo no vídeo.</p>}
      <button className="primary" onClick={onPreview} disabled={!hasCaptions}>Ver efeito no vídeo</button>
    </div>
  </section>;
}
