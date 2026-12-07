/**
 * Biblioteca (revisão radical-mínima, 2026-12-06): só o card para inserir
 * o vídeo. Nada de título da seção, busca, botões de texto/SRT, seletor
 * de trilha ou aviso de armazenamento — o passo de Importação é só isto:
 * a zona de importação e os arquivos importados (com Adicionar e Excluir).
 * O SRT vive no passo Legendas e o texto nasce como beat na Escrita.
 */
import { Plus, Trash2, Upload, Link2 } from "lucide-react";
import { useState } from "react";
import type { MediaAsset } from "../editor/types";
interface Props {
  assets: MediaAsset[];
  onImport: (files: FileList | null) => void;
  onAddToTimeline: (asset: MediaAsset) => void;
  onRelink: (id: string, file: File) => void;
  busy: boolean;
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
  assets,
  onImport,
  onAddToTimeline,
  onRelink,
  busy,
  onDeleteAsset,
  assetUsageCount,
}: Props) {
  // Confirmação em dois passos no próprio card: o id do asset que está
  // pedindo confirmação de exclusão (null = nenhum).
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  return (
    <aside className="panel media-panel">
      <label
        className={`import-dropzone ${busy ? "disabled" : ""}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) onImport(e.dataTransfer.files);
        }}
      >
        <Upload size={28} />
        <span className="import-eyebrow">IMPORTAR</span>
        <strong>{busy ? "Importando…" : "Importar vídeo"}</strong>
        <span>Escolha um vídeo do celular</span>
        <span>MP4, MOV ou imagem</span>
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
      <div className="asset-list">
        {assets.map((a) => {
          const inUse = (assetUsageCount?.(a.id) ?? 0) > 0;
          const usageCount = assetUsageCount?.(a.id) ?? 0;
          const confirming = confirmingDelete === a.id;
          return (
            <article
              className={`asset-card ${a.path ? "" : "missing"}${a.warning ? " has-warning" : ""}`}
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
                {a.warning && <span className="asset-warning">{a.warning}</span>}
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
    </aside>
  );
}
