import { useState, type ReactNode } from "react";
import type { TimedText } from "../editor/timedText";

export type SpeechState = { status: "reading" | "download" | "working" | "result"; message?: string };
const stamp = (t: number) => `${t.toFixed(2).replace(".", ",")} s`;
const decimal = (s: string) => Number(s.trim().replace(",", "."));

export function SpeechPanel({ cues, stale, state, available, onGenerate, onCancel, onChange, onPreview, onImport }: {
  cues: TimedText[]; stale: boolean; state: SpeechState | null; available: boolean;
  onGenerate: () => void; onCancel: () => void;
  onChange: (cues: TimedText[]) => void; onPreview: () => void; onImport: (file: File) => void;
}) {
  const busy = state && state.status !== "result";
  const message = state?.status === "reading" ? "Lendo o áudio da montagem…"
    : state?.status === "download" ? "Carregando o modelo de português. Na primeira vez pode demorar…"
      : state?.status === "working" ? "Identificando as falas e seus tempos…" : state?.message;
  return <section className="sessions-panel" aria-label="Legendas da fala">
    <div className="session-body">
      <h2>Legendas automáticas</h2>
      <p className="panel-tip">Transforme a fala do vídeo em legendas em português. O áudio fica no aparelho; na primeira vez, é preciso internet para baixar o modelo.</p>
      <button className="primary" disabled={!!busy || !available} onClick={() => {
        if (!cues.length || stale || window.confirm("Gerar de novo substitui as legendas desta lista, incluindo as correções. Continuar?")) onGenerate();
      }}>{cues.length && !stale ? "Gerar legendas de novo" : "Gerar legendas"}</button>
      {busy && <button onClick={onCancel}>Cancelar geração</button>}
      {!available && <p className="panel-tip">Importe um vídeo para gerar legendas.</p>}
      {message && <p className="panel-tip" role="status">{message}</p>}
      {stale && <p className="panel-tip" role="status">A duração ou os cortes mudaram. Gere as legendas novamente para sincronizar com a nova montagem.</p>}
      {!stale && cues.length > 0 && <>
        <div className="caption-review">
          {cues.map((cue, i) => <div className="caption-row" key={cue.id}>
            <label className="caption-row-time" htmlFor={`fala-${cue.id}`}>{stamp(cue.start)} a {stamp(cue.end)}</label>
            <textarea id={`fala-${cue.id}`} aria-label={`Legenda ${i + 1}`} maxLength={400} value={cue.text}
              onChange={e => onChange(cues.map(c => c.id === cue.id ? { ...c, text: e.target.value } : c))} />
            <button type="button" aria-label={`Remover legenda ${i + 1}`} onClick={() => onChange(cues.filter(c => c.id !== cue.id))}>Remover</button>
          </div>)}
        </div>
        <button onClick={onPreview}>Ver o vídeo com legendas</button>
      </>}
      <label className="srt-import">
        Importar legendas SRT
        <input aria-label="Importar legendas SRT" hidden type="file" accept=".srt,.vtt" onChange={e => {
          const file = e.target.files?.[0];
          if (file && (!cues.length || stale || window.confirm("Importar substitui as legendas atuais. Continuar?"))) onImport(file);
          e.target.value = "";
        }} />
      </label>
    </div>
  </section>;
}

export function TextPanel({ cues, duration, onChange, onPreview, children }: {
  cues: TimedText[]; duration: number; onChange: (cues: TimedText[]) => void; onPreview: () => void; children?: ReactNode;
}) {
  const [text, setText] = useState(""), [start, setStart] = useState("0"),
    [end, setEnd] = useState("3"), [error, setError] = useState(""), [id, setId] = useState<string | null>(null);
  const clear = () => { setText(""); setStart("0"); setEnd(String(Math.min(3, Math.max(0, duration)))); setId(null); setError(""); };
  return <section className="sessions-panel" aria-label="Texto manual">
    <div className="session-body">
      <h2>Texto</h2>
      <p className="panel-tip">Escreva um título, aviso ou chamada na parte de cima do vídeo. Isso não altera as legendas da fala.</p>
      <label className="timed-field">Texto na tela
        <textarea value={text} maxLength={120} onChange={e => setText(e.target.value)} rows={2} placeholder="Ex.: Episódio novo!" />
      </label>
      <div className="timed-row">
        <label className="timed-field">Início (s)<input inputMode="decimal" value={start} onChange={e => setStart(e.target.value)} /></label>
        <label className="timed-field">Fim (s)<input inputMode="decimal" value={end} onChange={e => setEnd(e.target.value)} /></label>
      </div>
      {duration > 0 && <p className="panel-tip">Duração da montagem: {stamp(duration)}.</p>}
      {error && <p className="panel-tip" role="alert">{error}</p>}
      <button className="primary" disabled={!text.trim() || duration <= 0} onClick={() => {
        const a = decimal(start), b = decimal(end);
        if (!start.trim() || !end.trim() || !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a || b > duration + .005) {
          setError("Escolha um início e um fim dentro da duração do vídeo."); return;
        }
        if (cues.some(c => c.id !== id && b > c.start && a < c.end)) {
          setError("Esse intervalo já tem um texto manual. Ajuste o tempo ou edite aquele texto."); return;
        }
        onChange([...cues.filter(c => c.id !== id), { id: id ?? crypto.randomUUID(), start: a, end: Math.min(b, duration), text: text.trim() }].sort((x,y) => x.start - y.start));
        clear();
      }}>{id ? "Salvar texto" : "Adicionar texto"}</button>
      {id && <button onClick={clear}>Cancelar edição</button>}
      {cues.length > 0 && <>
        <ul className="drycut-ranges">
          {cues.map(cue => <li key={cue.id}>
            <span>{stamp(cue.start)} a {stamp(cue.end)} · {cue.text}</span>
            <button onClick={() => { setId(cue.id); setText(cue.text); setStart(String(cue.start)); setEnd(String(cue.end)); setError(""); }}>Editar</button>
            <button onClick={() => { onChange(cues.filter(c => c.id !== cue.id)); if (id === cue.id) clear(); }}>Remover</button>
          </li>)}
        </ul>
        <button onClick={onPreview}>Ver o vídeo com texto</button>
      </>}
      {children}
    </div>
  </section>;
}
