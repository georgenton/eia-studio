import { randomUUID } from "node:crypto";

import { requireCapability, requirePermission, type RequestContext } from "@eia/domain";
import { sql } from "drizzle-orm";

import { recordAudit } from "../audit/record";
import { withFieldContext } from "../field/context";
import type { Database, DbTx } from "@eia/db";

/**
 * La referencia de propietario que trae la cartografía (ADR-062).
 *
 * Dos actos, deliberadamente separados, porque ocurren en momentos distintos:
 *
 *   * **importar** — se adelanta antes de que exista el predio, porque la cartografía está
 *     bloqueada por el eje y la referencia no. Escribe filas con `parcel_id` nulo;
 *   * **vincular** — cuando los predios existen, resuelve organización + proyecto + código contra
 *     el predio real.
 *
 * Las dos son idempotentes y ninguna inventa nada: una correspondencia ambigua **se informa y no
 * se resuelve**.
 *
 * Quien escribe es quien reparte (`field.assignments.manage`), que es también la llave con la que
 * se lee. Un *Gestor de información* carga los archivos de un proyecto y **no** tiene esta llave,
 * lo cual es una consecuencia y no un descuido: ese rol no lee datos personales (ADR-030), y un
 * nombre de propietario lo es.
 */

/** Lo que la entrega dice de un predio: su código, como texto, y el valor literal del campo. */
export interface OwnerReferenceRow {
  readonly parcelCode: string;
  readonly rawValue: string;
}

export interface OwnerReferenceSource {
  readonly label: string;
  readonly sha256: string;
  /** `YYYY-MM-DD`, la fecha de la entrega, no la de la carga. */
  readonly date: string;
}

export interface OwnerReferenceImportPlan {
  readonly source: OwnerReferenceSource;
  readonly total: number;
  /** Con un nombre aprovechable. */
  readonly usable: number;
  /** Vacío, o el literal `SIN DATO`: la entrega no dice quién, y eso no es una persona. */
  readonly unknown: number;
  readonly distinctNames: number;
  /**
   * Reintentos **idénticos**: misma fuente, mismo código, misma huella, misma fecha y mismo valor
   * literal. Una recarga de éstas es inocua y no escribe nada.
   */
  readonly identicalRetry: number;
  readonly toInsert: number;
  /** Códigos para los que **otra** fuente ya tiene la referencia vigente. */
  readonly contradictedByAnotherSource: ReadonlyArray<string>;
  /**
   * Lo mismo con otro contenido, que es el caso que una recarga no puede resolver sola.
   *
   * La identidad *(fuente, código)* no acredita que una entrega sea la misma entrega: un archivo
   * corregido conservando el nombre choca contra las mismas filas, y `ON CONFLICT DO NOTHING` lo
   * contaba como «sin cambios» aunque el propietario fuera otro. Aquí se contrasta la huella, la
   * fecha y el valor literal contra lo guardado, y lo que no coincide se **informa**: ni se
   * sobrescribe, ni se mezcla con la entrega anterior bajo su misma etiqueta.
   */
  readonly divergences: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
}

/**
 * Un valor que la entrega no llenó.
 *
 * `SIN DATO` es el literal que la entrega de San Pablo trae en un polígono, y se conserva en
 * `raw_value` porque es un hallazgo que reportar y no un defecto que reparar. Lo que no es, es una
 * persona: no cuenta entre las referencias aprovechables.
 */
const UNKNOWN_VALUES = new Set(["", "SIN DATO", "SINDATO", "S/D", "N/D", "-"]);

export function normaliseOwnerReference(rawValue: string): string | null {
  const trimmed = rawValue.trim().replace(/\s+/g, " ");
  if (UNKNOWN_VALUES.has(trimmed.toUpperCase())) return null;
  return trimmed;
}

function validate(rows: ReadonlyArray<OwnerReferenceRow>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const code = row.parcelCode;
    if (code.trim() !== code || code === "") {
      problems.push(`código con espacios o vacío: ${JSON.stringify(code)}`);
      continue;
    }
    if (!/^[0-9A-Za-z._-]+$/.test(code)) {
      problems.push(`código con caracteres inesperados: ${JSON.stringify(code)}`);
      continue;
    }
    if (seen.has(code)) problems.push(`código repetido en la entrega: ${code}`);
    seen.add(code);
  }
  return problems;
}

