import { type Database, type DbTx } from "@eia/db";
import {
  NotFound,
  requireCapability,
  requirePermission,
  type InstanceStatus,
  type QuestionSensitivity,
  type QuestionType,
  type RequestContext,
} from "@eia/domain";
import { sql } from "drizzle-orm";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "./context";
import {
  loadInstanceAnswers,
  loadSurveyQuestions,
  type AnswerView,
  type SurveyQuestionView,
} from "./read-models";

/** Shape check only; whether the row exists, and whose it is, stays the database's answer. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * *Encuestas y respuestas*: leer lo que el servidor ha recibido, y bajarlo.
 *
 * Dos reglas gobiernan este módulo entero.
 *
 * **Es de lectura.** No hay aquí ningún `insert`, ningún `update` y ninguna llamada a un caso de
 * uso de captura. Abrir una entrevista o exportarla no cambia su contenido, su estado, su autoría
 * ni sus fechas, y el coordinador que la revisa no se convierte en su autor. El recorrido de
 * captura del técnico queda donde estaba.
 *
 * **La respuesta que no se puede leer se nombra, no se borra.** `loadInstanceAnswers` ya devuelve
 * `reserved` para un valor personal que la política no deja ver (ADR-056); aquí eso viaja hasta la
 * pantalla y hasta el archivo como *Respondida · dato reservado*, y nunca como una celda vacía que
 * parezca pérdida. Una pregunta sin contestar, una que no aplica y una reservada son tres estados
 * distintos, y los tres se escriben.
 */

export type ResponseKind = "ASSIGNED" | "LOOSE";

export interface SurveyResponseRow {
  readonly instanceId: string;
  readonly kind: ResponseKind;
  /** El folio del papel cuando la encuesta nació suelta; si no, el código del predio. */
  readonly reference: string;
  readonly parcelCode: string | null;
  readonly temporaryParcelCode: string | null;
  readonly instrumentName: string;
  readonly instrumentKey: string;
  readonly versionLabel: string;
  readonly technicianLabel: string;
  readonly status: InstanceStatus;
  readonly startedAt: Date | null;
  readonly submittedAt: Date | null;
  /** Lo último que el servidor recibió de esta entrevista. Nunca lo que el teléfono tenga. */
  readonly lastReceivedAt: Date | null;
  readonly answeredCount: number;
  /** Cuando esta entrevista sustituye a otra, o fue sustituida (ADR-038). */
  readonly correctsInstanceId: string | null;
  readonly supersededByInstanceId: string | null;
}

export interface SurveyResponseFilters {
  /** Una sola entrevista, para la descarga individual. No es un filtro de la pantalla. */
  readonly instanceId?: string | null;
  readonly instrumentKey?: string | null;
  readonly search?: string | null;
  readonly technicianUserId?: string | null;
  readonly status?: InstanceStatus | null;
  readonly fromDate?: string | null;
  readonly toDate?: string | null;
  /** Por defecto se incluyen los borradores recibidos; el archivo dice de cuáles se trata. */
  readonly includeDrafts?: boolean;
}

export interface SurveyResponseList {
  readonly rows: ReadonlyArray<SurveyResponseRow>;
  readonly total: number;
  readonly instruments: ReadonlyArray<{ key: string; name: string }>;
  readonly technicians: ReadonlyArray<{ id: string; label: string }>;
}

const MAX_ROWS = 500;

