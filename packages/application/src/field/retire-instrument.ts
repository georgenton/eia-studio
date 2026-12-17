import { type Database } from "@eia/db";
import {
  assertRestorable,
  assertRetirable,
  NotFound,
  requireCapability,
  requirePermission,
  type InstrumentOperationalState,
  type RequestContext,
} from "@eia/domain";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";
import { lockProjectForOperationChange } from "./project-operation-lock";

/**
 * Taking a delivered instrument out of a study's operation, and putting it back.
 *
 * ## Why this exists beside `closeCampaign`
 *
 * Closing a campaign says *this round of field work is over*. It does not say *this questionnaire
 * is no longer part of the study*, and the audit of 17 December 2026 showed exactly how far apart
 * those two are: with its campaign closed, the commercial-value sheet was still offered as a loose
 * interview from every phone, still counted as an instrument when a parcel was assigned — which
 * would have opened its campaign again — and still exported as part of the current operation.
 *
 * So this use-case does both halves, in one transaction: it closes whatever campaigns the
 * instrument still has open, and it marks the instrument itself. Doing only the second is refused
 * by a trigger (migration 0085 §3), and doing only the first is what was already possible and
 * already insufficient.
 *
 * ## The permission
 *
 * `field.instruments.publish`, which is the grant that says *households may be asked this*
 * (ADR-037). Saying they may no longer be asked it is the same decision, and a `COORDINATOR` holds
 * it while a `PROJECT_DATA_MANAGER` does not. It is deliberately not `field.campaigns.manage`:
 * managing campaigns is running the operation, and this changes what the operation consists of.
 *
 * ## What is not touched
 *
 * Every version, question, translation, answer, assignment, visit, correction, finding and report
 * citation. A retired instrument is read exactly as it was; only the creation of new work stops.
 */
const retireInstrumentInputSchema = z
  .object({
    templateId: z.uuid(),
    /** Somebody's own words. The floor is in the domain and in a database CHECK. */
    reason: z.string().min(1).max(500),
  })
  .strict();
export type RetireInstrumentInput = z.input<typeof retireInstrumentInputSchema>;

export interface InstrumentRetirement {
  readonly templateId: string;
  readonly templateKey: string;
  readonly templateName: string;
  readonly retiredAt: Date;
  /** The campaigns this closed on the way, by name, so the surface can say what stopped. */
  readonly closedCampaigns: ReadonlyArray<string>;
}

async function readTemplate(
  tx: Parameters<Parameters<typeof withFieldContext>[2]>[0],
  tenantId: string,
  projectId: string,
  templateId: string,
): Promise<{ key: string; name: string } & InstrumentOperationalState> {
  const rows = await tx.execute(sql`
    select t.key, t.name, t.retired_at
      from app.survey_template t
     where t.tenant_id = ${tenantId} and t.project_id = ${projectId} and t.id = ${templateId}
     limit 1
  `);
  const row = rows.rows[0] as unknown as
    { key: string; name: string; retired_at: Date | string | null } | undefined;
  if (!row) throw new NotFound("survey template");
  return {
    key: row.key,
    name: row.name,
    retiredAt: row.retired_at === null ? null : new Date(row.retired_at),
  };
}

export async function retireInstrument(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<InstrumentRetirement> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.instruments.publish");
  if (ctx.projectId === null) throw new Error("retireInstrument requires a project context");
  const projectId = ctx.projectId;
  const input = retireInstrumentInputSchema.parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    /*
     * The same lock the campaign opener takes, and for the same reason: two callers could
     * otherwise read «no open campaign» and «not retired» at the same moment and commit a
     * retirement beside a freshly opened campaign.
     */
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);

    const template = await readTemplate(tx, ctx.tenantId, projectId, input.templateId);
    const reason = assertRetirable(template, input.reason);

    /*
     * Close what is open, first, because the trigger refuses a retirement that would leave one
     * behind — and because *Mi trabajo*, the Field Pack and the device's own list all answer
     * «what may I capture?» from the campaign. An assignment of a closed campaign becomes
     * withdrawn work the device keeps and marks; nothing a technician captured is lost (ADR-028).
     */
    const closed = await tx.execute(sql`
      update app.survey_campaign c
         set status = 'CLOSED', closed_at = now()
        from app.survey_version v
       where c.tenant_id = ${ctx.tenantId}
         and c.project_id = ${projectId}
         and v.tenant_id = c.tenant_id
         and v.id = c.survey_version_id
         and v.template_id = ${input.templateId}
         and c.status <> 'CLOSED'
      returning c.name
    `);
    const closedCampaigns = ((closed.rows ?? []) as unknown as ReadonlyArray<{ name: string }>).map(
      (row) => row.name,
    );

    const retiredAt = new Date();
    await tx.execute(sql`
      update app.survey_template
         set retired_at = ${retiredAt},
             retired_by_user_id = ${ctx.userId},
             retired_reason = ${reason}
       where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and id = ${input.templateId}
    `);

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.instrument.retired",
        objectKind: "survey_template",
        objectId: input.templateId,
        /*
         * The instrument, the reason somebody gave and how many campaigns stopped. The reason is
         * recorded because it is the answer to «why does this delivered sheet stop here?», and it
         * is about the study rather than about a person: no respondent, no answer, no technician.
         */
        details: {
          templateKey: template.key,
          reason,
          closedCampaignCount: closedCampaigns.length,
        },
      },
    );

    return {
      templateId: input.templateId,
      templateKey: template.key,
      templateName: template.name,
      retiredAt,
      closedCampaigns,
    };
  });
}

/**
 * Put it back on offer.
 *
 * Deliberately possible — retiring the wrong sheet at the end of a day would otherwise have no way
 * back short of re-importing a delivered questionnaire — and deliberately narrow: it does **not**
 * reopen a campaign. Closing one is final, so the instrument comes back available and its campaign
 * is opened again by the ordinary flow, by somebody who meant to.
 */
export async function restoreInstrument(
  db: Database,
  ctx: RequestContext,
  raw: unknown,
): Promise<{ templateId: string; templateKey: string; templateName: string }> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.instruments.publish");
  if (ctx.projectId === null) throw new Error("restoreInstrument requires a project context");
  const projectId = ctx.projectId;
  const input = z.object({ templateId: z.uuid() }).strict().parse(raw);

  return withFieldContext(db, ctx, async (tx) => {
    await lockProjectForOperationChange(tx, ctx.tenantId, projectId);
    const template = await readTemplate(tx, ctx.tenantId, projectId, input.templateId);
    assertRestorable(template);

    await tx.execute(sql`
      update app.survey_template
         set retired_at = null, retired_by_user_id = null, retired_reason = null
       where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and id = ${input.templateId}
    `);

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "field.instrument.restored",
        objectKind: "survey_template",
        objectId: input.templateId,
        details: { templateKey: template.key },
      },
    );

    return {
      templateId: input.templateId,
      templateKey: template.key,
      templateName: template.name,
    };
  });
}
