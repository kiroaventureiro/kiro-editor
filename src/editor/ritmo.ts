/**
 * Ritmo — velocidade e volume (estrutura v2, cards 2 e 3).
 *
 * Depois do corte seco, o criador acerta o ritmo (velocidade) e o som
 * (volume) — um toque cada, sem números nem curvas. As escolhas são
 * absolutas (não relativas): escolher 1,25× duas vezes não acelera duas
 * vezes — a velocidade sempre parte da origem do clipe. As legendas e
 * os tempos de fala acompanham sozinhas: ao mudar a velocidade, os
 * offsets dentro do beat são reescalados junto.
 *
 * Volume: três níveis (Baixo · Normal · Alto). A normalização é o
 * próprio nível aplicado a todos os clipes; o ducking é automático —
 * a música (clipes de áudio) fica sempre na metade do volume da voz,
 * para a fala ficar clara por cima dela.
 */
import { changeSpeed } from "./operations";
import {
  activeEpisode,
  type Episode,
  type Story,
} from "./story";

export const SPEED_PRESETS = [0.75, 1, 1.25, 1.5, 2] as const;

export const VOLUME_LEVELS = {
  baixo: 0.6,
  normal: 1,
  alto: 1.4,
} as const;

export type VolumeLevel = keyof typeof VOLUME_LEVELS;

/** A velocidade escolhida no episódio (undefined = ainda não escolhida). */
export function episodeSpeed(episode: Episode): number | undefined {
  return episode.speed;
}

/** O nível de volume escolhido no episódio (undefined = ainda não escolhido). */
export function episodeVolumeLevel(
  episode: Episode,
): VolumeLevel | undefined {
  return episode.volumeLevel;
}

/**
 * Aplica a velocidade a todos os beats do episódio ativo. Os tempos de
 * fala e as legendas dentro de cada beat são reescalados pelo mesmo
 * fator da duração — nada dessincroniza.
 */
export function applySpeed(story: Story, speed: number): Story {
  const episode = activeEpisode(story);
  return {
    ...story,
    episodes: story.episodes.map((e) => {
      if (e.id !== episode.id) return e;
      return {
        ...e,
        speed,
        scenes: e.scenes.map((s) => ({
          ...s,
          beats: s.beats.map((b) => {
            const nextClip = changeSpeed(b.clip, speed);
            const factor =
              b.clip.duration > 0
                ? nextClip.duration / b.clip.duration
                : 1;
            return {
              ...b,
              clip: nextClip,
              speechStart:
                b.speechStart !== undefined
                  ? b.speechStart * factor
                  : undefined,
              speechEnd:
                b.speechEnd !== undefined
                  ? b.speechEnd * factor
                  : undefined,
              caption: b.caption
                ? {
                    ...b.caption,
                    startOffset:
                      (b.caption.startOffset ?? 0) * factor,
                    duration:
                      b.caption.duration !== undefined
                        ? b.caption.duration * factor
                        : undefined,
                  }
                : b.caption,
            };
          }),
        })),
      };
    }),
  };
}

/**
 * Aplica o nível de volume a todos os beats do episódio ativo. A voz
 * (clipes de vídeo) fica no nível escolhido; a música (clipes de áudio)
 * fica na metade — o ducking automático. O nível fica guardado no
 * episódio, para o card mostrar o que está selecionado.
 */
export function applyVolumeLevel(story: Story, level: VolumeLevel): Story {
  const episode = activeEpisode(story);
  const voice = VOLUME_LEVELS[level];
  return {
    ...story,
    episodes: story.episodes.map((e) => {
      if (e.id !== episode.id) return e;
      return {
        ...e,
        volumeLevel: level,
        scenes: e.scenes.map((s) => ({
          ...s,
          beats: s.beats.map((b) => ({
            ...b,
            clip: {
              ...b.clip,
              volume:
                b.clip.type === "audio" ? voice * 0.5 : voice,
            },
          })),
        })),
      };
    }),
  };
}

/** Duração do episódio ativo depois de aplicar a velocidade (s). */
export function episodeDurationAfterSpeed(
  story: Story,
  speed: number,
): number {
  const episode = activeEpisode(story);
  return episode.scenes.reduce(
    (total, scene) =>
      total +
      scene.beats.reduce((n, b) => {
        const sourceIn = b.clip.sourceIn ?? 0;
        const sourceSpan =
          b.clip.sourceOut !== undefined
            ? b.clip.sourceOut - sourceIn
            : b.clip.duration * (b.clip.speed ?? 1);
        return n + (b.gapBefore ?? 0) + sourceSpan / speed;
      }, 0),
    0,
  );
}
