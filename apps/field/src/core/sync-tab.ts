import type { Translator } from "@eia/i18n";

import { countPendingWork, retryableNow, type PendingWorkSummary } from "./project-switch";

/**
 * The label on the tab that opens the Centro de sincronización — **and the sixth place this number
 * was composed differently.**
 *
 * On 17 December 2026 a brigade photographed that tab reading *Sincronizar ahora (13)*, pressed it,
 * synchronised, and read the same 13. They concluded their day was stuck. It was not: the number is
 * `countPendingWork`, which counts everything the phone still holds — a draft nobody finished, an
 * order the server refused, a delivery awaiting review — and a request moves none of those. The copy
 * on the screen *behind* the tab was corrected the same day and this composition was missed, because
 * every string it uses was already right. What was wrong was joining the promise *sincronizar* to a
 * total that syncing cannot reduce.
 *
 * So the tab promises only what a request would actually deliver, and when there is nothing to
 * deliver but the phone is still holding work it says **that** instead — a state, with no verb.
 *
 * Nothing stopped being visible and nothing was weakened. The held total is on the chip in *Mi
 * trabajo*, in Ajustes, and in the centre's own breakdown, which names each situation line by line
 * and sends a refused order to coordination rather than to another attempt. `countPendingWork` is
 * untouched on purpose: it is what the sign-out refusal protects local work with.
 */
export function syncTabLabel(pending: PendingWorkSummary, t: Translator): string {
  const deliverable = retryableNow(pending);
  if (deliverable > 0) return `${t("mobile.syncNow")} (${deliverable})`;
  const held = countPendingWork(pending);
  if (held > 0) return t("mobile.syncTabHeld", { count: held });
  return t("mobile.syncNow");
}