async function rowsOf<T>(tx: DbTx, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await tx.execute(query)) as unknown as T[] | { rows?: T[] };
  return Array.isArray(result) ? result : (result.rows ?? []);
}

/** Qué haría la carga, sin escribir nada. */
export async function planOwnerReferenceImport(
  db: Database,
  ctx: RequestContext,
  input: { source: OwnerReferenceSource; rows: ReadonlyArray<OwnerReferenceRow> },
): Promise<OwnerReferenceImportPlan> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = ctx.projectId;
  if (projectId === null) throw new Error("owner reference: a project is required");

  const problems = validate(input.rows);
  const names = new Set<string>();
  let usable = 0;
  let unknown = 0;
  for (const row of input.rows) {
    const name = normaliseOwnerReference(row.rawValue);
    if (name === null) unknown += 1;
    else {
      usable += 1;
      names.add(name.toUpperCase());
    }
  }

  return withFieldContext(
    db,
    ctx,
    async (tx) =>
      (await classify(tx, ctx.tenantId, projectId, input, { usable, unknown, names, problems }))
        .plan,
  );
}

interface Classified {
  readonly plan: OwnerReferenceImportPlan;
  /** Las filas que se escribirían, en orden. */
  readonly toWrite: ReadonlyArray<OwnerReferenceRow>;
  readonly contradicted: ReadonlyArray<string>;
}

/**
 * La decisión, en un solo sitio.
 *
 * `plan` y `apply` tienen que clasificar **igual** o la una deja de describir a la otra; eso es lo
 * que obliga a que esto sea una función y no dos consultas parecidas.
 */
async function classify(
  tx: DbTx,
  tenantId: string,
  projectId: string,
  input: { source: OwnerReferenceSource; rows: ReadonlyArray<OwnerReferenceRow> },
  counts: { usable: number; unknown: number; names: Set<string>; problems: string[] },
): Promise<Classified> {
  const present = await rowsOf<{
    parcel_code: string;
    source_sha256: string;
    source_date: string;
    raw_value: string;
  }>(
    tx,
    sql`select parcel_code, source_sha256, source_date::text as source_date, raw_value
          from pii.parcel_owner_reference
         where tenant_id = ${tenantId} and project_id = ${projectId}
           and source_label = ${input.source.label}`,
  );
  const presentByCode = new Map(present.map((r) => [r.parcel_code, r]));

  const otherCurrent = await rowsOf<{ parcel_code: string }>(
    tx,
    sql`select parcel_code from pii.parcel_owner_reference
         where tenant_id = ${tenantId} and project_id = ${projectId}
           and source_label <> ${input.source.label} and is_current`,
  );
  const otherCodes = new Set(otherCurrent.map((r) => r.parcel_code));

  const divergences: string[] = [];

  /*
   * Primero la entrega entera, y después fila por fila.
   *
   * Una fuente ya guardada con **otra huella** es otra entrega que llegó con el mismo nombre, y
   * entonces ninguna de sus filas es comparable: escribir las nuevas mezclaría dos archivos bajo
   * una etiqueta. Se informa como divergencia de la entrega, no de la fila.
   */
  const storedHashes = new Set(present.map((r) => r.source_sha256));
  for (const hash of storedHashes) {
    if (hash !== input.source.sha256) {
      divergences.push(
        `la fuente «${input.source.label}» ya está guardada con otra huella (${hash.slice(0, 12)}… ` +
          `frente a ${input.source.sha256.slice(0, 12)}…): es otra entrega con el mismo nombre`,
      );
    }
  }
  const storedDates = new Set(present.map((r) => r.source_date));
  for (const date of storedDates) {
    if (date !== input.source.date) {
      divergences.push(
        `la fuente «${input.source.label}» ya está guardada con fecha ${date}, y la entrega ` +
          `declara ${input.source.date}`,
      );
    }
  }

  let identicalRetry = 0;
  const toWrite: OwnerReferenceRow[] = [];
  const contradicted: string[] = [];

  for (const row of input.rows) {
    const stored = presentByCode.get(row.parcelCode);
    if (stored !== undefined) {
      if (stored.raw_value !== row.rawValue) {
        divergences.push(
          `el código ${row.parcelCode} está guardado con otro valor bajo la misma fuente`,
        );
      } else {
        identicalRetry += 1;
      }
      continue;
    }
    if (otherCodes.has(row.parcelCode)) {
      // Otra fuente ya dice quién es para este código. Elegir en silencio entre dos entregas que se
      // contradicen es exactamente lo que esta carga no hace.
      contradicted.push(row.parcelCode);
      continue;
    }
    toWrite.push(row);
  }

  return {
    plan: {
      source: input.source,
      total: input.rows.length,
      usable: counts.usable,
      unknown: counts.unknown,
      distinctNames: counts.names.size,
      identicalRetry,
      toInsert: toWrite.length,
      contradictedByAnotherSource: contradicted,
      divergences,
      problems: counts.problems,
    },
    toWrite,
    contradicted,
  };
}

