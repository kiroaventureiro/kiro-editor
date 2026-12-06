/**
 * Planos do KIRO Editor — SEAM para a futura plataforma paga.
 *
 * Hoje todo mundo é "free" e tudo funciona localmente, sem login e sem
 * cobrança. Quando a plataforma paga existir, `currentPlan()` passa a ler o
 * plano do usuário autenticado e os gates abaixo passam a valer de verdade.
 * Nenhuma cobrança, login ou pagamento é implementado aqui.
 */

export type PlanId = "free" | "pro";

export interface PlanLimits {
  /** Maior resolução de exportação permitida (altura em px). */
  maxExportResolution: 720 | 1080 | 2160;
  /** Backup/sincronização de projetos na nuvem. */
  cloudBackup: boolean;
  /** Renderização na nuvem (MP4 garantido, sem ocupar a aba). */
  cloudRender: boolean;
  /** Minutos de transcrição/legenda automática por mês. */
  autoCaptionMinutesPerMonth: number;
  /** Máximo de projetos salvos (null = ilimitado). */
  maxProjects: number | null;
}

export const FREE_PLAN: PlanLimits = {
  maxExportResolution: 1080,
  cloudBackup: false,
  cloudRender: false,
  autoCaptionMinutesPerMonth: 0,
  maxProjects: null,
};

export const PRO_PLAN: PlanLimits = {
  maxExportResolution: 2160,
  cloudBackup: true,
  cloudRender: true,
  autoCaptionMinutesPerMonth: 600,
  maxProjects: null,
};

/** Seam de autenticação: hoje sempre "free". Com login, lê o plano do usuário. */
export function currentPlan(): PlanId {
  return "free";
}

export function planLimits(plan: PlanId = currentPlan()): PlanLimits {
  return plan === "pro" ? PRO_PLAN : FREE_PLAN;
}

export function canExportResolution(resolution: number): boolean {
  return resolution <= planLimits().maxExportResolution;
}

export function canUseCloudRender(): boolean {
  return planLimits().cloudRender;
}

export function canUseCloudBackup(): boolean {
  return planLimits().cloudBackup;
}

/** Mensagem padrão quando um recurso pago é acionado no plano gratuito. */
export function proUpsellMessage(feature: string): string {
  return `${feature} faz parte do plano Pro do KIRO Editor, que ainda não está disponível. Por enquanto, a exportação local em até 1080p continua gratuita.`;
}
