import { isProjectPermission, isTenantPermission } from "@eia/domain";
import type { Translator } from "@eia/i18n";

/**
 * What a denial tells a reader their role does not include, in words.
 *
 * This is the other half of `roleLabel`, and it was missing. `requirePermission` throws
 * `PermissionDenied` carrying **the key it checked** — that is what the domain reasons about — and
 * the project page printed it straight into Spanish copy. Observed on staging on 12 December 2026
 * with an account that had no assignment on the project:
 *
 *     «Tu rol Equipo no incluye project. Solicita acceso al coordinador del proyecto.»
 *
 * `project` is not a word. It is the value `resolveRequestContext` throws when there is no project
 * membership at all, and the same path would equally have printed `field.responses.read` or
 * `pii.read`. ADR-025's boundary is exactly this: *a stored value is never rendered; a label for it
 * is.*
 *
 * Three cases, in order:
 *
 *   - a permission the catalogue holds, or the two non-permission values the context builder
 *     throws (`tenant`, `project`) → the catalogue's phrase;
 *   - a value that is already prose, which several call sites pass deliberately — the Quality Gate
 *     and the report drafts each hand `PermissionDenied` a Spanish phrase rather than a key — and
 *     which is recognised by containing a space, because no key does;
 *   - anything else: a key this build does not know, from a newer version or a path nobody mapped.
 *     The reader gets the generic phrase rather than an identifier. Falling back to the key would
 *     reintroduce the defect for precisely the cases nobody anticipated.
 *
 * Keys carry no dots in the catalogue, the same as `vocabulary.capability`: a lookup walks the
 * dotted path, so `field.responses.read` would be unreachable. The conversion happens here.
 */
export function restrictedLabel(t: Translator, restricted: string): string {
  if (restricted.includes(" ")) return restricted;
  if (
    restricted === "tenant" ||
    restricted === "project" ||
    isTenantPermission(restricted) ||
    isProjectPermission(restricted)
  ) {
    // The cast is the same one `vocabulary.capability` needs at its call site: the catalogue's key
    // type is a literal union and a key built at runtime is a template string. The i18n test
    // asserts the set of keys is exactly the permission catalogue's, which is what makes it safe.
    return t(`vocabulary.permission.${restricted.replaceAll(".", "_")}` as Parameters<typeof t>[0]);
  }
  return t("systemState.restrictedFallback");
}