export interface OwnerReferenceImportResult {
  readonly inserted: number;
  readonly unchanged: number;
  readonly skippedContradicted: ReadonlyArray<string>;
}

/** Escribe las referencias, sin vincularlas a ningún predio. */
export async function applyOwnerReferenceImport(
  db: Database,
  ctx: RequestContext,
  input: {
    source: OwnerReferenceSource;
    rows: ReadonlyArray<OwnerReferenceRow>;
    provenanceId: string;
  },
): Promise<OwnerReferenceImportResult> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = ctx.projectId;
  if (projectId === null) throw new Error("owner reference: a project is required");

  const problems = validate(input.rows);
  if (problems.length > 0) {
    throw new Error(`owner reference: the delivery does not validate\n- ${problems.join("\n- ")}`);
  }

  return withFieldContext(db, ctx, async (tx) => {
    const names = new Set<string>();
    let usable = 0;
    let unknown = 0;
    for (const row of input.rows) {
      const name = normaliseOwnerReference(row.rawValue);
      if (name === null) unknown += 1;
      else {
        usable += 1;
        names.add(name.toUpperCase());
      }
    }
    const classified = await classify(tx, ctx.tenantId, projectId, input, {
      usable,
      unknown,
      names,
      problems: [],
    });

    /*
     * Una divergencia detiene la entrega **entera**, dentro de la transacción y antes de escribir
     * nada.
     *
     * Escribir las filas nuevas e informar de las divergentes dejaría la fuente con parte de un
     * archivo y parte de otro, que es la mezcla silenciosa que esto existe para impedir. Quien
     * corrigió la entrega tiene que decir bajo qué identidad entra.
     */
    if (classified.plan.divergences.length > 0) {
      throw new Error(
        "owner reference: this delivery diverges from what is already stored under that source; " +
          "nothing was written\n- " +
          classified.plan.divergences.join("\n- "),
      );
    }

    let inserted = 0;
    for (const row of classified.toWrite) {
      await tx.execute(
        sql`insert into pii.parcel_owner_reference
              (id, tenant_id, project_id, source_label, source_sha256, source_date, parcel_code,
               raw_value, owner_reference, parcel_id, linked_at, is_current, provenance_id)
            values (${randomUUID()}, ${ctx.tenantId}, ${projectId}, ${input.source.label},
                    ${input.source.sha256}, ${input.source.date}, ${row.parcelCode},
                    ${row.rawValue}, ${normaliseOwnerReference(row.rawValue)},
                    null, null, true, ${input.provenanceId})`,
      );
      inserted += 1;
    }

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "gis.owner_reference.imported",
        objectKind: "parcel_owner_reference",
        objectId: null,
        // La fuente y los recuentos. Nunca un nombre: vive en `pii` para no leerse sin permiso, y
        // copiarlo aquí lo pondría donde `audit.read` basta.
        details: {
          sourceLabel: input.source.label,
          sourceSha256: input.source.sha256,
          sourceDate: input.source.date,
          inserted,
          identicalRetry: classified.plan.identicalRetry,
          skippedContradicted: classified.contradicted.length,
          usable: classified.plan.usable,
          unknown: classified.plan.unknown,
        },
      },
    );

    return {
      inserted,
      unchanged: classified.plan.identicalRetry,
      skippedContradicted: classified.contradicted,
    };
  });
}

