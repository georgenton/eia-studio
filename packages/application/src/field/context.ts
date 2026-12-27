import { withDbContext, type Database, type DbTx } from "@eia/db";
import { can, type RequestContext } from "@eia/domain";

/**
 * Every FieldFlow database access goes through here.
 *
 * The reason it exists is one line: `fieldResponsesAccess`. The RLS policies on assignments,
 * visits, responses and answers do not stop at "can this caller see the project" — they also ask
 * whether the caller may see rows that are not their own, and that answer comes from
 * `field.responses.read`.
 *
 * Deriving it in one place means a new read model cannot forget to pass it and quietly get a
 * technician's private view, or worse, be written to pass `true` unconditionally because that
 * made the query return something. The permission is resolved from the verified context, once.
 *
 * `fieldWorkflowAccess` is the same idea for the other half of §3.1's split. The privileged
 * counters of migration 0059 read the project's campaigns and assignments with BYPASSRLS, so what
 * decides whether a caller may have those counts cannot be the row policies — and must not be
 * `has_project_access` either, because a `FIELD_TECHNICIAN` passes that and holds no `field.read`.
 * It is the resolved permission, carried in, exactly like the line above.
 */
export function withFieldContext<T>(
  db: Database,
  ctx: RequestContext,
  fn: (tx: DbTx) => Promise<T>,
): Promise<T> {
  return withDbContext(
    db,
    {
      ...ctx,
      fieldResponsesAccess: can(ctx, "field.responses.read"),
      fieldWorkflowAccess: can(ctx, "field.read"),
      // The queue of parcels the cartography does not have (ADR-051). Resolved here with the other
      // two so a new read model cannot forget it and quietly show a technician the whole queue.
      temporaryParcelsReview: can(ctx, "field.temporary_parcels.review"),
      /*
       * Ubicar una entrevista suelta, sin leerla (ADR-052 §4).
       *
       * `field.corrections.request` es la misma llave con la que se vincula, así que lo que la
       * política abre es exactamente lo que la vinculación necesita: el folio, su ficha, su estado
       * y sus fotografías. `app.survey_answer` no se abre por aquí, y por eso el recuento de
       * respuestas se entrega como *no incluido* en vez de como cero.
       *
       * `field.temporary_parcels.review` está aquí por la otra mitad del recorrido: resolver un
       * folio temporal arrastra sus entrevistas al predio definitivo, en la misma transacción, y
       * quien decide debe poder ver los vínculos que mueve. Abrir la fila no abre la bandeja: esa
       * la sigue guardando `assertMayReadLooseInbox`, que admite dos llaves y no esta.
       */
      looseLinkAccess:
        can(ctx, "field.corrections.request") || can(ctx, "field.temporary_parcels.review"),
      /*
       * Repartir trabajo, sin leer lo que un hogar contestó (migración 0079).
       *
       * `field_assignment` resolvía «¿es mía esta fila, o leo respuestas?» con la llave de las
       * respuestas, y mientras sólo repartían COORDINATOR y SOCIAL_SPECIALIST las dos preguntas
       * coincidían. `FIELD_GIS_COORDINATOR` las separa: reparte y no lee. Sin esta bandera,
       * asignar terminaba en una negativa de RLS y el tablero mostraba *Sin responsable
       * asignado* en predios que sí lo tenían.
       */
      assignmentsManage: can(ctx, "field.assignments.manage"),
      /*
       * Leer *qué* contestó un hogar y leer *quién* es son dos permisos (TD-137, ADR-056).
       *
       * El valor de una respuesta a una pregunta declarada personal vive en
       * `pii.survey_answer_value`, y su política pide las dos cosas: que la ficha sea visible
       * —que ya significa «mía, o leo las respuestas de este proyecto»— y después, o que la
       * captura sea del propio técnico, o esta llave. Un coordinador lee la ficha entera y no el
       * nombre; el técnico que hizo la entrevista relee su propio borrador, porque lo escribió él.
       *
       * Resuelto aquí con las demás para que un modelo de lectura nuevo no pueda olvidarlo y
       * mostrar un nombre a quien no debe, ni pasarlo en `true` porque así la consulta devolvía
       * algo.
       */
      personalAnswersAccess: can(ctx, "pii.read"),
      /*
       * Leer a quién adscribe un predio la cartografía (ADR-062).
       *
       * Llega desde `field.assignments.manage` y no desde `pii.read`, y la separación es el motivo
       * de la bandera: quien coordina el reparto tiene que saber a quién corresponde un predio
       * antes de asignarlo, mientras que `pii.read` abre lo que una familia respondió, que es otra
       * cosa. Irene no tiene esa llave y no debe tenerla por un nombre de catastro.
       *
       * La rama estrecha del técnico —sólo sus predios asignados— no es una bandera: es un EXISTS
       * sobre sus propias asignaciones dentro de la política, porque una bandera no sabe de qué
       * predio se habla.
       */
      ownerReferenceAccess: can(ctx, "field.assignments.manage"),
      /*
       * Registrar o retirar la decisión de que este estudio puede recoger datos personales
       * identificables (ADR-057, migración 0084).
       *
       * `security.manage` es la llave de organización que ya tienen OWNER y ADMIN, y se reutiliza
       * en vez de acuñar una nueva porque anotar el resultado de la revisión de SECURITY.md §10a
       * es exactamente el acto de organización que esa llave gobierna. Un COORDINATOR autorizando
       * a su propio proyecto a empezar a entrevistar hogares es justo el fallo que la separación
       * evita.
       *
       * **Leer** la autorización no está detrás de esta bandera: quien captura una entrevista real
       * tiene que poder ver la referencia bajo la que está abierta.
       */
      securityManage: can(ctx, "security.manage"),
    },
    fn,
  );
}

/** Whether this caller may read the values of answers to personal questions (ADR-056). */
export function readsPersonalAnswers(ctx: RequestContext): boolean {
  return can(ctx, "pii.read");
}

/** Whether this caller reads the project's responses, or only their own. */
export function readsAllFieldResponses(ctx: RequestContext): boolean {
  return can(ctx, "field.responses.read");
}