function filterSql(ctx: RequestContext, f: SurveyResponseFilters) {
  const includeDrafts = f.includeDrafts !== false;
  // Una id que viene de una URL es una afirmación sobre un UUID, no un UUID: compararla malformada
  // en SQL levanta un error del driver, y eso ya diría que la entrada *tenía otra forma*.
  const instanceId = f.instanceId && UUID_SHAPE.test(f.instanceId) ? f.instanceId : null;
  return sql`
    si.tenant_id = ${ctx.tenantId} and si.project_id = ${ctx.projectId}
    and (${includeDrafts} or si.status = 'SUBMITTED')
    and (${instanceId}::uuid is null or si.id = ${instanceId}::uuid)
    and (${f.instrumentKey ?? null}::text is null or st.key = ${f.instrumentKey ?? null})
    and (${f.status ?? null}::text is null or si.status::text = ${f.status ?? null})
    and (${f.technicianUserId ?? null}::uuid is null
         or coalesce(fv.technician_user_id, lc.captured_by_user_id) = ${f.technicianUserId ?? null}::uuid)
    and (${f.fromDate ?? null}::date is null
         or coalesce(si.submitted_at, si.started_at, si.created_at) >= ${f.fromDate ?? null}::date)
    and (${f.toDate ?? null}::date is null
         or coalesce(si.submitted_at, si.started_at, si.created_at) < (${f.toDate ?? null}::date + 1))
    and (${f.search ?? null}::text is null
         or p.parcel_code ilike '%' || ${f.search ?? null} || '%'
         or lc.folio ilike '%' || ${f.search ?? null} || '%'
         or tp.folio ilike '%' || ${f.search ?? null} || '%')
  `;
}

const FROM_CLAUSE = sql`
  from app.survey_instance si
  join app.survey_version sv on sv.tenant_id = si.tenant_id and sv.id = si.survey_version_id
  join app.survey_template st on st.tenant_id = sv.tenant_id and st.id = sv.template_id
  left join app.field_visit fv on fv.tenant_id = si.tenant_id and fv.id = si.visit_id
  left join app.field_assignment fa on fa.tenant_id = si.tenant_id and fa.id = si.assignment_id
  left join app.parcel p on p.tenant_id = fa.tenant_id and p.id = fa.parcel_id
  left join app.field_loose_capture lc on lc.tenant_id = si.tenant_id and lc.id = si.loose_capture_id
  left join app.field_loose_capture_link lk
    on lk.tenant_id = lc.tenant_id and lk.loose_capture_id = lc.id and lk.is_primary
  left join app.parcel lp on lp.tenant_id = lk.tenant_id and lp.id = lk.parcel_id
  left join app.field_temporary_parcel tp on tp.tenant_id = lk.tenant_id and tp.id = lk.temporary_parcel_id
  left join app."user" tech
    on tech.id = coalesce(fv.technician_user_id, lc.captured_by_user_id)
`;

/**
 * La lista de *Encuestas y respuestas*.
 *
 * Incluye las sueltas que ya se vincularon a un predio: nacer sin asignación no es motivo para
 * desaparecer de la consulta, y el equipo que no la encuentra la vuelve a levantar.
 */
