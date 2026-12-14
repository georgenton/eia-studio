import { loadQuestionnaireExport, renderQuestionnaireWorkbook } from "@eia/application";
import { DomainError } from "@eia/domain";
import { NextResponse } from "next/server";

import { getDb } from "@/lib/db";
import { getI18n } from "@/lib/locale";
import { resolveSurfaceAccess } from "@/lib/surface-access";

export const dynamic = "force-dynamic";

/** The same project-scoped definitions the Formularios preview reads, without interview data. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenant: string; project: string }> },
) {
  const { tenant, project } = await params;
  const access = await resolveSurfaceAccess(tenant, project, "intake");
  if (access.kind !== "ok") return new NextResponse("Not found", { status: 404 });

  try {
    // The use-case enforces field.surveys + project.intake.read under the verified context.
    const exported = await loadQuestionnaireExport(getDb(), access.ctx);
    if (exported.questionnaires.length === 0) {
      return new NextResponse("Not found", { status: 404 });
    }
    const { t } = await getI18n();
    const workbook = await renderQuestionnaireWorkbook({
      export: exported,
      generatedAt: new Date(),
      t,
    });
    return new NextResponse(new Uint8Array(workbook.bytes), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${workbook.fileName}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse("Not found", { status: 404 });
    throw error;
  }
}
