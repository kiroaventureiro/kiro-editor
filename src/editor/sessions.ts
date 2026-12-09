/**
 * Sessões dinâmicas — o trabalho dentro de cada cena, uma decisão por tela.
 *
 * Montagem avançada ainda existe, mas não é um passo obrigatório.
 */
import { checkStory, type Story } from "./story";

export type SessionId =
  | "corte-seco"
  | "dividir"
  | "transicoes"
  | "velocidade"
  | "volume"
  | "audio"
  | "cortes"
  | "legendas"
  | "modelos"
  | "efeitos"
  | "texto"
  | "posicao"
  | "inserir-midia"
  | "camadas"
  | "visual"
  | "publicacao";

export interface SessionMeta {
  id: SessionId;
  label: string;
  /** Tecla de atalho (1–9). */
  shortcut: string;
  available: boolean;
}

export const SESSION_ORDER: SessionId[] = [
  "corte-seco",
  "dividir",
  "transicoes",
  "velocidade",
  "volume",
  "audio",
  "legendas",
  "modelos",
  "efeitos",
  "texto",
  "posicao",
  "inserir-midia",
  "camadas",
  "visual",
  "publicacao",
];

export const SESSION_META: Record<SessionId, SessionMeta> = {
  "corte-seco": { id: "corte-seco", label: "Cortar silêncios", shortcut: "1", available: true },
  dividir: { id: "dividir", label: "Dividir vídeo", shortcut: "", available: true },
  transicoes: { id: "transicoes", label: "Transições", shortcut: "", available: true },
  velocidade: { id: "velocidade", label: "Velocidade", shortcut: "2", available: true },
  volume: { id: "volume", label: "Volume", shortcut: "3", available: true },
  audio: { id: "audio", label: "Áudio", shortcut: "", available: true },
  cortes: { id: "cortes", label: "Montagem avançada", shortcut: "", available: true },
  legendas: { id: "legendas", label: "Legendas automáticas", shortcut: "4", available: true },
  modelos: { id: "modelos", label: "Modelos", shortcut: "5", available: true },
  efeitos: { id: "efeitos", label: "Efeitos de legenda", shortcut: "6", available: true },
  texto: { id: "texto", label: "Texto", shortcut: "7", available: true },
  posicao: { id: "posicao", label: "Posição na tela", shortcut: "8", available: true },
  "inserir-midia": { id: "inserir-midia", label: "Inserir mídia", shortcut: "", available: true },
  camadas: { id: "camadas", label: "Camadas", shortcut: "", available: true },
  visual: { id: "visual", label: "Efeitos do vídeo", shortcut: "9", available: true },
  publicacao: { id: "publicacao", label: "Exportação", shortcut: "0", available: true },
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
  if (session === "audio") return episode?.audioLayers?.length ? "feita" : "em andamento";
  if (session === "modelos") return episode?.captionLetterStyle ? "feita" : "em andamento";
  if (session === "efeitos") return episode?.captionEffect ? "feita" : "em andamento";
  if (session === "posicao") return episode?.captionPosition || episode?.manualText?.some(c => c.position) ? "feita" : "em andamento";
  if (session === "texto") return episode?.manualText?.length ? "feita" : "em andamento";
  if (session === "legendas") {
    if (episode?.speechCaptions?.cues.length) return "feita";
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
  if (session === "transicoes") return episode?.videoTransitions ? "feita" : "em andamento";
  if (session === "inserir-midia" || session === "camadas") return episode?.mediaLayers?.length ? "feita" : "em andamento";
  if (session === "visual") return episode?.videoLook ? "feita" : "em andamento";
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
