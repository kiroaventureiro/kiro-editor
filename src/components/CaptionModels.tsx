import { COLOR_MODEL_IDS, DEFAULT_LETTER_STYLE, LETTER_STYLES, LETTER_STYLE_IDS, type LetterStyle, type LetterStyleId } from "../editor/letterStyles";

export function CaptionModels({ selected, hasCaptions, onSelect, onPreview }: {
  selected?: LetterStyleId; hasCaptions: boolean;
  onSelect: (id: LetterStyleId) => void; onPreview: () => void;
}) {
  const tile = (id: LetterStyleId) => {
    const { label, family, weight, color, outline, background, palette }: LetterStyle = LETTER_STYLES[id];
    const active = id === (selected ?? DEFAULT_LETTER_STYLE);
    return <button key={id} type="button" aria-label={label} aria-pressed={active}
      className={active ? "caption-model-active" : ""} onClick={() => onSelect(id)}>
      <span className="caption-model-sample" aria-hidden="true">
        <span style={{ color, fontFamily: family, fontWeight: weight, backgroundColor: background,
          textShadow: `0 2px 2px ${outline}, 0 0 3px ${outline}` }}>A sua história</span>
      </span>
      <strong>{label}</strong>
      {palette && <span className="caption-palette" aria-hidden="true">
        {palette.map(ink => <i key={ink} style={{ backgroundColor: ink }} />)}
      </span>}
    </button>;
  };
  return <section className="sessions-panel" aria-label="Modelos de legenda">
    <div className="session-body">
      <h2>Modelos de legenda</h2>
      <div className="caption-model-grid" role="group" aria-label="Estilos de legenda">
        {LETTER_STYLE_IDS.map(tile)}
      </div>
      <h3 className="caption-colors-title" id="caption-colors-title">Cores que mudam</h3>
      <p className="panel-tip">A cor muda ao longo da frase. Frases muito curtas ficam com uma só cor.</p>
      <div className="caption-model-grid" role="group" aria-labelledby="caption-colors-title">
        {COLOR_MODEL_IDS.map(tile)}
      </div>
      {!hasCaptions && <p className="panel-tip">Você já pode escolher um modelo. Gere ou importe legendas para vê-lo no vídeo.</p>}
      <button className="primary" onClick={onPreview} disabled={!hasCaptions}>Ver modelo no vídeo</button>
    </div>
  </section>;
}
