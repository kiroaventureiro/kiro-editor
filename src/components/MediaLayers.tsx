import { useEffect, useRef, useState } from "react";
import type { Clip } from "../editor/types";
import { sectionLabel, sectionTime } from "./VideoSections";
import "./MediaLayers.css";

export interface MediaLayerView {
  id: string;
  name: string;
  kind: "video" | "image";
  start: number;
  duration: number;
  x: number;
  y: number;
  scale: number;
  outside?: boolean;
  chromaKey?: "green";
}

interface InsertMediaProps {
  sections: Clip[];
  sectionId: string;
  onSelectSection: (id: string) => void;
  items: MediaLayerView[];
  onImport: (file: File) => Promise<void>;
  onRemove: (id: string) => void;
  canAdd: boolean;
}

const kindLabel = (kind: MediaLayerView["kind"]) => kind === "image" ? "Foto" : "Vídeo";

export function InsertMediaCard({ sections, sectionId, onSelectSection, items, onImport, onRemove, canAdd }: InsertMediaProps) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const add = async (file: File) => {
    if (!canAdd || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await onImport(file);
      if (mounted.current) setNotice("Mídia inserida. Para mover na tela, vá para Camadas.");
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "Não foi possível inserir esta mídia.");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return <section className="sessions-panel media-layers-card" aria-label="Inserir mídia">
    <div className="session-body">
      <h2>Inserir mídia</h2>
      {canAdd ? <>
        <p className="panel-tip">Coloque uma foto ou vídeo por cima, sem mudar o som original.</p>
        {sections.length > 1 && <label className="timed-field">Onde aparece?
          <select disabled={busy} value={sections.some(clip => clip.id === sectionId) ? sectionId : ""}
            onChange={e => onSelectSection(e.currentTarget.value)}>
            <option value="">Vídeo inteiro</option>
            {sections.map((clip, index) => <option key={clip.id} value={clip.id}>{sectionLabel(clip, index)}</option>)}
          </select>
        </label>}
        <label className="srt-import media-layer-import" data-disabled={busy}>
          {busy ? "Inserindo…" : "Escolher foto ou vídeo"}
          <input type="file" aria-label="Escolher foto ou vídeo" accept="image/*,video/*,.mov,.mp4,.webm" disabled={busy}
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void add(file);
            }} />
        </label>
      </> : <p className="panel-tip">Importe o vídeo principal primeiro.</p>}
      {notice && <p className="panel-tip" role="status">{notice}</p>}
      {error && <p className="panel-tip" role="alert">{error}</p>}
      {items.length > 0 && <ul className="media-layer-items" aria-label="Mídias inseridas">
        {items.map(item => <li key={item.id}>
          <span><strong>{item.name}</strong>
            <small>{kindLabel(item.kind)} · {item.outside ? "fora do vídeo" : item.duration > 0
              ? `${sectionTime(item.start)} a ${sectionTime(item.start + item.duration)}` : sectionTime(item.start)}</small>
          </span>
          <button type="button" disabled={busy} aria-label={`Remover ${item.name}`} onClick={() => {
            onRemove(item.id);
            setNotice("");
            setError("");
          }}>Remover</button>
        </li>)}
      </ul>}
    </div>
  </section>;
}

interface MediaLayersProps {
  items: MediaLayerView[];
  selectedId: string;
  onSelect: (id: string) => void;
  onChange: (id: string, patch: { x?: number; y?: number; scale?: number; chromaKey?: "green" }) => void;
  onReorder: (id: string, direction: -1 | 1) => void;
  onReview: (id: string) => void;
}

const VERTICAL = [
  { value: -24, label: "Em cima" },
  { value: 0, label: "No meio" },
  { value: 24, label: "Embaixo" },
] as const;
const SIZES = [
  { value: .33, label: "Pequeno" },
  { value: .5, label: "Médio" },
  { value: .66, label: "Grande" },
] as const;

export function MediaLayersCard({ items, selectedId, onSelect, onChange, onReorder, onReview }: MediaLayersProps) {
  const active = items.filter(item => !item.outside);
  const selected = active.find(item => item.id === selectedId) ?? active.at(-1);
  const index = active.findIndex(item => item.id === selected?.id);
  return <section className="sessions-panel media-layers-card" aria-label="Camadas">
    <div className="session-body">
      <h2>Camadas</h2>
      {selected ? <>
        {active.length > 1 && <label className="timed-field">Qual camada?
          <select value={selected.id} onChange={e => onSelect(e.currentTarget.value)}>
            {active.map(item => <option key={item.id} value={item.id}>
              {kindLabel(item.kind)}: {item.name} · {sectionTime(item.start)}
            </option>)}
          </select>
        </label>}
        <div className="media-layer-options" role="group" aria-label="Posição da camada">
          <strong>Posição na tela</strong>
          {VERTICAL.map(({ value, label }) => <button key={value} type="button"
            aria-pressed={selected.y === value} onClick={() => onChange(selected.id, { y: value })}>{label}</button>)}
        </div>
        <div className="media-layer-options" role="group" aria-label="Tamanho da camada">
          <strong>Tamanho</strong>
          {SIZES.map(({ value, label }) => <button key={value} type="button"
            aria-pressed={selected.scale === value} onClick={() => onChange(selected.id, { scale: value })}>{label}</button>)}
        </div>
        {active.length > 1 && <div className="section-actions" role="group" aria-label="Ordem das camadas inseridas">
          <button type="button" disabled={index === active.length - 1} onClick={() => onReorder(selected.id, 1)}>Trazer para frente</button>
          <button type="button" disabled={index === 0} onClick={() => onReorder(selected.id, -1)}>Enviar para trás</button>
        </div>}
        <div className="media-layer-background">
          <button type="button" aria-pressed={selected.chromaKey === "green"}
            onClick={() => onChange(selected.id, { chromaKey: selected.chromaKey === "green" ? undefined : "green" })}>
            Remover fundo verde
          </button>
          <p className="panel-tip">Para fotos ou vídeos gravados com fundo verde.</p>
        </div>
        <button className="primary" type="button" onClick={() => onReview(selected.id)}>Ver camada no vídeo</button>
      </> : <p className="panel-tip">{items.length > 0
        ? "As mídias inseridas estão fora do vídeo atual."
        : "Adicione uma foto ou um vídeo no card Inserir mídia."}</p>}
    </div>
  </section>;
}
