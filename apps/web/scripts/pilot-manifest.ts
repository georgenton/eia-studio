import { PROJECT_ROLES, TENANT_ROLES } from "@eia/domain";
import { z } from "zod";

/**
 * The shape of a pilot manifest, in its own module so that it can be asserted without running the
 * provisioner — which loads `.env`, opens a pool and refuses production at import time.
 *
 * **Why two fields are nullable here.** `officialTitle` and `locationLabel` are the study's own
 * identity: the title the consultancy's deliverable carries and the cantón and province it names.
 * `updateProjectIntake` has always accepted `null` for both, and *Preparar proyecto* exists
 * precisely so somebody who knows them can fill them in later; the product creates a project from
 * a slug, a name and a profile and nothing else. This schema demanded them anyway, so a project
 * whose official title has not been stated could be created in the product and **not** by the
 * authorised script — and the only ways out were to wait or to invent a title, which is the one
 * thing a document that will be delivered to a client must never contain.
 *
 * `people` may be empty for the same reason. A tenant OWNER already reaches every project of the
 * tenant, and an ADMIN holds `project.members.manage` and can staff it from the product. Forcing a
 * name here would mean deciding who the coordinator is, which is not a decision this script makes.
 */
export const pilotPersonSchema = z
  .object({
    email: z.email(),
    name: z.string().trim().min(2),
    tenantRole: z.enum(TENANT_ROLES),
    projectRoles: z.array(z.enum(PROJECT_ROLES)),
    note: z.string().optional(),
  })
  .strict();

export const pilotManifestSchema = z
  .object({
    tenant: z.object({ slug: z.string().min(1), name: z.string().min(1) }).strict(),
    technicalOwner: z.object({ email: z.email(), name: z.string().min(2) }).strict(),
    project: z
      .object({
        slug: z.string().min(1),
        name: z.string().min(2),
        profileKey: z.string().min(1),
        officialTitle: z.string().min(2).nullable(),
        locationLabel: z.string().min(2).nullable(),
        programmeReference: z.string().nullable(),
        offlineMode: z.string().min(1),
      })
      .strict(),
    people: z.array(pilotPersonSchema),
  })
  .strict();

export type PilotManifest = z.infer<typeof pilotManifestSchema>;
