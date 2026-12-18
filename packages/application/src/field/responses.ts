import { type Database, type DbTx } from "@eia/db";
import {
  InvalidInput,
  isApplicable,
  NotFound,
  requireCapability,
  requirePermission,
  type AnswerInput,
  type InstanceStatus,
  type Regime,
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
 * *Encuestas y respuestas*: leer lo que el servidor ha recibido, y bajarlo (ADR-059).
 *
 * Tres reglas gobiernan este módulo entero.
 *
 * **Es de lectura.** No hay aquí ningún `insert` sobre una respuesta, ningún `update` y ninguna
 * llamada a un caso de uso de captura. Abrir una entrevista o exportarla no cambia su contenido, su
 * estado, su autoría ni sus fechas, y el coordinador que la revisa no se convierte en su autor.
 *
 * **La respuesta que no se puede leer se nombra, no se borra.** Una pregunta sin contestar, una que
 * no aplica, una reservada y una respondida son cuatro cosas distintas, y las cuatro se escriben.
 * Ninguna es una celda vacía.
 *
 * **La pantalla se pagina; el archivo no.** La lista se recorta a lo que cabe en una pantalla y dice
 * cuántas hay en total; la exportación recorre el conjunto entero que cumple el filtro. Son dos
 * consultas a propósito: la primera que las compartió entregaba un Excel recortado anunciándose
 * como completo.
 */

export type ResponseKind = "ASSIGNED" | "LOOSE";

/**
 * El vínculo **vigente** de una encuesta suelta, que no es `is_primary`.
 *
 * El índice único parcial admite una fila primary que no sustituye a nada, y una corrección es otra
 * fila primary que sustituye a la anterior: una suelta corregida dos veces tiene tres filas primary
 * y exactamente una vigente, la que nada sustituye. Leer `is_primary` a secas duplicaba la fila
 * **y** enseñaba el destino anterior al lado del nuevo. Una retirada es una fila no-primary que
 * sustituye a la viva, de modo que después de retirar no hay ninguna vigente — que es lo correcto.
 *
 * El criterio está escrito una vez aquí porque `loose-capture-links.ts` lo repite en cuatro
 * consultas, y dos definiciones de «vigente» acaban discrepando justo donde no se nota.
 *
 * Va como subconsulta agregada y no como predicado del propio `join` por la misma razón que los
 * recuentos de abajo: puesto en el `join`, el `not exists` se evalúa una vez por fila exterior y a
 * 501 encuestas la consulta agotaba el tiempo de sentencia. Y va como `left join` y no como
 * anti-join en el `where` por una razón de significado: una suelta cuyo vínculo se **retiró** no
 * tiene ninguno vigente, y un anti-join la haría desaparecer de la consulta en lugar de enseñarla
 * sin destino, que es exactamente lo que hay que decir de ella.
 */
const LIVE_LINKS = sql`(
  select l.tenant_id, l.loose_capture_id,
         lp.parcel_code as linked_parcel_code,
         tp.folio as temporary_folio
    from app.field_loose_capture_link l
    left join app.parcel lp on lp.tenant_id = l.tenant_id and lp.id = l.parcel_id
    left join app.field_temporary_parcel tp
      on tp.tenant_id = l.tenant_id and tp.id = l.temporary_parcel_id
   where l.is_primary
     and not exists (select 1 from app.field_loose_capture_link s
                      where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)
)`;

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
  readonly regime: Regime | null;
  readonly startedAt: Date | null;
  readonly submittedAt: Date | null;
  /**
   * La respuesta más reciente que el servidor recibió de esta entrevista.
   *
   * Es `max(answered_at)` sobre las respuestas, y el nombre lo dice con precisión: una fotografía
   * posterior **no** la mueve, y un borrador reabierto sin contestar nada tampoco. Lo que esta
   * fecha contesta es *¿cuándo llegó la última respuesta?*, no *¿cuándo tocó alguien esta ficha?*.
   */
  readonly lastAnswerReceivedAt: Date | null;
  readonly answeredCount: number;
  readonly attachmentCount: number;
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

/** Cuántas filas enseña la pantalla. No tiene nada que ver con cuántas baja el archivo. */
const SCREEN_ROWS = 500;

/**
 * Techo declarado de la exportación, y una negativa en lugar de un recorte.
 *
 * El operativo real llega a 170 predios × 3 fichas, más sueltas y revisitas, así que 500 recortaba
 * un conjunto normal. Un techo sigue haciendo falta —un libro de cálculo se construye en memoria—
 * pero cuando se alcanza esto **se niega y lo dice**, en vez de entregar un archivo incompleto que
 * se anuncia como el conjunto entero.
 */
const EXPORT_MAX_RESPONSES = 20_000;

export class ResponseExportTooLarge extends InvalidInput {
  constructor(readonly matched: number) {
    super(
      `response_export_too_large: ${matched} responses match the filter, more than the ${EXPORT_MAX_RESPONSES} this export builds at once`,
    );
    this.name = "ResponseExportTooLarge";
  }
}

function filterSql(ctx: RequestContext, f: SurveyResponseFilters) {
  const includeDrafts = f.includeDrafts !== false;
  return sql`
    si.tenant_id = ${ctx.tenantId} and si.project_id = ${ctx.projectId}
    and (${includeDrafts} or si.status = 'SUBMITTED')
    and (${f.instanceId ?? null}::uuid is null or si.id = ${f.instanceId ?? null}::uuid)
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
         -- Una suelta ya vinculada al predio definitivo pertenece a ese predio: buscarla sólo por
         -- la asignación la dejaba fuera del filtro del predio al que de hecho se refiere.
         or lk.linked_parcel_code ilike '%' || ${f.search ?? null} || '%'
         or lc.folio ilike '%' || ${f.search ?? null} || '%'
         or lk.temporary_folio ilike '%' || ${f.search ?? null} || '%')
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
  left join ${LIVE_LINKS} lk on lk.tenant_id = lc.tenant_id and lk.loose_capture_id = lc.id
  left join app."user" tech
    on tech.id = coalesce(fv.technician_user_id, lc.captured_by_user_id)
`;

/** El orden en el que se leen, y es el mismo en pantalla y en el archivo. */
const ORDER_BY = sql`order by coalesce(si.submitted_at, si.started_at, si.created_at) desc, si.id`;

const ROW_COLUMNS = sql`
  select si.id,
         si.status,
         si.started_at,
         si.submitted_at,
         sv.version_label,
         st.key as instrument_key,
         st.name as instrument_name,
         p.parcel_code as assigned_parcel_code,
         lk.linked_parcel_code,
         lc.folio,
         lk.temporary_folio,
         coalesce(tech.name, '—') as technician_label,
         pr_rec.regime,
         ans.last_answer_at,
         coalesce(ans.answered_count, 0) as answered_count,
         coalesce(med.attachment_count, 0) as attachment_count,
         corr.original_instance_id as corrects_instance_id,
         sup.correcting_instance_id as superseded_by
`;

/**
 * Los recuentos y las relaciones, agregados **una vez** en vez de una por fila.
 *
 * Eran cinco subconsultas correlacionadas, y a 501 encuestas la exportación agotaba el tiempo de
 * sentencia: cada subconsulta reevaluaba las funciones de la política de fila
 * (`has_project_access`, `current_user_id`) para cada fila, de modo que el coste crecía con el
 * cuadrado del trabajo. Agregadas aparte se evalúan una sola vez y la pantalla también va más
 * rápida. Nada cambia de lo que dicen: son los mismos recuentos sobre las mismas tablas, bajo las
 * mismas políticas.
 */
const COUNT_JOINS = sql`
  left join app.provenance_record pr_rec
    on pr_rec.tenant_id = si.tenant_id and pr_rec.id = si.provenance_id
  left join (
    select a.instance_id, count(*)::int as answered_count, max(a.answered_at) as last_answer_at
      from app.survey_answer a
     group by a.instance_id
  ) ans on ans.instance_id = si.id
  left join (
    select coalesce(m.visit_id, m.loose_capture_id) as anchor_id, count(*)::int as attachment_count
      from app.field_media m
     group by coalesce(m.visit_id, m.loose_capture_id)
  ) med on med.anchor_id = coalesce(si.visit_id, si.loose_capture_id)
  left join app.survey_correction corr
    on corr.tenant_id = si.tenant_id and corr.correcting_instance_id = si.id
  left join app.survey_correction sup
    on sup.tenant_id = si.tenant_id and sup.original_instance_id = si.id and sup.state = 'APPLIED'
`;

interface RawRow {
  readonly id: string;
  readonly status: InstanceStatus;
  readonly started_at: string | null;
  readonly submitted_at: string | null;
  readonly version_label: string;
  readonly instrument_key: string;
  readonly instrument_name: string;
  readonly assigned_parcel_code: string | null;
  readonly linked_parcel_code: string | null;
  readonly folio: string | null;
  readonly temporary_folio: string | null;
  readonly technician_label: string;
  readonly regime: Regime | null;
  readonly last_answer_at: string | null;
  readonly answered_count: number;
  readonly attachment_count: number;
  readonly corrects_instance_id: string | null;
  readonly superseded_by: string | null;
}

function toRow(raw: RawRow): SurveyResponseRow {
  const folio = raw.folio ?? null;
  const assigned = raw.assigned_parcel_code ?? null;
  const linked = raw.linked_parcel_code ?? null;
  const temporary = raw.temporary_folio ?? null;
  return {
    instanceId: raw.id,
    kind: folio === null ? "ASSIGNED" : "LOOSE",
    reference: folio ?? assigned ?? linked ?? temporary ?? raw.id.slice(0, 8),
    parcelCode: assigned ?? linked,
    temporaryParcelCode: temporary,
    instrumentName: raw.instrument_name,
    instrumentKey: raw.instrument_key,
    versionLabel: raw.version_label,
    technicianLabel: raw.technician_label,
    status: raw.status,
    regime: raw.regime,
    startedAt: raw.started_at === null ? null : new Date(raw.started_at),
    submittedAt: raw.submitted_at === null ? null : new Date(raw.submitted_at),
    lastAnswerReceivedAt: raw.last_answer_at === null ? null : new Date(raw.last_answer_at),
    answeredCount: Number(raw.answered_count ?? 0),
    attachmentCount: Number(raw.attachment_count ?? 0),
    correctsInstanceId: raw.corrects_instance_id ?? null,
    supersededByInstanceId: raw.superseded_by ?? null,
  };
}

/**
 * Un identificador que viene de una URL es una afirmación sobre un UUID, no un UUID.
 *
 * Y si se descarta en silencio, la descarga **individual** de un identificador malformado se
 * convierte en la descarga del proyecto entero: el filtro desaparece y el archivo trae todo. Por eso
 * se rechaza aquí, antes de consultar nada, y en el caso de uso y no sólo en la ruta.
 */
function assertInstanceIdShape(instanceId: string | null | undefined): void {
  if (instanceId !== null && instanceId !== undefined && !UUID_SHAPE.test(instanceId)) {
    throw new NotFound("survey response");
  }
}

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
  assertInstanceIdShape(filters.instanceId);

  return withFieldContext(db, ctx, async (tx) => {
    const rows = (
      await tx.execute(sql`
        ${ROW_COLUMNS}
        ${FROM_CLAUSE}
        ${COUNT_JOINS}
        where ${filterSql(ctx, filters)}
        ${ORDER_BY}
        limit ${SCREEN_ROWS}
      `)
    ).rows as unknown as ReadonlyArray<RawRow>;

    const total = await countMatching(tx, ctx, filters);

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

    return { rows: rows.map(toRow), total, instruments, technicians };
  });
}

async function countMatching(
  tx: DbTx,
  ctx: RequestContext,
  filters: SurveyResponseFilters,
): Promise<number> {
  const row = (
    await tx.execute(
      sql`select count(*)::int as total ${FROM_CLAUSE} where ${filterSql(ctx, filters)}`,
    )
  ).rows[0] as { total: number } | undefined;
  return row?.total ?? 0;
}

/** Qué se puede decir de una respuesta. Cuatro cosas, y ninguna es una celda vacía. */
export type AnswerState =
  "ANSWERED" | "ANSWERED_NOT_APPLICABLE" | "RESERVED" | "UNANSWERED" | "NOT_APPLICABLE";

export interface ResponseAnswerLine {
  readonly code: string;
  readonly ordinal: number;
  readonly section: string | null;
  readonly prompt: string;
  readonly type: QuestionType;
  readonly sensitivity: QuestionSensitivity;
  readonly required: boolean;
  /**
   * Si la condición de la pregunta se cumple con lo que esta entrevista contestó.
   *
   * Va aparte del estado porque son dos hechos distintos: una pregunta puede **no aplicar hoy** y
   * tener de todos modos un valor guardado de cuando sí aplicaba, y borrarlo de la lectura sería
   * ocultar algo que el técnico escribió. Lo inaplicable sin valor es `NOT_APPLICABLE`; lo
   * inaplicable **con** valor es `ANSWERED_NOT_APPLICABLE`, que es el valor y el aviso a la vez.
   *
   * Lo segundo se separó de `ANSWERED` el 18 de diciembre de 2026, con «Otras (especifique)»: al
   * desmarcar «Otras» el texto se conserva —y debe conservarse, porque volver a marcarla lo
   * recupera— pero el estado seguía leyéndose «Respondida», que es presentarlo como respuesta
   * vigente de un campo que ya no aplica. La bandera lo decía en otra columna; quien mirase el
   * estado, no.
   */
  readonly applicable: boolean;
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
  readonly originalFilename: string | null;
  readonly note: string | null;
  /** Qué es: una fotografía tomada, una imagen elegida o un archivo adjuntado (ADR-060). */
  readonly origin: string | null;
  /**
   * El apartado del cuestionario que lo pide, cuando el adjunto contesta a uno.
   *
   * Nulo en una fotografía de la visita, que pertenece a la visita entera y no a una pregunta. Lo
   * lleva un croquis, y por eso un lector puede saber que lo que mira es el croquis del apartado
   * 3.4 y no una foto más del predio (migración 0086).
   */
  readonly section: string | null;
}

/**
 * Traduce lo leído a lo que el evaluador de aplicabilidad del dominio entiende.
 *
 * Una respuesta **reservada** se traduce a `blank`, y eso es deliberado: `isApplicable` trata una
 * condicionante en blanco como *sí aplica*, que es la dirección segura, y resolver la condición
 * leyendo el valor personal oculto sería inferir —y a veces revelar— precisamente lo que la política
 * protege. Una pregunta puede así aparecer como *sin responder* cuando su condicionante es un dato
 * personal que quien lee no ve; decirlo al revés afirmaría que no aplica sin saberlo.
 */
function asAnswerInput(view: AnswerView | undefined): AnswerInput {
  if (view === undefined || view.kind === "reserved") return { kind: "blank" };
  return view;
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
  applicable = true,
): ResponseAnswerLine {
  const base = {
    code: question.code,
    ordinal: question.ordinal,
    section: question.section,
    prompt: question.prompt,
    type: question.type,
    sensitivity: question.sensitivity,
    required: question.required,
    applicable,
  } as const;
  if (answer === undefined) {
    return {
      ...base,
      // Una pregunta que la propia ficha no hacía no es una omisión del técnico. Si la respuesta
      // ambiental fue «No», *¿Cuáles?* no se le reprocha a nadie.
      state: applicable ? "UNANSWERED" : "NOT_APPLICABLE",
      readable: "",
      optionCodes: [],
    };
  }
  if (answer.kind === "reserved") {
    return { ...base, state: "RESERVED", readable: "", optionCodes: [] };
  }
  /* Hay valor. Si hoy no aplica, el estado lo dice además de mostrarlo. */
  const respondida = applicable ? ("ANSWERED" as const) : ("ANSWERED_NOT_APPLICABLE" as const);
  const label = (code: string) =>
    question.options.find((option) => option.code === code)?.label ?? code;
  switch (answer.kind) {
    case "text":
      return { ...base, state: respondida, readable: answer.value, optionCodes: [] };
    case "number":
      return { ...base, state: respondida, readable: formatNumber(answer.value), optionCodes: [] };
    case "boolean":
      // Un «No» es una respuesta. Nunca una celda vacía.
      return {
        ...base,
        state: respondida,
        readable: answer.value ? "boolean.yes" : "boolean.no",
        optionCodes: [],
      };
    case "date":
      return { ...base, state: respondida, readable: answer.value, optionCodes: [] };
    case "option":
      return {
        ...base,
        state: respondida,
        readable: label(answer.optionCode),
        optionCodes: [answer.optionCode],
      };
    case "options":
      return {
        ...base,
        state: respondida,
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
  assertInstanceIdShape(instanceId);

  return withFieldContext(db, ctx, async (tx) => {
    const detail = await readDetail(tx, ctx, instanceId, formatNumber, false);
    if (detail === null) throw new NotFound("survey response");
    return detail;
  });
}

async function readDetail(
  tx: DbTx,
  ctx: RequestContext,
  instanceId: string,
  formatNumber: (value: number) => string,
  withholdPersonalValues: boolean,
): Promise<SurveyResponseDetail | null> {
  const raw = (
    await tx.execute(sql`
      ${ROW_COLUMNS},
             si.survey_version_id,
             prj.name as project_name,
             c.name as campaign_name
      ${FROM_CLAUSE}
      ${COUNT_JOINS}
      join app.project prj on prj.id = si.project_id
      left join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
      where si.tenant_id = ${ctx.tenantId} and si.project_id = ${ctx.projectId}
        and si.id = ${instanceId}
    `)
  ).rows[0] as unknown as
    | (RawRow & { survey_version_id: string; project_name: string; campaign_name: string | null })
    | undefined;
  if (!raw) return null;

  const questions = await loadSurveyQuestions(tx, ctx, raw.survey_version_id);
  const answers = await loadInstanceAnswers(tx, ctx, instanceId, { withholdPersonalValues });
  const attachments = (
    await tx.execute(sql`
      select fm.id, fm.kind::text as kind, fm.captured_at, fm.note,
             coalesce(fm.source, fm.location_source) as location_source, fm.section,
             so.size_bytes, so.mime_type, so.original_filename
        from app.field_media fm
        left join app.stored_object so on so.tenant_id = fm.tenant_id and so.id = fm.stored_object_id
       where fm.tenant_id = ${ctx.tenantId}
         and (fm.visit_id = (select visit_id from app.survey_instance where id = ${instanceId})
              or fm.loose_capture_id = (select loose_capture_id from app.survey_instance where id = ${instanceId}))
       order by fm.captured_at
    `)
  ).rows as unknown as ReadonlyArray<Record<string, unknown>>;

  /*
   * El evaluador del dominio, no una segunda interpretación del formulario aquí.
   *
   * `isApplicable` es el mismo que valida una ficha antes de enviarla, así que el visor y el
   * validador no pueden discrepar sobre si una pregunta se hacía o no.
   */
  const inputs = new Map<string, AnswerInput>(
    questions.map((question) => [question.code, asAnswerInput(answers[question.code])]),
  );

  return {
    header: toRow(raw),
    projectName: raw.project_name,
    campaignName: raw.campaign_name ?? null,
    answers: questions.map((question) =>
      readableAnswer(
        question,
        answers[question.code],
        formatNumber,
        isApplicable(question, inputs),
      ),
    ),
    attachments: attachments.map((row) => ({
      id: row.id as string,
      kind: row.kind as string,
      capturedAt: new Date(row.captured_at as string),
      sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
      mimeType: (row.mime_type as string | null) ?? null,
      originalFilename: (row.original_filename as string | null) ?? null,
      note: (row.note as string | null) ?? null,
      origin: (row.location_source as string | null) ?? null,
      section: (row.section as string | null) ?? null,
    })),
  };
}

/**
 * Una lista de identificadores como parámetros, uno por hueco.
 *
 * No como un literal de array: el controlador entrega un arreglo de JavaScript al parámetro y
 * Postgres lo rechaza (`Array value must start with "{"`). Son parámetros de verdad, así que un
 * identificador sigue sin poder ser SQL, y el techo de la exportación los mantiene muy por debajo
 * del límite de parámetros de una sentencia.
 */
function idList(ids: ReadonlyArray<string>) {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

/**
 * Las respuestas de muchas entrevistas, en una consulta, con el mismo reparto `app` / `pii`.
 *
 * Es la versión por conjunto de `loadInstanceAnswers`, y repite su `coalesce` y su `left join` a
 * propósito: el `left join` **es** la autorización (ADR-056). Cuando quien exporta no tiene
 * `pii.export`, el `join` no se escribe en absoluto y el valor personal no llega a leerse — el
 * cascarón queda con todas sus columnas en NULL y la lectura lo nombra `reserved`.
 */
async function loadAnswersForInstances(
  tx: DbTx,
  ctx: RequestContext,
  instanceIds: ReadonlyArray<string>,
  withholdPersonalValues: boolean,
): Promise<Map<string, Record<string, AnswerView>>> {
  const byInstance = new Map<string, Record<string, AnswerView>>();
  if (instanceIds.length === 0) return byInstance;

  const rows = (
    await tx.execute(sql`
      select a.instance_id::text as instance_id,
             q.code,
             q.type,
             q.sensitivity,
             coalesce(a.text_value, p.text_value) as text_value,
             coalesce(a.number_value, p.number_value) as number_value,
             coalesce(a.boolean_value, p.boolean_value) as boolean_value,
             coalesce(a.date_value, p.date_value) as date_value,
             coalesce(o.code, po.code) as option_code,
             coalesce(
               json_agg(mo.code order by mo.ordinal) filter (where mo.code is not null), '[]'
             ) as option_codes
        from app.survey_answer a
        join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
        ${
          withholdPersonalValues
            ? sql`left join (select null::uuid as tenant_id, null::uuid as answer_id,
                                    null::text as text_value, null::numeric as number_value,
                                    null::boolean as boolean_value, null::date as date_value,
                                    null::uuid as option_id) p
                    on p.tenant_id = a.tenant_id and p.answer_id = a.id`
            : sql`left join pii.survey_answer_value p
                    on p.tenant_id = a.tenant_id and p.answer_id = a.id`
        }
        left join app.survey_option o on o.tenant_id = a.tenant_id and o.id = a.option_id
        left join app.survey_option po on po.tenant_id = a.tenant_id and po.id = p.option_id
        left join app.survey_answer_option sao
          on sao.tenant_id = a.tenant_id and sao.answer_id = a.id
        left join app.survey_option mo on mo.tenant_id = a.tenant_id and mo.id = sao.option_id
       where a.tenant_id = ${ctx.tenantId}
         and a.instance_id in (${idList(instanceIds)})
       group by a.instance_id, q.code, q.type, q.sensitivity,
                coalesce(a.text_value, p.text_value),
                coalesce(a.number_value, p.number_value),
                coalesce(a.boolean_value, p.boolean_value),
                coalesce(a.date_value, p.date_value), coalesce(o.code, po.code)
    `)
  ).rows as unknown as ReadonlyArray<{
    instance_id: string;
    code: string;
    type: QuestionType;
    sensitivity: string;
    text_value: string | null;
    number_value: string | null;
    boolean_value: boolean | null;
    date_value: string | null;
    option_code: string | null;
    option_codes: ReadonlyArray<string>;
  }>;

  for (const raw of rows) {
    const bucket = byInstance.get(raw.instance_id) ?? {};
    byInstance.set(raw.instance_id, bucket);
    /*
     * La fila existe y el valor no se resolvió: para una pregunta personal eso significa que no se
     * puede leer, no que nadie contestara — el cascarón sólo se escribe cuando hay respuesta.
     * `MULTI_CHOICE` queda fuera porque una personal de opción múltiple no tiene destino y la base
     * la rechaza al capturarla, así que una lista vacía aquí es una lista vacía.
     */
    if (raw.sensitivity !== "NON_PERSONAL" && raw.type !== "MULTI_CHOICE") {
      const sinValor =
        raw.text_value === null &&
        raw.number_value === null &&
        raw.boolean_value === null &&
        raw.date_value === null &&
        raw.option_code === null;
      if (sinValor) {
        bucket[raw.code] = { kind: "reserved" };
        continue;
      }
    }
    switch (raw.type) {
      case "SHORT_TEXT":
      case "LONG_TEXT":
        if (raw.text_value !== null) bucket[raw.code] = { kind: "text", value: raw.text_value };
        break;
      case "INTEGER":
      case "DECIMAL":
        if (raw.number_value !== null) {
          bucket[raw.code] = { kind: "number", value: Number(raw.number_value) };
        }
        break;
      case "BOOLEAN":
        if (raw.boolean_value !== null) {
          bucket[raw.code] = { kind: "boolean", value: raw.boolean_value };
        }
        break;
      case "DATE":
        if (raw.date_value !== null) bucket[raw.code] = { kind: "date", value: raw.date_value };
        break;
      case "SINGLE_CHOICE":
        if (raw.option_code !== null) {
          bucket[raw.code] = { kind: "option", optionCode: raw.option_code };
        }
        break;
      case "MULTI_CHOICE":
        bucket[raw.code] = { kind: "options", optionCodes: raw.option_codes };
        break;
    }
  }
  return byInstance;
}

/** Los adjuntos de muchas entrevistas, en una consulta y bajo la política de `field_media`. */
async function loadAttachmentsForInstances(
  tx: DbTx,
  ctx: RequestContext,
  instanceIds: ReadonlyArray<string>,
): Promise<Map<string, ReadonlyArray<ResponseAttachment>>> {
  const byInstance = new Map<string, ResponseAttachment[]>();
  if (instanceIds.length === 0) return byInstance;

  const rows = (
    await tx.execute(sql`
      select si.id::text as instance_id, fm.id, fm.kind::text as kind, fm.captured_at, fm.note,
             coalesce(fm.source, fm.location_source) as location_source, fm.section,
             so.size_bytes, so.mime_type, so.original_filename
        from app.survey_instance si
        join app.field_media fm
          on fm.tenant_id = si.tenant_id
         and (fm.visit_id = si.visit_id or fm.loose_capture_id = si.loose_capture_id)
        left join app.stored_object so on so.tenant_id = fm.tenant_id and so.id = fm.stored_object_id
       where si.tenant_id = ${ctx.tenantId} and si.id in (${idList(instanceIds)})
       order by fm.captured_at
    `)
  ).rows as unknown as ReadonlyArray<Record<string, unknown>>;

  for (const row of rows) {
    const key = row.instance_id as string;
    const bucket = byInstance.get(key) ?? [];
    byInstance.set(key, bucket);
    bucket.push({
      id: row.id as string,
      kind: row.kind as string,
      capturedAt: new Date(row.captured_at as string),
      sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
      mimeType: (row.mime_type as string | null) ?? null,
      originalFilename: (row.original_filename as string | null) ?? null,
      note: (row.note as string | null) ?? null,
      origin: (row.location_source as string | null) ?? null,
      section: (row.section as string | null) ?? null,
    });
  }
  return byInstance;
}

export interface ResponsesExport {
  readonly tenantName: string;
  readonly projectName: string;
  readonly projectSlug: string;
  /**
   * `/t/{inquilino}/p/{proyecto}` ya resuelto, para que un adjunto enumerado en el archivo lleve una
   * dirección que de verdad se abre. La primera versión escribía la plantilla sin sustituir.
   */
  readonly workspaceBasePath: string;
  readonly environment: string;
  /** Los regímenes que trae el archivo. Un archivo con simulación dentro lo dice en su cabecera. */
  readonly regimes: ReadonlyArray<Regime>;
  readonly generatedAt: Date;
  readonly filtersDescription: string;
  readonly includesDrafts: boolean;
  readonly exportsPersonalValues: boolean;
  readonly matched: number;
  readonly responses: ReadonlyArray<SurveyResponseDetail>;
}

/**
 * El conjunto que pide el filtro — **todo el conjunto**, no la página visible.
 *
 * Los identificadores se leen en una sola sentencia, que bajo READ COMMITTED ve una instantánea
 * coherente: no hay duplicados ni huecos dentro del conjunto, y una entrevista que llegue después
 * sencillamente no está en él, que es lo que significa la hora de extracción impresa en el archivo.
 *
 * Y una decisión que vale la pena nombrar: cuando quien exporta no tiene `pii.export`, el valor
 * personal **no se lee**. No se lee y luego se tacha; no se pide, porque un valor que no está en
 * memoria no se escapa por una traza, un registro ni una respuesta HTTP que nadie revisó.
 */
export async function buildResponsesExport(
  db: Database,
  ctx: RequestContext,
  filters: SurveyResponseFilters,
  options: {
    readonly tenantName: string;
    readonly projectName: string;
    readonly projectSlug: string;
    readonly workspaceBasePath: string;
    readonly environment: string;
    readonly generatedAt: Date;
    readonly filtersDescription: string;
    /** Qué campos de filtro se usaron, para la auditoría. Nunca sus valores. */
    readonly filterFields: ReadonlyArray<string>;
    readonly formatNumber?: (value: number) => string;
    /** El formato que se está entregando, para el rastro. `null` cuando nadie baja nada. */
    readonly format?: "xlsx" | "csv" | null;
  },
): Promise<ResponsesExport> {
  requireCapability(ctx, "field.surveys");
  requirePermission(ctx, "field.responses.read");
  requirePermission(ctx, "field.responses.export");
  if (ctx.projectId === null) throw new Error("buildResponsesExport requires a project context");
  assertInstanceIdShape(filters.instanceId);

  const formatNumber = options.formatNumber ?? ((value: number) => String(value));
  const exportsPersonalValues = ctx.permissions.has("pii.export");

  const built = await withFieldContext(db, ctx, async (tx) => {
    /*
     * Una exportación no es una lectura con forma de petición, y por eso tiene su propio techo.
     *
     * El conjunto se lee en cuatro consultas, pero las políticas de fila de las nueve tablas que
     * intervienen se evalúan por fila: `has_project_access` es `SECURITY DEFINER`, lo que impide
     * que PostgreSQL la incorpore a la consulta, así que a 500 entrevistas son miles de llamadas a
     * una función que consulta `project_membership`. En un portátil son segundos; en un runner
     * lento, más de veinte, que es el `statement_timeout` con el que se abre toda conexión
     * (`packages/db/src/client.ts`) y que existe para que una **petición** falle pronto y legible.
     *
     * Subirlo aquí, y sólo aquí, es lo honesto: lo que se acota no desaparece —`EXPORT_MAX_RESPONSES`
     * sigue negando por encima de 20 000— y lo que se evita es que una descarga legítima de 510
     * respuestas, que es el tamaño de este operativo, se corte por la mitad por un límite pensado
     * para otra cosa. `SET LOCAL` muere con la transacción, así que ninguna otra lectura lo hereda.
     *
     * Lo que **no** se hace es tocar una política para que la consulta salga barata.
     */
    await tx.execute(sql`set local statement_timeout = 180000`);

    const matched = await countMatching(tx, ctx, filters);
    if (matched > EXPORT_MAX_RESPONSES) throw new ResponseExportTooLarge(matched);

    /*
     * El conjunto se lee **por conjunto**, no fila a fila.
     *
     * Leer cada ficha por separado son cuatro consultas por entrevista: a 510 encuestas son más de
     * dos mil viajes a la base, y la prueba de A1 agotaba el tiempo de sentencia antes de terminar
     * el archivo. Aquí se leen las cabeceras, los cuestionarios de las versiones que aparecen, las
     * respuestas y los adjuntos —cuatro consultas en total— y se agrupan en memoria.
     *
     * Lo que **no** se duplica es la interpretación: `readableAnswer` sigue siendo la única que
     * decide qué dice una opción, un «No» y una cifra, y el visor la llama igual (§9.4). Lo que
     * cambia es de dónde salen las filas, no qué significan.
     */
    const rows = (
      await tx.execute(sql`
        ${ROW_COLUMNS}, si.survey_version_id, prj.name as project_name, c.name as campaign_name
        ${FROM_CLAUSE}
        ${COUNT_JOINS}
        join app.project prj on prj.id = si.project_id
        left join app.survey_campaign c on c.tenant_id = fa.tenant_id and c.id = fa.campaign_id
        where ${filterSql(ctx, filters)}
        ${ORDER_BY}
      `)
    ).rows as unknown as ReadonlyArray<
      RawRow & { survey_version_id: string; project_name: string; campaign_name: string | null }
    >;

    const questionsByVersion = new Map<string, ReadonlyArray<SurveyQuestionView>>();
    for (const versionId of new Set(rows.map((row) => row.survey_version_id))) {
      questionsByVersion.set(versionId, await loadSurveyQuestions(tx, ctx, versionId));
    }

    const answersByInstance = await loadAnswersForInstances(
      tx,
      ctx,
      rows.map((row) => row.id),
      !exportsPersonalValues,
    );
    const attachmentsByInstance = await loadAttachmentsForInstances(
      tx,
      ctx,
      rows.map((row) => row.id),
    );

    const details: SurveyResponseDetail[] = rows.map((row) => {
      const questions = questionsByVersion.get(row.survey_version_id) ?? [];
      const answers = answersByInstance.get(row.id) ?? {};
      const inputs = new Map<string, AnswerInput>(
        questions.map((question) => [question.code, asAnswerInput(answers[question.code])]),
      );
      return {
        header: toRow(row),
        projectName: row.project_name,
        campaignName: row.campaign_name ?? null,
        answers: questions.map((question) =>
          readableAnswer(
            question,
            answers[question.code],
            formatNumber,
            isApplicable(question, inputs),
          ),
        ),
        attachments: attachmentsByInstance.get(row.id) ?? [],
      };
    });

    /*
     * El rastro se escribe aquí, dentro de la misma transacción con contexto, y no en la ruta.
     *
     * No es una preferencia de capas: `audit.log` tiene su política de fila como cualquier otra
     * tabla, y una transacción abierta sin `app.tenant_id` la incumple. Escribirlo donde el contexto
     * ya está puesto es lo que hace que la descarga **no pueda** entregarse sin dejar constancia —
     * si el `insert` falla, falla la descarga entera.
     *
     * Y lo que se escribe son **qué campos** se filtraron, no por qué valores. Un filtro por predio
     * o por folio nombra un sitio y a veces a una familia; la descripción con valores viaja en la
     * cabecera del archivo, que es donde sirve y donde su lector ya tiene permiso para leerla.
     */
    if (options.format && details.length > 0) {
      await recordAudit(
        tx,
        { tenantId: ctx.tenantId, projectId: ctx.projectId },
        { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
        {
          action: "field.responses.exported",
          objectKind: "survey_response_export",
          objectId: filters.instanceId ?? null,
          details: {
            format: options.format,
            responses: details.length,
            answerRows: details.reduce((count, one) => count + one.answers.length, 0),
            attachmentRows: details.reduce((count, one) => count + one.attachments.length, 0),
            personalValuesIncluded: exportsPersonalValues,
            includesDrafts: filters.includeDrafts !== false,
            singleResponse: Boolean(filters.instanceId),
            filterFields: options.filterFields.join(","),
          },
        },
      );
    }
    return { details, matched };
  });

  // Una descarga individual de algo que no existe —o que es de otro proyecto— es un 404, no un
  // libro vacío: un archivo con cero filas se parece demasiado a una encuesta sin respuestas.
  if (filters.instanceId && built.details.length === 0) throw new NotFound("survey response");

  const regimes = [
    ...new Set(
      built.details
        .map((detail) => detail.header.regime)
        .filter((regime): regime is Regime => regime !== null),
    ),
  ];

  return {
    tenantName: options.tenantName,
    projectName: options.projectName,
    projectSlug: options.projectSlug,
    workspaceBasePath: options.workspaceBasePath,
    environment: options.environment,
    regimes,
    generatedAt: options.generatedAt,
    filtersDescription: options.filtersDescription,
    includesDrafts: filters.includeDrafts !== false,
    exportsPersonalValues,
    matched: built.matched,
    responses: built.details,
  };
}
