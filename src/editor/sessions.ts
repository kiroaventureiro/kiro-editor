/**
 * Sessões dinâmicas — o trabalho dentro de cada cena, uma decisão por tela.
 *
 * Ordem fixa: Escrita → Cortes → Transições → Legendas → Áudio → Publicação.
 * Fase 0: só Escrita, Cortes e Publicação funcionam; Transições, Legendas e
 * Áudio rodam como padrões automáticos do canal (a sessão própria vem na
 * Fase 2, com as particularidades). A barra de sessões mostra o estado de
 * cada uma: feita, em andamento ou com aviso.
 */
import { checkStory, type Story } from "./story";

export type SessionId =
  | "escrita"
  | "cortes"
  | "transicoes"
  | "legendas"
  | "audio"
  | "publicacao";

export interface SessionMeta {
  id: SessionId;
  label: string;
  /** Tecla de atalho (1–6). */
  shortcut: string;
  /** false nesta fase: a sessão existe como padrão automático. */
  available: boolean;
  autoNote?: string;
  /** O que a sessão vai decidir na Fase 2. */
  autoFuture?: string;
}

export const SESSION_ORDER: SessionId[] = [
  "escrita",
  "cortes",
  "transicoes",
  "legendas",
  "audio",
  "publicacao",
];

export const SESSION_META: Record<SessionId, SessionMeta> = {
  escrita: { id: "escrita", label: "Escrita", shortcut: "1", available: true },
  cortes: { id: "cortes", label: "Cortes", shortcut: "2", available: true },
  transicoes: {
    id: "transicoes",
    label: "Transições",
    shortcut: "3",
    available: false,
    autoNote: "Corte seco entre cenas (padrão automático nesta fase).",
    autoFuture: "Na Fase 2 você escolhe a transição de cada cena (dissolve, slide, zoom) e a duração.",
  },
  legendas: {
    id: "legendas",
    label: "Legendas",
    shortcut: "4",
    available: false,
    autoNote: "Legenda Reel do canal, aplicada às falas (padrão automático).",
    autoFuture: "Na Fase 2 a transcrição automática preenche as falas e você ajusta palavra por palavra.",
  },
  audio: {
    id: "audio",
    label: "Áudio",
    shortcut: "5",
    available: false,
    autoNote: "Áudio original, sem redução automática (padrão automático).",
    autoFuture: "Na Fase 2: música de fundo com ducking durante a fala, normalização de volume e fades.",
  },
  publicacao: { id: "publicacao", label: "Publicação", shortcut: "6", available: true },
};

export type SessionStatus = "feita" | "em andamento" | "aviso";

export function sessionStatus(story: Story, session: SessionId): SessionStatus {
  const issues = checkStory(story);
  if (session === "escrita") {
    const missingText = issues.some((i) =>
      i.message.includes("sem texto"),
    );
    if (missingText) return "aviso";
    const beats = story.episodes.flatMap((e) =>
      e.scenes.flatMap((s) => s.beats),
    );
    return beats.length && beats.every((b) => b.text.trim())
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