export async function loadSurveyResponses(
  db: Database,
  ctx: RequestContext,
  filters: SurveyResponseFilters = {},
): Promise<SurveyResponseList> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.responses.read");
  if (ctx.projectId === null) throw new Error("loadSurveyResponses requires a project context");

  return withFieldContext(db, ctx, async (tx) => {
    const rows = (
      await tx.execute(sql`
        select si.id,
               si.status,
               si.started_at,
               si.submitted_at,
               sv.version_label,
               st.key as instrument_key,
               st.name as instrument_name,
               p.parcel_code as assigned_parcel_code,
               lp.parcel_code as linked_parcel_code,
               lc.folio,
               tp.folio as temporary_reference,
               coalesce(tech.name, '—') as technician_label,
               (select max(a.answered_at) from app.survey_answer a
                 where a.tenant_id = si.tenant_id and a.instance_id = si.id) as last_answer_at,
               (select count(*) from app.survey_answer a
                 where a.tenant_id = si.tenant_id and a.instance_id = si.id)::int as answered_count,
               (select c.original_instance_id from app.survey_correction c
                 where c.tenant_id = si.tenant_id and c.correcting_instance_id = si.id
                 limit 1) as corrects_instance_id,
               (select c.correcting_instance_id from app.survey_correction c
                 where c.tenant_id = si.tenant_id and c.original_instance_id = si.id
                   and c.state = 'APPLIED'
                 limit 1) as superseded_by
        ${FROM_CLAUSE}
        where ${filterSql(ctx, filters)}
        order by coalesce(si.submitted_at, si.started_at, si.created_at) desc
        limit ${MAX_ROWS}
      `)
    ).rows as ReadonlyArray<Record<string, unknown>>;

    const totalRow = (
      await tx.execute(
        sql`select count(*)::int as total ${FROM_CLAUSE} where ${filterSql(ctx, filters)}`,
      )
    ).rows[0] as { total: number } | undefined;

    const instruments = (
      await tx.execute(sql`
        select distinct st.key, st.name
          from app.survey_template st
         where st.tenant_id = ${ctx.tenantId} and st.project_id = ${ctx.projectId}
         order by st.name
      `)
    ).rows as unknown as ReadonlyArray<{ key: string; name: string }>;

    const technicians = (
      await tx.execute(sql`
        select distinct coalesce(fv.technician_user_id, lc.captured_by_user_id)::text as id,
               coalesce(tech.name, '—') as label
        ${FROM_CLAUSE}
        where si.tenant_id = ${ctx.tenantId} and si.project_id = ${ctx.projectId}
          and coalesce(fv.technician_user_id, lc.captured_by_user_id) is not null
        order by 2
      `)
    ).rows as unknown as ReadonlyArray<{ id: string; label: string }>;

    return {
      rows: rows.map((raw) => {
        const folio = (raw.folio as string | null) ?? null;
        const assigned = (raw.assigned_parcel_code as string | null) ?? null;
        const linked = (raw.linked_parcel_code as string | null) ?? null;
        const temporary = (raw.temporary_reference as string | null) ?? null;
        return {
          instanceId: raw.id as string,
          kind: folio === null ? ("ASSIGNED" as const) : ("LOOSE" as const),
          reference: folio ?? assigned ?? linked ?? temporary ?? (raw.id as string).slice(0, 8),
          parcelCode: assigned ?? linked,
          temporaryParcelCode: temporary,
          instrumentName: raw.instrument_name as string,
          instrumentKey: raw.instrument_key as string,
          versionLabel: raw.version_label as string,
          technicianLabel: raw.technician_label as string,
          status: raw.status as InstanceStatus,
          startedAt: raw.started_at === null ? null : new Date(raw.started_at as string),
          submittedAt: raw.submitted_at === null ? null : new Date(raw.submitted_at as string),
          lastReceivedAt:
            raw.last_answer_at === null ? null : new Date(raw.last_answer_at as string),
          answeredCount: Number(raw.answered_count ?? 0),
          correctsInstanceId: (raw.corrects_instance_id as string | null) ?? null,
          supersededByInstanceId: (raw.superseded_by as string | null) ?? null,
        };
      }),
      total: totalRow?.total ?? 0,
      instruments,
      technicians,
    };
  });
}

/** Qué se puede decir de una respuesta: hay valor, no aplica, no se contestó, o está reservada. */
export type AnswerState = "ANSWERED" | "RESERVED" | "UNANSWERED";

export interface ResponseAnswerLine {
  readonly code: string;
  readonly ordinal: number;
  readonly section: string | null;
  readonly prompt: string;
  readonly type: QuestionType;
  readonly sensitivity: QuestionSensitivity;
  readonly required: boolean;
  readonly state: AnswerState;
  /** Las etiquetas legibles; para selección múltiple, todas las elegidas. Vacío si no hay valor. */
  readonly readable: string;
  /** El código estable de la opción (o los códigos), cuando lo hay. */
  readonly optionCodes: ReadonlyArray<string>;
}

export interface SurveyResponseDetail {
  readonly header: SurveyResponseRow;
  readonly projectName: string;
  readonly campaignName: string | null;
  readonly answers: ReadonlyArray<ResponseAnswerLine>;
  readonly attachments: ReadonlyArray<ResponseAttachment>;
}

