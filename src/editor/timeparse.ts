/**
 * Interpretação tolerante do campo "Posição em segundos".
 *
 * Defeito corrigido: o campo era `type="number"` e, no navegador em pt-BR,
 * digitar "16.75" com ponto era interpretado como 1675 (o ponto vira
 * separador de milhar) e limitado silenciosamente para o fim do vídeo.
 *
 * Aceita: "16.75", "16,75", "1:16.75", "1:16,75", "1:16", "90", " 16,75 ".
 * Se o valor passar da duração, ele é limitado — mas o chamador é avisado
 * (`clamped: true`) para mostrar isso, em vez de limitar em silêncio.
 */

export interface ParsedTime {
  ok: true;
  /** Segundos. */
  value: number;
  /** Verdadeiro quando o valor digitado passou da duração e foi limitado. */
  clamped: boolean;
}

export interface ParseError {
  ok: false;
  reason: string;
}

export function parseTimeInput(
  raw: string,
  duration: number,
): ParsedTime | ParseError {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "Digite um tempo em segundos." };

  let seconds: number;
  if (text.includes(":")) {
    const parts = text.split(":");
    if (parts.length !== 2)
      return { ok: false, reason: "Use o formato minutos:segundos." };
    const minutes = parseDecimal(parts[0]);
    const secs = parseDecimal(parts[1]);
    if (minutes === undefined || secs === undefined || minutes < 0 || secs < 0)
      return { ok: false, reason: "Tempo inválido." };
    seconds = minutes * 60 + secs;
  } else {
    const value = parseDecimal(text);
    if (value === undefined || value < 0)
      return { ok: false, reason: "Tempo inválido." };
    seconds = value;
  }

  if (!Number.isFinite(seconds))
    return { ok: false, reason: "Tempo inválido." };
  if (seconds > duration)
    return { ok: true, value: duration, clamped: true };
  return { ok: true, value: seconds, clamped: false };
}

/**
 * Converte um número digitado, aceitando "." ou "," como separador decimal.
 * Quando os dois aparecem ("1.234,56"), o último é o decimal e o outro é
 * separador de milhar e é descartado.
 */
export function parseDecimal(raw: string): number | undefined {
  const text = raw.trim().replace(/\s/g, "");
  if (!text) return undefined;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    const intPart = text.slice(0, decimalAt).replace(/[.,]/g, "");
    const fracPart = text.slice(decimalAt + 1).replace(/[.,]/g, "");
    normalized = `${intPart}.${fracPart}`;
  } else if (lastComma >= 0) {
    normalized = text.replace(",", ".");
  } else {
    normalized = text;
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return undefined;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : undefined;
}

/** Exibe o tempo no padrão pt-BR (vírgula decimal, 2 casas). */
export function formatTimeInput(value: number): string {
  return value.toFixed(2).replace(".", ",");
}
