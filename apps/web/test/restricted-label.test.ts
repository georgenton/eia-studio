import { PROJECT_PERMISSIONS, TENANT_PERMISSIONS } from "@eia/domain";
import { createTranslator, LOCALES } from "@eia/i18n";
import { describe, expect, it } from "vitest";

import { restrictedLabel } from "../lib/restricted-label";

/**
 * The other half of `role-label.test.ts`, and the same defect one field across.
 *
 * `PermissionDenied` carries the key the domain checked, and the denial state interpolated it
 * verbatim, so an account with no assignment on the project read:
 *
 *     «Tu rol Equipo no incluye project. Solicita acceso al coordinador del proyecto.»
 *
 * Observed on staging (`88ebadf`) on 12 December 2026, on the Command Center of a project the
 * signed-in account was not a member of. The same path prints `field.responses.read` and
 * `pii.read`, which is why these assertions run over the whole permission catalogue rather than
 * over the one key that was seen.
 */
const KEY_SHAPED = /^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$/;

describe("restrictedLabel", () => {
  for (const locale of LOCALES) {
    const t = createTranslator(locale);

    it(`gives every permission words rather than its key in ${locale}`, () => {
      for (const key of [...TENANT_PERMISSIONS, ...PROJECT_PERMISSIONS]) {
        const label = restrictedLabel(t, key);
        expect(label, key).not.toBe(key);
        expect(KEY_SHAPED.test(label), `${key} → ${label}`).toBe(false);
        expect(label.length, key).toBeGreaterThan(3);
      }
    });

    it(`gives the two values a missing membership throws words too, in ${locale}`, () => {
      // Not permissions: `resolveRequestContext` throws these when there is no membership at all,
      // which is the case that was observed.
      for (const value of ["tenant", "project"]) {
        const label = restrictedLabel(t, value);
        expect(label, value).not.toBe(value);
        expect(label.length, value).toBeGreaterThan(3);
      }
    });

    it(`never echoes a key this build does not know in ${locale}`, () => {
      const generic = t("systemState.restrictedFallback");
      // A permission from a newer version, reaching an older page.
      expect(restrictedLabel(t, "field.households.read")).toBe(generic);
      expect(restrictedLabel(t, "")).toBe(generic);
    });

    it(`passes a phrase a call site wrote through unchanged in ${locale}`, () => {
      // Several use-cases hand `PermissionDenied` prose rather than a key, on purpose, because the
      // denial is about a surface and not about one permission. A space is the discriminator: no
      // key in either catalogue contains one.
      const phrase = t("quality.restrictedData");
      expect(restrictedLabel(t, phrase)).toBe(phrase);
    });
  }
});