export interface ResponseAttachment {
  readonly id: string;
  readonly kind: string;
  readonly capturedAt: Date;
  readonly sizeBytes: number | null;
  readonly mimeType: string | null;
  readonly note: string | null;
}

/**
 * Lee una respuesta contra **la definición con la que se contestó**, nunca contra el cuestionario
 * vigente. Una versión posterior puede haber quitado una pregunta o añadido otra, y reinterpretar
 * una entrevista antigua con el formulario nuevo sería contar algo que nadie preguntó.
 */
export function readableAnswer(
  question: SurveyQuestionView,
  answer: AnswerView | undefined,
  formatNumber: (value: number) => string,
): ResponseAnswerLine {
  const base = {
    code: question.code,
    ordinal: question.ordinal,
    section: question.section,
    prompt: question.prompt,
    type: question.type,
    sensitivity: question.sensitivity,
    required: question.required,
  } as const;
  if (answer === undefined) {
    return { ...base, state: "UNANSWERED", readable: "", optionCodes: [] };
  }
  if (answer.kind === "reserved") {
    return { ...base, state: "RESERVED", readable: "", optionCodes: [] };
  }
  const label = (code: string) =>
    question.options.find((option) => option.code === code)?.label ?? code;
  switch (answer.kind) {
    case "text":
      return { ...base, state: "ANSWERED", readable: answer.value, optionCodes: [] };
    case "number":
      return { ...base, state: "ANSWERED", readable: formatNumber(answer.value), optionCodes: [] };
    case "boolean":
      // Un «No» es una respuesta. Nunca una celda vacía.
      return {
        ...base,
        state: "ANSWERED",
        readable: answer.value ? "boolean.yes" : "boolean.no",
        optionCodes: [],
      };
    case "date":
      return { ...base, state: "ANSWERED", readable: answer.value, optionCodes: [] };
    case "option":
      return {
        ...base,
        state: "ANSWERED",
        readable: label(answer.optionCode),
        optionCodes: [answer.optionCode],
      };
    case "options":
      return {
        ...base,
        state: "ANSWERED",
        readable: answer.optionCodes.map(label).join(" · "),
        optionCodes: answer.optionCodes,
      };
  }
}

export async function loadSurveyResponseDetail(
  db: Database,
  ctx: RequestContext,
  instanceId: string,
  formatNumber: (value: number) => string = (value) => String(value),
): Promise<SurveyResponseDetail> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.responses.read");
  if (ctx.projectId === null) throw new Error("loadSurveyResponseDetail requires a project");
  if (!UUID_SHAPE.test(instanceId)) throw new NotFound("survey response");

  return withFieldContext(db, ctx, async (tx) => {
    const detail = await readDetail(tx, ctx, instanceId, formatNumber);
    if (detail === null) throw new NotFound("survey response");
    return detail;
  });
}

