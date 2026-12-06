import { Plus, Trash2, Upload, Search, Link2 } from "lucide-react";
import { useState } from "react";
import type { MediaAsset, Track } from "../editor/types";
interface Props {
  tracks: Track[];
  targetTrack: string;
  onTargetTrack: (id: string) => void;
  assets: MediaAsset[];
  onImport: (files: FileList | null) => void;
  onAddToTimeline: (asset: MediaAsset) => void;
  onRelink: (id: string, file: File) => void;
  busy: boolean;
  /** Fase 1: texto e legendas vivem na Biblioteca (a barra de ferramentas sumiu). */
  onAddText: () => void;
  onImportCaptions: (file: File) => void;
  /** Fase 1: com história, as trilhas são geradas — o seletor de trilha some. */
  hideTargetTrack?: boolean;
  /**
   * Revisão do assistente (2026-12-06): excluir o vídeo da biblioteca.
   * `removeFromTimeline` é verdadeiro quando o asset está em uso na
   * montagem — aí o App corta os beats que usam ele (registro de cortes)
   * antes de excluir. Sem o handler, o botão de excluir não aparece.
   */
  onDeleteAsset?: (asset: MediaAsset, removeFromTimeline: boolean) => void;
  /** Quantos clipes da montagem usam cada asset (0 = pode sair direto). */
  assetUsageCount?: (assetId: string) => number;
}
export default function MediaLibrary({
  tracks,
  targetTrack,
  onTargetTrack,
  assets,
  onImport,
  onAddToTimeline,
  onRelink,
  busy,
  onAddText,
  onImportCaptions,
  hideTargetTrack,
  onDeleteAsset,
  assetUsageCount,
}: Props) {
  const [search, setSearch] = useState("");
  // Confirmação em dois passos no próprio card: o id do asset que está
  // pedindo confirmação de exclusão (null = nenhum).
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  return (
    <aside className="panel media-panel">
      <div className="panel-heading">
        <span className="eyebrow">SEU MATERIAL</span>
        <h2>
          Biblioteca <small>{assets.length}</small>
        </h2>
      </div>
      <label
        className={`import-dropzone ${busy ? "disabled" : ""}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) onImport(e.dataTransfer.files);
        }}
      >
        <Upload size={24} />
        <strong>{busy ? "Importando…" : "Importar arquivos"}</strong>
        <span>Ou arraste vídeos, imagens e áudios</span>
        <input
          aria-label="Importar mídia"
          hidden
          type="file"
          accept="video/*,audio/*,image/*"
          multiple
          disabled={busy}
          onChange={(e) => {
            onImport(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      <label className="search">
        <Search size={16} />
        <input
          aria-label="Buscar mídia"
          placeholder="Buscar na biblioteca"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="library-actions">
        <button onClick={onAddText}>Adicionar texto</button>
        <label className="button-like">
          Importar legendas SRT
          <input
            aria-label="Importar legendas SRT"
            hidden
            type="file"
            accept=".srt,.vtt"
            onChange={(e) => {
              if (e.target.files?.[0]) onImportCaptions(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {!hideTargetTrack && (
        <label className="target-track">
          Adicionar à trilha
          <select
            aria-label="Trilha de destino"
            value={targetTrack}
            onChange={(e) => onTargetTrack(e.target.value)}
          >
            {tracks
              .filter((t) => !t.locked && t.type !== "text")
              .map((t) => (
                <option value={t.id} key={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
          <small>Áudios usam uma trilha de áudio compatível.</small>
        </label>
      )}
      <div className="asset-list">
        {assets
          .filter((a) => a.name.toLowerCase().includes(search.toLowerCase()))
          .map((a) => {
            const inUse = (assetUsageCount?.(a.id) ?? 0) > 0;
            const usageCount = assetUsageCount?.(a.id) ?? 0;
            const confirming = confirmingDelete === a.id;
            return (
            <article
              className={`asset-card ${a.path ? "" : "missing"}`}
              key={a.id}
            >
              <div className="asset-thumbnail">
                {a.thumbnail ? (
                  <img src={a.thumbnail} alt="" />
                ) : (
                  <span>{a.type === "audio" ? "♫" : "▧"}</span>
                )}
                {a.duration && <small>{a.duration.toFixed(1)}s</small>}
              </div>
              <div className="asset-copy">
                <strong title={a.name}>{a.name}</strong>
                <small>
                  {a.path
                    ? { audio: "Áudio", video: "Vídeo", image: "Imagem" }[
                        a.type
                      ]
                    : "Arquivo ausente"}
                  {inUse ? ` · em uso em ${usageCount} clipe(s)` : ""}
                </small>
              </div>
              <div className="asset-actions">
                {a.path ? (
                  <button
                    aria-label={`Adicionar ${a.name}`}
                    onClick={() => onAddToTimeline(a)}
                  >
                    <Plus size={18} />
                  </button>
                ) : (
                  <label className="relink" title="Reconectar arquivo">
                    <Link2 size={18} />
                    <input
                      aria-label={`Reconectar ${a.name}`}
                      hidden
                      type="file"
                      accept={`${a.type}/*`}
                      onChange={(e) => {
                        if (e.target.files?.[0])
                          onRelink(a.id, e.target.files[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                )}
                {onDeleteAsset && (
                  <button
                    className="asset-delete"
                    aria-label={`Excluir ${a.name}`}
                    title="Excluir da biblioteca"
                    onClick={() => setConfirmingDelete(a.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
              {confirming && onDeleteAsset && (
                <div className="asset-delete-confirm">
                  <span>
                    {inUse
                      ? `Este arquivo está em uso em ${usageCount} clipe(s) da montagem. Remover da montagem e excluir da biblioteca? Os beats cortados vão para o registro de cortes e podem voltar com Restaurar.`
                      : "Excluir este arquivo da biblioteca? O arquivo some deste navegador."}
                  </span>
                  <div className="asset-delete-confirm-actions">
                    <button
                      className="danger"
                      onClick={() => {
                        onDeleteAsset(a, inUse);
                        setConfirmingDelete(null);
                      }}
                    >
                      {inUse ? "Remover da montagem e excluir" : "Excluir"}
                    </button>
                    <button onClick={() => setConfirmingDelete(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </article>
            );
          })}
      </div>
      {!assets.length && (
        <p className="panel-tip">
          Seus arquivos serão guardados neste navegador. Use uma cópia do
          projeto e mantenha os originais para trabalhar em outro dispositivo.
        </p>
      )}
    </aside>
  );
}