/**
 * Retirar una referencia: deja de regir, y la fila se queda.
 *
 * No hay borrado. Lo que la entrega dijo en su día sigue siendo lo que dijo, y por eso esto es un
 * `is_current = false` y no un `DELETE` — que además el rol de ejecución no tiene concedido.
 */
export async function withdrawOwnerReference(
  db: Database,
  ctx: RequestContext,
  input: { referenceId: string; reason: string },
): Promise<{ withdrawn: boolean }> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = ctx.projectId;
  if (projectId === null) throw new Error("owner reference: a project is required");
  if (input.reason.trim().length < 12) {
    throw new Error("owner reference: withdrawing one needs a reason somebody can read");
  }

  return withFieldContext(db, ctx, async (tx) => {
    const affected = await rowsOf<{ id: string; source_label: string; parcel_code: string }>(
      tx,
      sql`update pii.parcel_owner_reference
             set is_current = false
           where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
             and id = ${input.referenceId} and is_current
       returning id, source_label, parcel_code`,
    );
    if (affected.length === 0) return { withdrawn: false };

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "gis.owner_reference.withdrawn",
        objectKind: "parcel_owner_reference",
        objectId: input.referenceId,
        reason: input.reason,
        details: {
          sourceLabel: affected[0]!.source_label,
          parcelCode: affected[0]!.parcel_code,
        },
      },
    );
    return { withdrawn: true };
  });
}

export interface OwnerReferenceLinkResult {
  readonly linked: number;
  readonly alreadyLinked: number;
  /** Códigos de referencia para los que no hay predio con ese código. */
  readonly withoutParcel: ReadonlyArray<string>;
  /** Códigos para los que hay más de un predio: se informa y no se vincula. */
  readonly ambiguous: ReadonlyArray<string>;
}

/**
 * Resuelve organización + proyecto + código contra el predio real, una vez importada la cartografía.
 *
 * Idempotente: una fila ya vinculada no se toca. El código de la entrega se compara con
 * `parcel_code` **como texto**, de modo que `001` nunca se convierte en `1`.
 */
export async function linkOwnerReferences(
  db: Database,
  ctx: RequestContext,
  input: { sourceLabel: string; codeToParcelCode?: (code: string) => string },
): Promise<OwnerReferenceLinkResult> {
  requireCapability(ctx, "gis.parcels");
  requirePermission(ctx, "field.assignments.manage");
  const projectId = ctx.projectId;
  if (projectId === null) throw new Error("owner reference: a project is required");
  const toParcelCode = input.codeToParcelCode ?? ((code: string) => code);

  return withFieldContext(db, ctx, async (tx) => {
    const pending = await rowsOf<{ id: string; parcel_code: string; parcel_id: string | null }>(
      tx,
      sql`select id, parcel_code, parcel_id from pii.parcel_owner_reference
           where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
             and source_label = ${input.sourceLabel} and is_current
           order by parcel_code`,
    );

    let linked = 0;
    let alreadyLinked = 0;
    const withoutParcel: string[] = [];
    const ambiguous: string[] = [];

    for (const ref of pending) {
      if (ref.parcel_id !== null) {
        alreadyLinked += 1;
        continue;
      }
      const matches = await rowsOf<{ id: string }>(
        tx,
        sql`select id from app.parcel
             where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
               and parcel_code = ${toParcelCode(ref.parcel_code)}`,
      );
      if (matches.length === 0) {
        withoutParcel.push(ref.parcel_code);
        continue;
      }
      if (matches.length > 1) {
        ambiguous.push(ref.parcel_code);
        continue;
      }
      await tx.execute(
        sql`update pii.parcel_owner_reference
               set parcel_id = ${matches[0]!.id}, linked_at = now()
             where id = ${ref.id}`,
      );
      linked += 1;
    }

    await recordAudit(
      tx,
      { tenantId: ctx.tenantId, projectId },
      { userId: ctx.userId, kind: "user", requestId: ctx.requestId },
      {
        action: "gis.owner_reference.linked",
        objectKind: "parcel_owner_reference",
        objectId: null,
        details: {
          sourceLabel: input.sourceLabel,
          linked,
          alreadyLinked,
          withoutParcel: withoutParcel.length,
          ambiguous: ambiguous.length,
        },
      },
    );

    return { linked, alreadyLinked, withoutParcel, ambiguous };
  });
}
