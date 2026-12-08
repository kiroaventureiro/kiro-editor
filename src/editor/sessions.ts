/**
 * Sessões dinâmicas — o trabalho dentro de cada cena, uma decisão por tela.
 *
 * Ordem fixa (estrutura v2, aprovada pelo Renato em 2026-12-07):
 * Corte seco → Velocidade → Volume → Cortes → Legendas → Publicação.
 * Legendas NÃO vem primeiro: para criadores, o primeiro passo é tirar
 * os silêncios do áudio, depois acertar o ritmo (velocidade) e o som
 * (volume). Só então vêm cortes manuais e transições, legendas e
 * publicação. A sessão antiga (Legendas em segundo, Transições e Áudio
 * como painéis "automáticos") saiu — Transições vive dentro de Cortes
 * (uma chave só) e Áudio virou o card Volume.
 */
import { checkStory, type Story } from "./story";

export type SessionId =
  | "corte-seco"
  | "velocidade"
  | "volume"
  | "cortes"
  | "legendas"
  | "publicacao";

export interface SessionMeta {
  id: SessionId;
  label: string;
  /** Tecla de atalho (1–6). */
  shortcut: string;
  available: boolean;
}

export const SESSION_ORDER: SessionId[] = [
  "corte-seco",
  "velocidade",
  "volume",
  "cortes",
  "legendas",
  "publicacao",
];

export const SESSION_META: Record<SessionId, SessionMeta> = {
  "corte-seco": { id: "corte-seco", label: "Cortar silêncios", shortcut: "1", available: true },
  velocidade: { id: "velocidade", label: "Velocidade", shortcut: "2", available: true },
  volume: { id: "volume", label: "Volume", shortcut: "3", available: true },
  cortes: { id: "cortes", label: "Cortes", shortcut: "4", available: true },
  legendas: { id: "legendas", label: "Legendas", shortcut: "5", available: true },
  publicacao: { id: "publicacao", label: "Publicação", shortcut: "6", available: true },
};

export type SessionStatus = "feita" | "em andamento" | "aviso";

export function sessionStatus(story: Story, session: SessionId): SessionStatus {
  const issues = checkStory(story);
  const episode = story.episodes.find(
    (e) => e.id === story.activeEpisodeId,
  ) ?? story.episodes[0];
  if (session === "corte-seco") {
    // Feita quando o corte foi aplicado ou quando o usuário optou por
    // não cortar os silêncios — as duas são decisões tomadas.
    return episode?.dryCut ? "feita" : "em andamento";
  }
  if (session === "velocidade") {
    return episode?.speed !== undefined ? "feita" : "em andamento";
  }
  if (session === "volume") {
    return episode?.volumeLevel !== undefined ? "feita" : "em andamento";
  }
  if (session === "legendas") {
    // A legenda é o texto que aparece na tela: o texto do beat (ou a
    // legenda dele, quando existe). Beat sem texto vira aviso no check.
    const missingText = issues.some((i) =>
      i.message.includes("sem texto"),
    );
    if (missingText) return "aviso";
    const beats = story.episodes.flatMap((e) =>
      e.scenes.flatMap((s) => s.beats),
    );
    return beats.length &&
      beats.every((b) => (b.caption?.text ?? b.text).trim())
      ? "feita"
      : "em andamento";
  }
  if (session === "cortes") {
    const incomplete = issues.some((i) => i.message.includes("incompleta"));
    if (incomplete) return "aviso";
    return story.cutLog.some((c) => !c.restored) ? "em andamento" : "feita";
  }
  if (session === "publicacao") {
    if (issues.some((i) => i.level === "erro")) return "aviso";
    if (issues.length) return "em andamento";
    return "feita";
  }
  return "em andamento";
}

/** Avança para a próxima sessão disponível (pula as automáticas). */
export function nextSession(current: SessionId): SessionId {
  const idx = SESSION_ORDER.indexOf(current);
  for (let i = idx + 1; i < SESSION_ORDER.length; i++)
    if (SESSION_META[SESSION_ORDER[i]].available) return SESSION_ORDER[i];
  return current;
}

export function previousSession(current: SessionId): SessionId {
  const idx = SESSION_ORDER.indexOf(current);
  for (let i = idx - 1; i >= 0; i--)
    if (SESSION_META[SESSION_ORDER[i]].available) return SESSION_ORDER[i];
  return current;
}
