/**
 * Ajustes do clipe (Fase 1): substitui o Inspector do 0.5.
 *
 * O Inspector some — as decisões foram para o topo (formato) e para as
 * sessões. O que sobra de ajuste fino do clipe vive aqui, num disclosure
 * logo abaixo do canvas: posição, enquadramento, volume, velocidade,
 * fades, movimento e texto. Nada de abas; um só lugar, sempre no mesmo
 * lugar.
 */
import type { Clip } from "../editor/types";

interface Props {
  clip?: Clip;
  locked: boolean;
  onChange: (p: Partial<Clip>) => void;
  onBegin: () => void;
  onEnd: () => void;
}

export default function ClipAdjustments({ clip, locked, onChange, onBegin, onEnd }: Props) {
  const range = (
    label: string,
    key: keyof Clip,
    min: number,
    max: number,
    step: number,
    fallback: number,
  ) => (
    <label className="control" key={key}>
      <span>
        {label}
        <b>{Number(Number(clip?.[key] ?? fallback).toFixed(2))}</b>
      </span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number(clip?.[key] ?? fallback)}
        onPointerDown={onBegin}
        onPointerUp={onEnd}
        onPointerCancel={onEnd}
        onBlur={onEnd}
        onChange={(e) => onChange({ [key]: Number(e.target.value) })}
      />
    </label>
  );

  return (
    <details className="clip-adjustments" open={!!clip}>
      <summary>
        Ajustes do clipe selecionado
        {clip ? ` — ${clip.name}` : " (selecione um clipe na timeline)"}
      </summary>
      {!clip ? (
        <p className="panel-tip">
          Selecione um clipe na timeline para ajustar posição, tamanho,
          volume, velocidade e fades. As decisões da história (o que fica,
          a ordem, a legenda) são das sessões, acima.
        </p>
      ) : (
        <fieldset disabled={locked} className="clip-adjustments-body">
          <label>
            Nome
            <input
              aria-label="Nome da cena"
              value={clip.name}
              onFocus={onBegin}
              onBlur={onEnd}
              onChange={(e) => onChange({ name: e.target.value })}
            />
          </label>
          {clip.type === "text" && (
            <>
              <label>
                Texto
                <textarea
                  aria-label="Texto do título"
                  value={clip.text ?? ""}
                  onFocus={onBegin}
                  onBlur={onEnd}
                  onChange={(e) => onChange({ text: e.target.value })}
                />
              </label>
              {range("Tamanho", "fontSize", 2, 20, 0.5, 6)}
              <label className="color-control">
                Cor
                <input
                  aria-label="Cor do texto"
                  type="color"
                  value={clip.color ?? "#ffffff"}
                  onChange={(e) => onChange({ color: e.target.value })}
                />
              </label>
            </>
          )}
          {clip.type !== "text" && (
            <>
              {range("Volume", "volume", 0, 1, 0.01, 1)}
              {clip.assetId && (
                <label>
                  Velocidade
                  <select
                    aria-label="Velocidade"
                    value={clip.speed ?? 1}
                    onChange={(e) => onChange({ speed: Number(e.target.value) })}
                  >
                    {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((n) => (
                      <option key={n} value={n}>{n}×</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          {clip.type !== "audio" && (
            <>
              {range("Horizontal", "x", -100, 100, 1, 0)}
              {range("Vertical", "y", -100, 100, 1, 0)}
              {range("Escala", "scale", 0.1, 4, 0.05, 1)}
              {range("Rotação", "rotation", -180, 180, 1, 0)}
              {range("Opacidade", "opacity", 0, 1, 0.01, 1)}
              <small>Você também pode arrastar diretamente no canvas.</small>
            </>
          )}
          {range("Entrada suave", "fadeIn", 0, Math.min(5, clip.duration / 2), 0.1, 0)}
          {range("Saída suave", "fadeOut", 0, Math.min(5, clip.duration / 2), 0.1, 0)}
          {clip.type !== "audio" && (
            <>
              {range("Escala final", "endScale", 0.1, 4, 0.05, clip.scale ?? 1)}
              {range("Horizontal final", "endX", -100, 100, 1, clip.x ?? 0)}
              {range("Vertical final", "endY", -100, 100, 1, clip.y ?? 0)}
              <button
                onClick={() =>
                  onChange({ endScale: undefined, endX: undefined, endY: undefined })
                }
              >
                Remover movimento
              </button>
            </>
          )}
          <details className="inspector-section">
            <summary>Roteiro da cena</summary>
            <textarea
              aria-label="Roteiro da cena"
              placeholder="Ação, narração, personagens e referências desta cena…"
              value={clip.notes ?? ""}
              onFocus={onBegin}
              onBlur={onEnd}
              onChange={(e) => onChange({ notes: e.target.value })}
            />
          </details>
        </fieldset>
      )}
    </details>
  );
}
