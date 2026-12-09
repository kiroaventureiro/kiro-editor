import { useState, type ReactNode } from "react";
import { LETTER_STYLE_IDS, LETTER_STYLES, type LetterStyleId } from "../editor/letterStyles";
import type { SpeechQuality } from "../editor/transcription";
import type { TimedText } from "../editor/timedText";

export type SpeechState = { status: "reading" | "download" | "working" | "result"; message?: string; quality?: SpeechQuality };
const stamp = (t: number) => `${t.toFixed(2).replace(".", ",")} s`;
const decimal = (s: string) => Number(s.trim().replace(",", "."));

export function SpeechPanel({ cues, stale, state, available, onGenerate, onCancel, onChange, onPreview, onImport }: {
  cues: TimedText[]; stale: boolean; state: SpeechState | null; available: boolean;
  onGenerate: (quality: SpeechQuality) => void; onCancel: () => void;
  onChange: (cues: TimedText[]) => void; onPreview: () => void; onImport: (file: File) => void;
}) {
  const [quality, setQuality] = useState<SpeechQuality>("fast");
  const busy = state && state.status !== "result";
  const message = state?.status === "reading" ? "Lendo o áudio da montagem…"
    : state?.status === "download" ? state.quality === "accurate" ? "Carregando o modelo maior de português…" : "Carregando o modelo de português. Na primeira vez pode demorar…"
      : state?.status === "working" ? "Identificando as falas e seus tempos…" : state?.message;
  return <section className="sessions-panel" aria-label="Legendas da fala">
    <div className="session-body">
      <h2>Legendas automáticas</h2>
      <p className="panel-tip">Transforme a fala do vídeo em legendas em português. O áudio fica no aparelho; na primeira vez, é preciso internet para baixar o modelo.</p>
      <label className="timed-field">Modo de transcrição
        <select value={quality} disabled={!!busy} onChange={e => setQuality(e.target.value === "accurate" ? "accurate" : "fast")}>
          <option value="fast">Rápido</option>
          <option value="accurate">Mais precisão</option>
        </select>
      </label>
      {quality === "accurate" && <p className="panel-tip">Usa um modelo maior (cerca de 80 MB no primeiro uso) e pode demorar mais.</p>}
      <button className="primary" disabled={!!busy || !available} onClick={() => {
        if (!cues.length || stale || window.confirm("Gerar de novo substitui as legendas desta lista, incluindo as correções. Continuar?")) onGenerate(quality);
      }}>{cues.length && !stale ? "Gerar legendas de novo" : "Gerar legendas"}</button>
      {busy && <button onClick={onCancel}>Cancelar geração</button>}
      {!available && <p className="panel-tip">Importe um vídeo para gerar legendas.</p>}
      {message && <p className="panel-tip" role="status">{message}</p>}
      {stale && <p className="panel-tip" role="status">A duração ou os cortes mudaram. Gere as legendas novamente para sincronizar com a nova montagem.</p>}
      {!stale && cues.length > 0 && <>
        <p className="panel-tip">Toque numa legenda para corrigir o que saiu errado. O tempo da fala não muda.</p>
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

export function TextPanel({ cues, duration, onChange, onPreview, segment, scopeControl }: {
  scopeControl?: ReactNode;
  segment?: { clipId: string; start: number; end: number; label: string };
  cues: TimedText[]; duration: number; onChange: (cues: TimedText[]) => void; onPreview: () => void;
}) {
  const [text, setText] = useState(""), [start, setStart] = useState(String(segment?.start ?? 0)),
    [end, setEnd] = useState(String(segment?.end ?? Math.min(duration || 3, 3))), [error, setError] = useState(""), [id, setId] = useState<string | null>(null);
  const [style, setStyle] = useState<LetterStyleId | "">("");
  const clear = () => { setStyle(""); setText(""); setStart(String(segment?.start ?? 0)); setEnd(String(segment?.end ?? Math.min(3, Math.max(0, duration)))); setId(null); setError(""); };
  return <section className="sessions-panel" aria-label="Texto manual">
    <div className="session-body">
      <h2>Texto</h2>
      <p className="panel-tip">Escreva um título, aviso ou chamada no vídeo. Isso não altera as legendas da fala.</p>
      {scopeControl}
      {segment && <p className="panel-tip">Tempo preenchido para {segment.label}. Você pode ajustar o início e o fim.</p>}
      <label className="timed-field">Texto na tela
        <textarea value={text} maxLength={120} onChange={e => setText(e.target.value)} rows={2} placeholder="Ex.: Episódio novo!" />
      </label>
      <label className="timed-field">Letra do texto
        <select value={style} onChange={e => setStyle(e.target.value as LetterStyleId | "")}>
          <option value="">Padrão</option>
          {LETTER_STYLE_IDS.map(value => <option key={value} value={value}>{LETTER_STYLES[value].label}</option>)}
        </select>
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
        const prior = cues.find(c => c.id === id);
        const sectionId = segment && Math.abs(a - segment.start) < .001 && Math.abs(b - segment.end) < .001
          ? segment.clipId : prior?.start === a && prior.end === b ? prior.sectionId : undefined;
        onChange([...cues.filter(c => c.id !== id), { id: id ?? crypto.randomUUID(), start: a, end: Math.min(b, duration),
          text: text.trim(), letterStyle: style || undefined, position: prior?.position, sectionId }].sort((x,y) => x.start - y.start));
        clear();
      }}>{id ? "Salvar texto" : "Adicionar texto"}</button>
      {id && <button onClick={clear}>Cancelar edição</button>}
      {cues.length > 0 && <>
        <ul className="drycut-ranges text-manual-list">
          {cues.map(cue => <li key={cue.id}>
            <span>{stamp(cue.start)} a {stamp(cue.end)} · {cue.text}</span>
            <button onClick={() => { setId(cue.id); setText(cue.text); setStyle(cue.letterStyle ?? ""); setStart(String(cue.start)); setEnd(String(cue.end)); setError(""); }}>Editar</button>
            <button onClick={() => { onChange(cues.filter(c => c.id !== cue.id)); if (id === cue.id) clear(); }}>Remover</button>
          </li>)}
        </ul>
        <button onClick={onPreview}>Ver o vídeo com texto</button>
      </>}
    </div>
  </section>;
}
