import { createTranslator } from "@eia/i18n";
import { describe, expect, it } from "vitest";

import { EMPTY_PENDING } from "../src/core/project-switch";
import { syncTabLabel } from "../src/core/sync-tab";

/**
 * The button in the photograph.
 *
 * On 17 December 2026 a brigade sent a photograph of the bottom tab reading *Sincronizar ahora
 * (13)*. They pressed it, the synchronisation completed, and the tab still read 13. Their
 * conclusion — a day of work stuck on the phone — was the only one the screen allowed.
 *
 * The number was honest: it is everything the device still holds, drafts included, because a draft
 * is work and that is what stops a sign-out from throwing it away. The **promise** was not: a
 * request moves a queued command, a photograph and a delivery photograph, and it moves neither a
 * sheet nobody finished writing nor an order the server already refused.
 *
 * The words on the screen behind that tab were corrected the same day. This composition was not,
 * and it survived precisely because every string it uses was already right — so a search for the
 * wrong words inside the application found nothing, and no test asserted the one place where a
 * correct word and a correct number are joined into a false sentence. That is what this file is.
 */
describe("the label on the tab that opens the Centro de sincronización", () => {
  for (const locale of ["es-EC", "en"] as const) {
    const t = createTranslator(locale);
    const promise = locale === "es-EC" ? /sincroniz/i : /sync/i;

    describe(locale, () => {
      it("promises nothing when the phone is holding nothing", () => {
        expect(syncTabLabel(EMPTY_PENDING, t)).toBe(t("mobile.syncNow"));
        expect(syncTabLabel(EMPTY_PENDING, t)).not.toMatch(/\d/);
      });

      it("counts what a request would actually deliver", () => {
        expect(syncTabLabel({ ...EMPTY_PENDING, outboxPending: 2 }, t)).toMatch(promise);
        expect(syncTabLabel({ ...EMPTY_PENDING, outboxPending: 2 }, t)).toContain("2");
        expect(syncTabLabel({ ...EMPTY_PENDING, pendingMedia: 1 }, t)).toContain("1");
        expect(syncTabLabel({ ...EMPTY_PENDING, pendingEvidence: 3 }, t)).toContain("3");
      });

      /** The incident itself: 2 deliverable, 11 held. The tab may not say 13. */
      it("never adds held work to a number it tells you to synchronise", () => {
        const mezcla = syncTabLabel({ ...EMPTY_PENDING, outboxPending: 2, unsyncedSurveys: 11 }, t);
        expect(mezcla).toMatch(promise);
        expect(mezcla).toContain("2");
        expect(mezcla).not.toContain("13");
      });

      /**
       * A phone holding only drafts: synchronising is **allowed to complete having changed
       * nothing**, so the tab must not ask for it. It must still say the work is there.
       */
      it("names the state, with no verb, when nothing can be delivered", () => {
        for (const held of [
          { ...EMPTY_PENDING, unsyncedSurveys: 1 },
          { ...EMPTY_PENDING, outboxFailed: 3 },
          { ...EMPTY_PENDING, unsettledDeliveries: 2 },
        ]) {
          const label = syncTabLabel(held, t);
          expect(label).not.toMatch(promise);
          expect(label).toMatch(/\d/);
        }
        expect(syncTabLabel({ ...EMPTY_PENDING, unsyncedSurveys: 13 }, t)).toContain("13");
      });

      /**
       * A refused order is not a sheet to finish either. The tab says only that something is held;
       * which situation each item is, and that coordination settles a refusal, is the breakdown
       * inside the centre — never an instruction the tab gives.
       */
      it("does not tell anyone to finish a sheet when what is held is a refusal", () => {
        const label = syncTabLabel({ ...EMPTY_PENDING, outboxFailed: 1 }, t);
        expect(label).not.toMatch(locale === "es-EC" ? /termin|complet/i : /finish|complete/i);
      });
    });
  }
});