async function readDetail(
  tx: DbTx,
  ctx: RequestContext,
  instanceId: string,
  formatNumber: (value: number) => string,
): Promise<SurveyResponseDetail | null> {
  const raw = (
    await tx.execute(sql`
      select si.id, si.status, si.started_at, si.submitted_at, si.survey_version_id,
             sv.version_label, st.key as instrument_key, st.name as instrument_name,
             p.parcel_code as assigned_parcel_code, lp.parcel_code as linked_parcel_code,
             lc.folio, tp.folio as temporary_reference,
             coalesce(tech.name, '—') as technician_label,
             pr.name as project_name,
             c.name as campaign_name,
             (select max(a.answered_at) from app.survey_answer a
               where a.tenant_id = si.tenant_id and a.instance_id = si.id) as last_answer_at,
             (select count(*) from app.survey_answer a
               where a.tenant_id = si.tenant_id and a.instance_id = si.id)::int as answered_count,
             (select cc.original_instance_id from app.survey_correction cc
               where cc.tenant_id = si.tenant_id and cc.correcting_instance_id = si.id
               limit 1) as corrects_instance_id,
             (select cc.correcting_instance_id from app.survey_correction cc
               where cc.tenant_id = si.tenant_id and cc.original_instance_id = si.id
                 and cc.state = 'APPLIED' limit 1) as superseded_by
      ${FROM_CLAUSE}
      join app.project pr on pr.id = si.project_id
      left join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      where si.tenant_id = ${ctx.tenantId} and si.project_id = ${ctx.projectId}
        and si.id = ${instanceId}
    `)
  ).rows[0] as Record<string, unknown> | undefined;
  if (!raw) return null;

  const questions = await loadSurveyQuestions(tx, ctx, raw.survey_version_id as string);
  const answers = await loadInstanceAnswers(tx, ctx, instanceId);
  const attachments = (
    await tx.execute(sql`
      select fm.id, fm.kind::text as kind, fm.captured_at, fm.note,
             so.size_bytes, so.mime_type
        from app.field_media fm
        left join app.stored_object so on so.tenant_id = fm.tenant_id and so.id = fm.stored_object_id
       where fm.tenant_id = ${ctx.tenantId}
         and (fm.visit_id = (select visit_id from app.survey_instance where id = ${instanceId})
              or fm.loose_capture_id = (select loose_capture_id from app.survey_instance where id = ${instanceId}))
       order by fm.captured_at
    `)
  ).rows as ReadonlyArray<Record<string, unknown>>;

  const folio = (raw.folio as string | null) ?? null;
  const assigned = (raw.assigned_parcel_code as string | null) ?? null;
  const linked = (raw.linked_parcel_code as string | null) ?? null;
  const temporary = (raw.temporary_reference as string | null) ?? null;

  return {
    header: {
      instanceId: raw.id as string,
      kind: folio === null ? "ASSIGNED" : "LOOSE",
      reference: folio ?? assigned ?? linked ?? temporary ?? (raw.id as string).slice(0, 8),
      parcelCode: assigned ?? linked,
      temporaryParcelCode: temporary,
      instrumentName: raw.instrument_name as string,
      instrumentKey: raw.instrument_key as string,
      versionLabel: raw.version_label as string,
      technicianLabel: raw.technician_label as string,
      status: raw.status as InstanceStatus,
      startedAt: raw.started_at === null ? null : new Date(raw.started_at as string),
      submittedAt: raw.submitted_at === null ? null : new Date(raw.submitted_at as string),
      lastReceivedAt: raw.last_answer_at === null ? null : new Date(raw.last_answer_at as string),
      answeredCount: Number(raw.answered_count ?? 0),
      correctsInstanceId: (raw.corrects_instance_id as string | null) ?? null,
      supersededByInstanceId: (raw.superseded_by as string | null) ?? null,
    },
    projectName: raw.project_name as string,
    campaignName: (raw.campaign_name as string | null) ?? null,
    answers: questions.map((question) =>
      readableAnswer(question, answers[question.code], formatNumber),
    ),
    attachments: attachments.map((row) => ({
      id: row.id as string,
      kind: row.kind as string,
      capturedAt: new Date(row.captured_at as string),
      sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
      mimeType: (row.mime_type as string | null) ?? null,
      note: (row.note as string | null) ?? null,
    })),
  };
}

export interface ResponsesExport {
  readonly tenantName: string;
  readonly projectName: string;
  readonly generatedAt: Date;
  readonly filtersDescription: string;
  readonly includesDrafts: boolean;
  readonly exportsPersonalValues: boolean;
  readonly responses: ReadonlyArray<SurveyResponseDetail>;
}

/**
 * El conjunto que pide el filtro — **todo el conjunto**, no la página visible.
 *
 * Y una decisión que vale la pena nombrar: cuando quien exporta no tiene `pii.export`, el valor
 * personal no se lee aquí y nunca entra al archivo. No se lee y luego se tacha; sencillamente no
 * se pide, porque un valor que no está en memoria no se escapa por un camino que nadie revisó.
 */
