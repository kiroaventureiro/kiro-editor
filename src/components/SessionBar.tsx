/**
 * Barra de sessões (Fase 1): sempre visível, logo abaixo do topo.
 *
 * Todas as sessões são clicáveis — inclusive as automáticas (Transições,
 * Legendas, Áudio), que mostram o padrão aplicado e o que vem na Fase 2.
 * Estados: feita ✓ / em andamento • / aviso ⚠. Sessões automáticas
 * mostram o selo "automático" no lugar do estado.
 */
import {
  SESSION_META,
  SESSION_ORDER,
  sessionStatus,
  type SessionId,
} from "../editor/sessions";
import type { Story } from "../editor/story";

interface SessionBarProps {
  story: Story;
  session: SessionId;
  onSession: (s: SessionId) => void;
}

export default function SessionBar({ story, session, onSession }: SessionBarProps) {
  return (
    <nav className="session-bar" role="tablist" aria-label="Sessões">
      {SESSION_ORDER.map((id) => {
        const meta = SESSION_META[id];
        const status = sessionStatus(story, id);
        const active = id === session;
        return (
          <button
            key={id}
            role="tab"
            aria-selected={active}
            title={meta.available ? undefined : meta.autoNote}
            className={`session-tab ${active ? "active" : ""} ${
              meta.available ? `status-${status}` : "status-auto"
            }`}
            onClick={() => onSession(id)}
          >
            <span className="session-number">{meta.shortcut}</span>
            {meta.label}
            {meta.available ? (
              <span className="session-status" aria-label={status}>
                {status === "feita" ? "✓" : status === "aviso" ? "⚠" : "•"}
              </span>
            ) : (
              <small className="session-auto-seal"> automático</small>
            )}
          </button>
        );
      })}
    </nav>
  );
}
