/**
 * Biblioteca (revisão radical-mínima, 2026-12-06): só o card para inserir
 * o vídeo. Nada de título da seção, busca, botões de texto/SRT, seletor
 * de trilha ou aviso de armazenamento — o passo de Importação é só isto:
 * a zona de importação e os arquivos importados (com Arquivar).
 * Não há botão "adicionar à montagem": o vídeo importado JÁ entra na
 * montagem sozinho (primeiro beat) e o fluxo segue para a edição —
 * importar é editar, sem seleção manual depois. O SRT vive no passo
 * Legendas e o texto nasce como beat na importação.
 */
import { Archive, Upload, Link2 } from "lucide-react";
import { useState } from "react";
import type { MediaAsset } from "../editor/types";
interface Props {
  assets: MediaAsset[];
  onImport: (files: FileList | null) => void;
  onRelink: (id: string, file: File) => void;
  busy: boolean;
  /**
   * Arquiva na biblioteca, preservando o original. Com uso na montagem
   * o App registra os cortes para permitir restauração.
   */
  onDeleteAsset?: (asset: MediaAsset, removeFromTimeline: boolean) => void;
  /** Quantos clipes da montagem usam cada asset (0 = pode sair direto). */
  assetUsageCount?: (assetId: string) => number;
  assetOverallCount?: (id: string) => number;
  onUnarchiveAsset?: (id: string) => void;
}
export default function MediaLibrary({
  assets,
  onImport,
  onRelink,
  busy,
  onDeleteAsset,
  assetUsageCount,
  onUnarchiveAsset,
  assetOverallCount,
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
          accept="video/*,audio/*,image/*,.mov,.mp4,.m4v,.webm"
          multiple
          disabled={busy}
          onChange={(e) => {
            onImport(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      <div className="asset-list">
        {assets.filter((a) => !a.archived).map((a) => {
          const usageCount = assetUsageCount?.(a.id) ?? 0;
          const overallCount = assetOverallCount?.(a.id) ?? usageCount;
          const inUse = overallCount > 0;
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
                  {usageCount > 0 ? ` · em uso em ${usageCount} clipe(s)` : ""}
                </small>
                {a.warning && <span className="asset-warning">{a.warning}</span>}
              </div>
              <div className="asset-actions">
                {!a.path && (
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
                    aria-label={`Arquivar ${a.name}`}
                    title="Arquivar da biblioteca"
                    onClick={() => setConfirmingDelete(a.id)}
                  >
                    <Archive size={16} />
                  </button>
                )}
              </div>
              {confirming && onDeleteAsset && (
                <div className="asset-delete-confirm">
                  <span>
                    {inUse
                      ? `Este arquivo está em uso em ${overallCount} clipe(s) do projeto. Remover da montagem e arquivar? Você pode recuperar os trechos no Registro de cortes.`
                      : "Arquivar este arquivo? O original continua salvo neste navegador."}
                  </span>
                  <div className="asset-delete-confirm-actions">
                    <button
                      className="danger"
                      onClick={() => {
                        onDeleteAsset(a, inUse);
                        setConfirmingDelete(null);
                      }}
                    >
                      {inUse ? "Remover da montagem e arquivar" : "Arquivar"}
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
      {onUnarchiveAsset && assets.some((a) => a.archived) && (
        <details className="panel-tip">
          <summary>Mídias arquivadas</summary>
          {assets.filter((a) => a.archived).map((a) => (
            <p key={a.id}><button type="button" onClick={() => onUnarchiveAsset(a.id)}>Voltar à biblioteca: {a.name}</button></p>
          ))}
        </details>
      )}
    </aside>
  );
}