export async function buildResponsesExport(
  db: Database,
  ctx: RequestContext,
  filters: SurveyResponseFilters,
  options: {
    readonly tenantName: string;
    readonly projectName: string;
    readonly generatedAt: Date;
    readonly filtersDescription: string;
    readonly formatNumber?: (value: number) => string;
    /** El formato que se está entregando, para el rastro. `null` cuando nadie baja nada. */
    readonly format?: "xlsx" | "csv" | null;
  },
): Promise<ResponsesExport> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.responses.read");
  requirePermission(ctx, "field.responses.export");
  if (ctx.projectId === null) throw new Error("buildResponsesExport requires a project context");

  const list = await loadSurveyResponses(db, ctx, filters);
  const formatNumber = options.formatNumber ?? ((value: number) => String(value));
  const exportsPersonalValues = ctx.permissions.has("pii.export");

  const responses = await withFieldContext(db, ctx, async (tx) => {
    const details: SurveyResponseDetail[] = [];
    for (const row of list.rows) {
      const detail = await readDetail(tx, ctx, row.instanceId, formatNumber);
      if (detail !== null) details.push(withheldWhenNotExportable(detail, exportsPersonalValues));
    }

    /*
     * El rastro se escribe aquí, dentro de la misma transacción con contexto, y no en la ruta.
     *
     * No es una preferencia de capas: `audit.log` tiene su política de fila como cualquier otra
     * tabla, y una transacción abierta sin `app.tenant_id` la incumple. Escribirlo donde el
     * contexto ya está puesto es lo que hace que la descarga **no pueda** entregarse sin dejar
     * constancia — si el `insert` falla, falla la descarga entera.
     */
    if (options.format && details.length > 0) {
      await recordAudit(
        tx,
        { tenantId: ctx.tenantId, projectId: ctx.projectId },
        { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
        {
          action: "field.responses.exported",
          objectKind: "survey_response_export",
          objectId: null,
          details: {
            format: options.format,
            responses: details.length,
            answerRows: details.reduce((count, one) => count + one.answers.length, 0),
            personalValuesIncluded: exportsPersonalValues,
            includesDrafts: filters.includeDrafts !== false,
            // El filtro **descrito**, no sus valores: un filtro por predio o por folio nombra un
            // sitio y a veces a una familia.
            filters: options.filtersDescription,
          },
        },
      );
    }
    return details;
  });

  // Una descarga individual de algo que no existe —o que es de otro proyecto— es un 404, no un
  // libro vacío: un archivo con cero filas se parece demasiado a una encuesta sin respuestas.
  if (filters.instanceId && responses.length === 0) throw new NotFound("survey response");

  return {
    tenantName: options.tenantName,
    projectName: options.projectName,
    generatedAt: options.generatedAt,
    filtersDescription: options.filtersDescription,
    includesDrafts: filters.includeDrafts !== false,
    exportsPersonalValues,
    responses,
  };
}

/**
 * Leer un valor personal y sacarlo del producto son dos permisos (ADR-059).
 *
 * Quien tiene `pii.read` ve el nombre en pantalla, bajo su sesión y con su rastro. Para que ese
 * nombre viaje dentro de un archivo hace falta además `pii.export`; sin él la celda dice
 * *reservada*, que es verdad — hay respuesta — y no es un hueco.
 */
function withheldWhenNotExportable(
  detail: SurveyResponseDetail,
  exportsPersonalValues: boolean,
): SurveyResponseDetail {
  if (exportsPersonalValues) return detail;
  return {
    ...detail,
    answers: detail.answers.map((line) =>
      line.sensitivity === "NON_PERSONAL" || line.state !== "ANSWERED"
        ? line
        : { ...line, state: "RESERVED" as const, readable: "", optionCodes: [] },
    ),
  };
}
