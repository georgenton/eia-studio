import { withDbContext, type Database } from "@eia/db";
import {
  InvalidInput,
  NotFound,
  requireCapability,
  requirePermission,
  type RequestContext,
} from "@eia/domain";
import { sql } from "drizzle-orm";

import { instrumentDeliveryOrder, operationalInstrument } from "./instrument-order";
import { loadSurveyQuestions, type SurveyQuestionView } from "./read-models";

export interface ExportedQuestionnaire {
  readonly templateKey: string;
  readonly templateName: string;
  readonly versionLabel: string;
  readonly publishedAt: string;
  readonly campaigns: ReadonlyArray<{
    readonly name: string;
    readonly status: "DRAFT" | "ACTIVE" | "CLOSED";
  }>;
  readonly questions: ReadonlyArray<SurveyQuestionView>;
}

export interface QuestionnaireExport {
  readonly tenantName: string;
  readonly projectName: string;
  readonly projectSlug: string;
  readonly questionnaires: ReadonlyArray<ExportedQuestionnaire>;
}

/**
 * The published questions of one project, for reviewing the instruments outside the application.
 *
 * This is the same permission as the Formularios preview, including the field/GIS coordinator.
 * It reads definitions and campaign names only: exporting questions grants no access to answers,
 * assignments, people or photographs. Multiple published versions are all named, rather than
 * silently choosing a newer definition over the one a technician still has downloaded.
 */
export async function loadQuestionnaireExport(
  db: Database,
  ctx: RequestContext,
): Promise<QuestionnaireExport> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "project.intake.read");
  if (!ctx.projectId) throw new InvalidInput("a questionnaire export needs a project context");
  const projectId = ctx.projectId;

  return withDbContext(db, ctx, async (tx) => {
    const project = await tx.execute<{
      name: string;
      slug: string;
      tenant_name: string;
    }>(sql`
      select p.name, p.slug, t.name as tenant_name
        from app.project p
        join app.tenant t on t.id = p.tenant_id
       where p.tenant_id = ${ctx.tenantId} and p.id = ${projectId}
    `);
    const header = project.rows[0];
    if (!header) throw new NotFound("project");

    const versions = await tx.execute<{
      id: string;
      template_key: string;
      template_name: string;
      version_label: string;
      published_at: Date;
      campaigns: ExportedQuestionnaire["campaigns"];
    }>(sql`
      select v.id, t.key as template_key, t.name as template_name,
             v.version_label, v.published_at,
             coalesce(
               (select json_agg(json_build_object('name', c.name, 'status', c.status)
                                order by c.created_at, c.id)
                  from app.survey_campaign c
                 where c.tenant_id = v.tenant_id and c.project_id = v.project_id
                   and c.survey_version_id = v.id),
               '[]'
             ) as campaigns
        from app.survey_template t
        join app.survey_version v on v.tenant_id = t.tenant_id and v.template_id = t.id
       where t.tenant_id = ${ctx.tenantId} and t.project_id = ${projectId}
         and v.project_id = ${projectId} and v.status = 'PUBLISHED'
         and ${operationalInstrument("t")}
       order by ${instrumentDeliveryOrder("t")}, v.published_at, v.version_label, v.id
    `);

    const questionnaires: ExportedQuestionnaire[] = [];
    for (const version of versions.rows) {
      questionnaires.push({
        templateKey: version.template_key,
        templateName: version.template_name,
        versionLabel: version.version_label,
        publishedAt: new Date(version.published_at).toISOString(),
        campaigns: version.campaigns,
        questions: await loadSurveyQuestions(tx, ctx, version.id),
      });
    }

    return {
      tenantName: header.tenant_name,
      projectName: header.name,
      projectSlug: header.slug,
      questionnaires,
    };
  });
}
