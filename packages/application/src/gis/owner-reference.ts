import { randomUUID } from "node:crypto";

import { requireCapability, requirePermission, type RequestContext } from "@eia/domain";
import { sql } from "drizzle-orm";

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
  /** Ya presentes para esta misma fuente y código: una recarga no las duplica. */
  readonly alreadyPresent: number;
  readonly toInsert: number;
  /** Códigos para los que **otra** fuente ya tiene la referencia vigente. */
  readonly contradictedByAnotherSource: ReadonlyArray<string>;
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

  return withFieldContext(db, ctx, async (tx) => {
    const present = await rowsOf<{ parcel_code: string }>(
      tx,
      sql`select parcel_code from pii.parcel_owner_reference
           where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
             and source_label = ${input.source.label}`,
    );
    const presentCodes = new Set(present.map((r) => r.parcel_code));

    const otherCurrent = await rowsOf<{ parcel_code: string }>(
      tx,
      sql`select parcel_code from pii.parcel_owner_reference
           where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
             and source_label <> ${input.source.label} and is_current`,
    );
    const otherCodes = new Set(otherCurrent.map((r) => r.parcel_code));

    const alreadyPresent = input.rows.filter((r) => presentCodes.has(r.parcelCode)).length;
    const contradicted = input.rows
      .filter((r) => !presentCodes.has(r.parcelCode) && otherCodes.has(r.parcelCode))
      .map((r) => r.parcelCode);

    return {
      source: input.source,
      total: input.rows.length,
      usable,
      unknown,
      distinctNames: names.size,
      alreadyPresent,
      toInsert: input.rows.length - alreadyPresent - contradicted.length,
      contradictedByAnotherSource: contradicted,
      problems,
    };
  });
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
    const otherCurrent = await rowsOf<{ parcel_code: string }>(
      tx,
      sql`select parcel_code from pii.parcel_owner_reference
           where tenant_id = ${ctx.tenantId} and project_id = ${projectId}
             and source_label <> ${input.source.label} and is_current`,
    );
    const otherCodes = new Set(otherCurrent.map((r) => r.parcel_code));

    let inserted = 0;
    let unchanged = 0;
    const skipped: string[] = [];

    for (const row of input.rows) {
      if (otherCodes.has(row.parcelCode)) {
        // Otra fuente ya dice quién es para este código. Elegir en silencio entre dos entregas que
        // se contradicen es exactamente lo que esta carga no hace.
        skipped.push(row.parcelCode);
        continue;
      }
      const name = normaliseOwnerReference(row.rawValue);
      const done = await rowsOf<{ id: string }>(
        tx,
        sql`insert into pii.parcel_owner_reference
              (id, tenant_id, project_id, source_label, source_sha256, source_date, parcel_code,
               raw_value, owner_reference, parcel_id, linked_at, is_current, provenance_id)
            values (${randomUUID()}, ${ctx.tenantId}, ${projectId}, ${input.source.label},
                    ${input.source.sha256}, ${input.source.date}, ${row.parcelCode},
                    ${row.rawValue}, ${name}, null, null, true, ${input.provenanceId})
            on conflict on constraint parcel_owner_reference_source_code_key do nothing
            returning id`,
      );
      if (done.length > 0) inserted += 1;
      else unchanged += 1;
    }

    return { inserted, unchanged, skippedContradicted: skipped };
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

    return { linked, alreadyLinked, withoutParcel, ambiguous };
  });
}
