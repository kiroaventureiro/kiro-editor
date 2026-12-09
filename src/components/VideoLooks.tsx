import type { ReactNode } from "react";
import { DEFAULT_VIDEO_LOOK, LOOK_CONTROLS, normalizeVideoLook, type VideoLook } from "../editor/videoLooks";

const PRESETS: { label: string; patch: Partial<VideoLook> }[] = [
  { label: "Original", patch: {} },
  { label: "Preto e branco", patch: { saturation: 0 } },
  { label: "Cores vivas", patch: { saturation: 135, contrast: 110 } },
];

export function VideoLooks({ look, onChange, onPreview, canPreview, children }: {
  look?: VideoLook;
  onChange: (look: VideoLook) => void;
  onPreview: () => void;
  canPreview: boolean;
  children?: ReactNode;
}) {
  const current = normalizeVideoLook(look);
  return <section className="sessions-panel video-looks" aria-label="Efeitos do vídeo">
    <div className="session-body">
      <h2>Efeitos do vídeo</h2>
      <p className="panel-tip">Ajuste a imagem do vídeo. As legendas e os textos não mudam.</p>
      {children}
      <div className="look-presets" role="group" aria-label="Estilos do vídeo">
        {PRESETS.map(({ label, patch }) => {
          const value = { ...DEFAULT_VIDEO_LOOK, ...patch };
          const active = LOOK_CONTROLS.every(({ id }) => current[id] === value[id]);
          return <button key={label} type="button" aria-pressed={active}
            className={active ? "caption-model-active" : ""} onClick={() => onChange(value)}>{label}</button>;
        })}
      </div>
      <div className="look-controls">
        {LOOK_CONTROLS.map(({ id, min, max, label }) => (
          <label className="look-control" key={id}>
            <span>{label}</span>
            <output>{current[id]}%</output>
            <input type="range" min={min} max={max} value={current[id]}
              aria-label={label} aria-valuetext={`${current[id]}%`}
              onChange={e => onChange({ ...current, [id]: e.currentTarget.valueAsNumber })} />
          </label>
        ))}
      </div>
      <button type="button" className="primary" onClick={onPreview} disabled={!canPreview}>Ver ajustes no vídeo</button>
    </div>
  </section>;
}
