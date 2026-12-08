import { DEFAULT_LETTER_STYLE, LETTER_STYLES, LETTER_STYLE_IDS, type LetterStyleId } from "../editor/letterStyles";

export function CaptionModels({ selected, hasCaptions, onSelect, onPreview }: {
  selected?: LetterStyleId; hasCaptions: boolean;
  onSelect: (id: LetterStyleId) => void; onPreview: () => void;
}) {
  return <section className="sessions-panel" aria-label="Modelos de legenda">
    <div className="session-body">
      <h2>Modelos de legenda</h2>
      <p className="panel-tip">Escolha o visual das legendas da fala. O texto e o tempo de cada frase continuam iguais.</p>
      <div className="caption-model-grid" role="group" aria-label="Estilos de legenda">
        {LETTER_STYLE_IDS.map(id => {
          const { label, family, weight, color, outline } = LETTER_STYLES[id];
          const background = id === "destaque" ? LETTER_STYLES.destaque.background : undefined;
          const active = id === (selected ?? DEFAULT_LETTER_STYLE);
          return <button key={id} type="button" aria-label={label} aria-pressed={active}
            className={active ? "caption-model-active" : ""} onClick={() => onSelect(id)}>
            <span className="caption-model-sample" aria-hidden="true">
              <span style={{ color, fontFamily: family, fontWeight: weight, backgroundColor: background,
                textShadow: `0 2px 2px ${outline}, 0 0 3px ${outline}` }}>A sua história</span>
            </span>
            <strong>{label}</strong>
          </button>;
        })}
      </div>
      {!hasCaptions && <p className="panel-tip">Você já pode escolher um modelo. Gere ou importe legendas para vê-lo no vídeo.</p>}
      <button className="primary" onClick={onPreview} disabled={!hasCaptions}>Ver modelo no vídeo</button>
    </div>
  </section>;
}
