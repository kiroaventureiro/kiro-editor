/**
 * Legendas — SEAM para transcrição/legenda automática (futura).
 *
 * Hoje o KIRO Editor já importa legendas SRT (`parseSrt`) e queima texto no
 * vídeo com os clipes de texto. A transcrição automática (falar → texto →
 * legenda, e edição por transcrição) ainda não existe: ela precisa de um
 * provedor (Whisper local, Whisper na nuvem ou outro) e, no modelo de
 * plataforma paga, será medida em minutos (ver `plan.ts`).
 *
 * Este módulo define a interface e o registro de provedores. Nenhum
 * provedor automático está configurado: `transcribe()` falha com uma
 * mensagem clara até que um seja ligado.
 */

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcription {
  words: CaptionWord[];
  language: string;
}

export interface CaptionProvider {
  id: string;
  label: string;
  /** Transcreve o áudio de um arquivo e devolve as palavras com tempos. */
  transcribe(audio: Blob, language?: string): Promise<Transcription>;
}

/** Provedores automáticos configurados (hoje: nenhum). */
export const captionProviders: CaptionProvider[] = [];

export async function transcribe(
  providerId: string,
  audio: Blob,
  language = "pt-BR",
): Promise<Transcription> {
  const provider = captionProviders.find((p) => p.id === providerId);
  if (!provider)
    throw new Error(
      "Transcrição automática ainda não configurada. Importe legendas SRT ou digite os textos manualmente.",
    );
  return provider.transcribe(audio, language);
}

/** Estilos prontos de legenda queimada (clipes de texto). */
export interface CaptionStyle {
  id: string;
  label: string;
  /** Tamanho da fonte em % da menor dimensão do canvas. */
  fontSize: number;
  color: string;
  /** Posição vertical em % (0 = topo, 100 = base). */
  y: number;
}

export const CAPTION_STYLES: CaptionStyle[] = [
  {
    id: "reel",
    label: "Legenda Reel",
    fontSize: 7,
    color: "#ffe14d",
    y: 34,
  },
  {
    id: "clean",
    label: "Legenda limpa",
    fontSize: 5,
    color: "#ffffff",
    y: 38,
  },
];

/** Regra aprendida com os Reels do Renato: nunca cortar a cauda da palavra. */
export const CAPTION_RULES = [
  "Corte guiado pela palavra, não só por silêncio.",
  "Verifique a energia de áudio no fim de cada segmento antes de cortar.",
  "Mantenha a última palavra inteira: estenda o segmento quando a energia continuar após o fim reconhecido.",
] as const;
