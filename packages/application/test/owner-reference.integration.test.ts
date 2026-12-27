import { randomUUID } from "node:crypto";

import {
  CAPABILITY_KEYS,
  PROJECT_ROLE_PERMISSIONS,
  type CapabilitySet,
  type ProjectRole,
  type RequestContext,
} from "@eia/domain";
import {
  createParcelWithGeometry,
  createPublishedSurvey,
  createProjectMembership,
  createProvenanceRecord,
  createSpatialDatasetVersion,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { withFieldContext } from "../src/field/context";
import { readAssignmentsForPull, readOwnerReferenceOffer } from "../src/field/field-pack";
import {
  applyOwnerReferenceImport,
  linkOwnerReferences,
  planOwnerReferenceImport,
  withdrawOwnerReference,
} from "../src/gis/owner-reference";

/**
 * El recorrido de la referencia de propietario **por los casos de uso** (ADR-062).
 *
 * La prueba de RLS afirma las ramas de la política con banderas puestas a mano, que es lo que una
 * política hace. Ésta afirma otra cosa: que **el rol efectivo** llega hasta el dato. El contexto se
 * construye con `PROJECT_ROLE_PERMISSIONS[role]` y la bandera la deriva `withFieldContext` dentro
 * del caso de uso, igual que en producción — una revisión señaló, con razón, que probarlo con un
 * OWNER y una bandera manual no acredita el camino de `FIELD_GIS_COORDINATOR`.
 *
 * Todo es sintético: dos identidades inventadas, tres códigos y un nombre que no es de nadie.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

const ALL_CAPABILITIES = Object.fromEntries(
  CAPABILITY_KEYS.map((key) => [key, true]),
) as CapabilitySet;

interface Person {
  readonly userId: string;
  readonly membershipId: string;
  readonly tenantMembershipId: string;
}
let irene: Person;
let tecnico: Person;
let provenanceId: string;
let parcelId: string;

function ctxFor(person: Person, role: ProjectRole): RequestContext {
  return {
    requestId: randomUUID(),
    userId: person.userId,
    tenantId: w.tenantA.id,
    tenantSlug: w.tenantA.slug,
    tenantMembershipId: person.tenantMembershipId,
    tenantRole: "MEMBER",
    projectId: w.projectX.id,
    projectSlug: w.projectX.slug,
    projectMembershipId: person.membershipId,
    projectRole: role,
    implicitOwnerProjectAccess: false,
    permissions: PROJECT_ROLE_PERMISSIONS[role],
    capabilities: ALL_CAPABILITIES,
    locale: "es-EC",
  } as RequestContext;
}

/** *Coordinación de campo y cartografía*: reparte, y por eso lee la referencia. Sin `pii.read`. */
const coordinacion = () => ctxFor(irene, "FIELD_GIS_COORDINATOR");
const campo = () => ctxFor(tecnico, "FIELD_TECHNICIAN");

async function join(label: string, role: ProjectRole): Promise<Person> {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  const projectMembership = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    tenantMembershipId: tenantMembership.id,
    role,
  });
  return {
    userId: user.id,
    membershipId: projectMembership.id,
    tenantMembershipId: tenantMembership.id,
  };
}

const FUENTE = {
  label: "PREDIOS_CAMPO.zip",
  sha256: "a".repeat(64),
  date: "2026-12-25",
};

/** Tres códigos como texto, y uno que la entrega no llenó. */
const ENTREGA = [
  { parcelCode: "001", rawValue: "Nombre De Referencia" },
  { parcelCode: "002", rawValue: "Otro Nombre De Referencia" },
  { parcelCode: "003", rawValue: "SIN DATO" },
];

async function contarReferencias(): Promise<number> {
  const result = await db.migrator.execute<{ n: number }>(
    sql`select count(*)::int as n from pii.parcel_owner_reference`,
  );
  return (result.rows[0] as { n: number }).n;
}

async function accionesAuditadas(): Promise<string[]> {
  const result = await db.migrator.execute<{ action: string }>(
    sql`select action from audit.log where action like 'gis.owner_reference%' order by occurred_at`,
  );
  return (result.rows as Array<{ action: string }>).map((r) => r.action);
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  irene = await join("coordinacion-cartografia", "FIELD_GIS_COORDINATOR");
  tecnico = await join("tecnico-ref-app", "FIELD_TECHNICIAN");

  const prov = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
  });
  provenanceId = prov.id;
  const dsv = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov.id,
    kind: "parcels",
  });
  // Un solo predio, con el código de la primera fila: las otras dos quedarán sin coincidencia, que
  // es justamente lo que el enlace tiene que informar en vez de inventar.
  const parcel = await createParcelWithGeometry(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: prov.id,
    datasetVersionId: dsv.id,
    parcelCode: "001",
  });
  parcelId = parcel.parcelId;
});

afterAll(async () => {
  await resetDatabase(db.migrator);
});

describe("la referencia de propietario, por los casos de uso", () => {
  it("coordinación de campo y cartografía la carga, sin pii.read", async () => {
    const ctx = coordinacion();
    expect(ctx.permissions.has("field.assignments.manage")).toBe(true);
    // La llave que NO tiene, y que es la razón de que exista una segunda bandera.
    expect(ctx.permissions.has("pii.read")).toBe(false);

    const plan = await planOwnerReferenceImport(db.runtime, ctx, {
      source: FUENTE,
      rows: ENTREGA,
    });
    expect(plan.total).toBe(3);
    expect(plan.usable).toBe(2);
    // `SIN DATO` no es una persona.
    expect(plan.unknown).toBe(1);
    expect(plan.toInsert).toBe(3);
    expect(plan.identicalRetry).toBe(0);
    expect(plan.divergences).toEqual([]);

    const result = await applyOwnerReferenceImport(db.runtime, coordinacion(), {
      source: FUENTE,
      rows: ENTREGA,
      provenanceId,
    });
    expect(result.inserted).toBe(3);
    expect(await contarReferencias()).toBe(3);
    expect(await accionesAuditadas()).toEqual(["gis.owner_reference.imported"]);
  });

  it("un técnico no la carga", async () => {
    const antes = await contarReferencias();
    await expect(
      applyOwnerReferenceImport(db.runtime, campo(), {
        source: { ...FUENTE, label: "otra.zip" },
        rows: ENTREGA,
        provenanceId,
      }),
    ).rejects.toThrow();
    expect(await contarReferencias()).toBe(antes);
  });

  it("repetir la misma entrega es inocuo", async () => {
    const plan = await planOwnerReferenceImport(db.runtime, coordinacion(), {
      source: FUENTE,
      rows: ENTREGA,
    });
    expect(plan.identicalRetry).toBe(3);
    expect(plan.toInsert).toBe(0);
    expect(plan.divergences).toEqual([]);

    const result = await applyOwnerReferenceImport(db.runtime, coordinacion(), {
      source: FUENTE,
      rows: ENTREGA,
      provenanceId,
    });
    expect(result.inserted).toBe(0);
    expect(result.unchanged).toBe(3);
    expect(await contarReferencias()).toBe(3);
  });

  it("la misma etiqueta con otra huella es una divergencia, y no escribe nada", async () => {
    // Un archivo corregido conservando el nombre: antes chocaba contra las mismas filas y se contaba
    // como «sin cambios» aunque el propietario fuera otro.
    const corregida = { ...FUENTE, sha256: "b".repeat(64) };
    const plan = await planOwnerReferenceImport(db.runtime, coordinacion(), {
      source: corregida,
      rows: [...ENTREGA, { parcelCode: "004", rawValue: "Nombre Nuevo" }],
    });
    expect(plan.divergences.length).toBeGreaterThan(0);
    expect(plan.divergences.join(" ")).toMatch(/otra huella/);

    const antes = await contarReferencias();
    await expect(
      applyOwnerReferenceImport(db.runtime, coordinacion(), {
        source: corregida,
        rows: [...ENTREGA, { parcelCode: "004", rawValue: "Nombre Nuevo" }],
        provenanceId,
      }),
    ).rejects.toThrow(/diverges/i);
    // Ni siquiera la fila 004, que era nueva: mezclar dos archivos bajo una etiqueta es lo que esto
    // existe para impedir.
    expect(await contarReferencias()).toBe(antes);
  });

  it("el mismo código con otro valor bajo la misma fuente también diverge", async () => {
    const plan = await planOwnerReferenceImport(db.runtime, coordinacion(), {
      source: FUENTE,
      rows: [{ parcelCode: "001", rawValue: "Un Nombre Distinto" }],
    });
    expect(plan.divergences.join(" ")).toMatch(/001/);

    const antes = await contarReferencias();
    await expect(
      applyOwnerReferenceImport(db.runtime, coordinacion(), {
        source: FUENTE,
        rows: [{ parcelCode: "001", rawValue: "Un Nombre Distinto" }],
        provenanceId,
      }),
    ).rejects.toThrow(/diverges/i);
    expect(await contarReferencias()).toBe(antes);
  });

  it("vincular resuelve el código contra el predio, e informa lo que no coincide", async () => {
    const result = await linkOwnerReferences(db.runtime, coordinacion(), {
      sourceLabel: FUENTE.label,
    });
    expect(result.linked).toBe(1);
    expect(result.withoutParcel).toEqual(["002", "003"]);
    expect(result.ambiguous).toEqual([]);

    const fila = await db.migrator.execute<{ parcel_id: string | null }>(
      sql`select parcel_id from pii.parcel_owner_reference where parcel_code = '001'`,
    );
    expect((fila.rows[0] as { parcel_id: string | null }).parcel_id).toBe(parcelId);

    // Idempotente: una segunda pasada no vuelve a vincular nada.
    const otra = await linkOwnerReferences(db.runtime, coordinacion(), {
      sourceLabel: FUENTE.label,
    });
    expect(otra.linked).toBe(0);
    expect(otra.alreadyLinked).toBe(1);
    expect(await accionesAuditadas()).toContain("gis.owner_reference.linked");
  });

  it("retirarla la deja de hacer vigente y no borra nada", async () => {
    const fila = await db.migrator.execute<{ id: string }>(
      sql`select id from pii.parcel_owner_reference where parcel_code = '002'`,
    );
    const referenceId = (fila.rows[0] as { id: string }).id;

    await expect(
      withdrawOwnerReference(db.runtime, coordinacion(), { referenceId, reason: "corta" }),
    ).rejects.toThrow(/reason/i);

    const result = await withdrawOwnerReference(db.runtime, coordinacion(), {
      referenceId,
      reason: "la entrega posterior corrige este predio",
    });
    expect(result.withdrawn).toBe(true);
    expect(await contarReferencias()).toBe(3);

    const estado = await db.migrator.execute<{ is_current: boolean }>(
      sql`select is_current from pii.parcel_owner_reference where id = ${referenceId}`,
    );
    expect((estado.rows[0] as { is_current: boolean }).is_current).toBe(false);
    expect(await accionesAuditadas()).toContain("gis.owner_reference.withdrawn");

    // Retirar dos veces no vuelve a escribir.
    const otra = await withdrawOwnerReference(db.runtime, coordinacion(), {
      referenceId,
      reason: "la entrega posterior corrige este predio",
    });
    expect(otra.withdrawn).toBe(false);
  });

  it("retirada la vigente, otra fuente puede ocupar ese código", async () => {
    // El caso que el índice único parcial gobierna: una sola referencia vigente por código, y dos
    // fuentes que se contradicen no se resuelven solas — pero una retirada deja el sitio libre.
    const segunda = { label: "PREDIOS_CAMPO_v2.zip", sha256: "c".repeat(64), date: "2026-12-26" };
    const result = await applyOwnerReferenceImport(db.runtime, coordinacion(), {
      source: segunda,
      rows: [{ parcelCode: "002", rawValue: "Nombre Corregido" }],
      provenanceId,
    });
    expect(result.inserted).toBe(1);

    // Y sobre un código cuya referencia **sí** rige, la segunda fuente se omite en vez de pisar.
    const choque = await applyOwnerReferenceImport(db.runtime, coordinacion(), {
      source: segunda,
      rows: [{ parcelCode: "001", rawValue: "Nombre Que No Debe Pisar" }],
      provenanceId,
    });
    expect(choque.inserted).toBe(0);
    expect(choque.skippedContradicted).toEqual(["001"]);
  });

  it("la auditoría no contiene ningún nombre", async () => {
    const detalles = await db.migrator.execute<{ details: unknown }>(
      sql`select details from audit.log where action like 'gis.owner_reference%'`,
    );
    const texto = JSON.stringify(detalles.rows);
    for (const nombre of [
      "Nombre De Referencia",
      "Otro Nombre De Referencia",
      "Nombre Corregido",
      "Nombre Nuevo",
    ]) {
      expect(texto).not.toContain(nombre);
    }
    // Lo que sí lleva: la fuente, que es lo que hay que poder responder después.
    expect(texto).toContain(FUENTE.sha256);
  });
});

/**
 * Lo que ADR-064 añadió: la referencia **viaja**, negociada, y el técnico sólo ve la suya.
 *
 * ADR-062 escribió la política de tres ramas en diciembre y la dejó sin lector. Estas pruebas son
 * sobre el lector: que no lee nada cuando el cliente no lo pidió —que es lo que protege a la APK
 * ya distribuida—, que quien reparte obtiene la grafía entregada, y que un técnico obtiene
 * exactamente los predios que tiene asignados y ninguno más. Lo último es una propiedad de la
 * política y no un recorte de pantalla, así que se afirma contando filas y no leyendo una vista.
 */
describe("la referencia viaja al teléfono, negociada (ADR-064)", () => {
  /**
   * Una campaña y una asignación viva, por SQL de fixture.
   *
   * `campaign_id` es NOT NULL, así que hace falta una campaña de verdad; montarla por los casos de
   * uso no acreditaría nada que esta prueba quiera acreditar, que es la política.
   */
  let campaignId: string | null = null;
  async function campania(): Promise<string> {
    if (campaignId !== null) return campaignId;
    const survey = await createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId,
    });
    const id = randomUUID();
    await db.migrator.execute(sql`
      insert into app.survey_campaign
        (id, tenant_id, project_id, survey_version_id, name, status, activated_at, provenance_id)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${survey.versionId},
              'Campaña de referencia', 'ACTIVE', now(), ${provenanceId})
    `);
    campaignId = id;
    return id;
  }

  async function asignar(parcel: string, person: Person): Promise<string> {
    const id = randomUUID();
    await db.migrator.execute(sql`
      insert into app.field_assignment
        (id, tenant_id, project_id, campaign_id, parcel_id, assignee_membership_id,
         assignee_user_id, status, assigned_at, provenance_id)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${await campania()}, ${parcel},
              ${person.membershipId}, ${person.userId}, 'PENDING', now(), ${provenanceId})
    `);
    return id;
  }

  it("no lee nada cuando el cliente no la pidió", async () => {
    const offer = await withFieldContext(db.runtime, coordinacion(), (tx) =>
      readOwnerReferenceOffer(tx, coordinacion(), w.projectX.id, [], false),
    );
    // `undefined` y no un mapa vacío: lo que deja la clave **fuera** del objeto del predio, que es
    // la única forma que un binario instalado puede parsear.
    expect(offer).toBeUndefined();
  });

  it("quien reparte obtiene la grafía entregada, con su procedencia", async () => {
    const offer = await withFieldContext(db.runtime, coordinacion(), (tx) =>
      readOwnerReferenceOffer(tx, coordinacion(), w.projectX.id, [], true),
    );
    expect(offer).toBeDefined();
    const found = offer?.byParcel.get(parcelId);
    expect(found?.value).toBe("Nombre De Referencia");
    expect(found?.sourceLabel).toBe(FUENTE.label);
  });

  it("un técnico sin asignación no obtiene ninguna fila", async () => {
    const offer = await withFieldContext(db.runtime, campo(), (tx) =>
      readOwnerReferenceOffer(tx, campo(), w.projectX.id, [], true),
    );
    // Vacío porque la política no devuelve la fila, no porque algo la haya filtrado después.
    expect(offer?.byParcel.size).toBe(0);
  });

  it("un técnico con la asignación obtiene ese predio, y sólo ese", async () => {
    const assignmentId = await asignar(parcelId, tecnico);
    try {
      const offer = await withFieldContext(db.runtime, campo(), (tx) =>
        readOwnerReferenceOffer(tx, campo(), w.projectX.id, [], true),
      );
      expect([...(offer?.byParcel.keys() ?? [])]).toEqual([parcelId]);
      expect(offer?.byParcel.get(parcelId)?.value).toBe("Nombre De Referencia");
    } finally {
      await db.migrator.execute(sql`delete from app.field_assignment where id = ${assignmentId}`);
    }
  });

  it("la asignación de otro técnico no le abre el predio", async () => {
    const otro = await join("tecnico-ajeno-ref", "FIELD_TECHNICIAN");
    const assignmentId = await asignar(parcelId, otro);
    try {
      const offer = await withFieldContext(db.runtime, campo(), (tx) =>
        readOwnerReferenceOffer(tx, campo(), w.projectX.id, [], true),
      );
      expect(offer?.byParcel.size).toBe(0);
    } finally {
      await db.migrator.execute(sql`delete from app.field_assignment where id = ${assignmentId}`);
    }
  });

  it("ofrece sólo los códigos de pregunta que la definición publicada tiene de verdad", async () => {
    // Sin versiones que mirar no hay códigos: un cuestionario sin campo de propietario no gana uno.
    const offer = await withFieldContext(db.runtime, coordinacion(), (tx) =>
      readOwnerReferenceOffer(tx, coordinacion(), w.projectX.id, [], true),
    );
    expect(offer?.questionCodes).toEqual([]);
  });
});

/**
 * Un marcador se lee en el teléfono y **no se ofrece** para rellenar un campo.
 *
 * Tres grafías, que son las tres que trae la entrega real: un nombre, la cadena vacía y la palabra
 * `SIN DATO`. Lo que se afirma es el ensamblado — `readAssignmentsForPull` —, que es el único sitio
 * donde el objeto del predio se construye, y por el que pasan tanto el paquete inicial
 * (`field-pack.ts`) como la actualización posterior (`sync.ts`).
 */
describe("el marcador viaja, pero no se ofrece (ADR-062 · ADR-064)", () => {
  const CODIGOS = ["a_owner_names"];
  let predios: Array<{ id: string; code: string; valor: string }> = [];

  beforeAll(async () => {
    // Se reutiliza la versión activa que ya creó el montaje de arriba: hay un índice único que
    // admite una sola activa por conjunto, y crear otra no es lo que esta prueba quiere afirmar.
    const activa = await db.migrator.execute<{ id: string }>(sql`
      select id from app.spatial_dataset_version
       where tenant_id = ${w.tenantA.id} and project_id = ${w.projectX.id} and is_active
       limit 1
    `);
    const dsv = { id: (activa.rows[0] as { id: string }).id };
    const filas = [
      { code: "010", valor: "Nombre Entregado" },
      { code: "011", valor: "" },
      { code: "012", valor: "SIN DATO" },
    ];
    predios = [];
    for (const fila of filas) {
      const parcel = await createParcelWithGeometry(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
        provenanceId,
        datasetVersionId: dsv.id,
        parcelCode: fila.code,
      });
      await db.migrator.execute(sql`
        insert into pii.parcel_owner_reference
          (id, tenant_id, project_id, parcel_id, parcel_code, raw_value, source_label,
           source_sha256, source_date, is_current, provenance_id, created_at, linked_at)
        values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${parcel.parcelId},
                ${fila.code}, ${fila.valor}, ${FUENTE.label}, ${FUENTE.sha256},
                ${FUENTE.date}, true, ${provenanceId}, now(), now())
      `);
      predios.push({ id: parcel.parcelId, code: fila.code, valor: fila.valor });
    }
  });

  async function armar(): Promise<Map<string, { value: string | null; codes: string[] } | null>> {
    const ctx = coordinacion();
    const offer = await withFieldContext(db.runtime, ctx, (tx) =>
      readOwnerReferenceOffer(tx, ctx, w.projectX.id, [], true),
    );
    // Los códigos se fijan aquí a propósito: lo que esta prueba afirma es el ensamblado, no qué
    // preguntas tiene una definición publicada —eso ya lo afirma otra prueba de este archivo.
    const conCodigos = { byParcel: offer!.byParcel, questionCodes: CODIGOS };
    const campaign = await campaniaMarcador();
    const assignments = await withFieldContext(db.runtime, ctx, (tx) =>
      readAssignmentsForPull(
        tx,
        ctx,
        w.projectX.id,
        campaign.campaignId,
        campaign.versionId,
        conCodigos,
      ),
    );
    const porPredio = new Map<string, { value: string | null; codes: string[] } | null>();
    for (const a of assignments) {
      const ref = (
        a.parcel as { ownerReference?: { value: string | null; suggestsQuestionCodes: string[] } }
      ).ownerReference;
      porPredio.set(
        a.parcel.parcelId,
        ref === undefined ? null : { value: ref.value, codes: [...ref.suggestsQuestionCodes] },
      );
    }
    return porPredio;
  }

  let marcadorCampaign: { campaignId: string; versionId: string } | null = null;
  async function campaniaMarcador(): Promise<{ campaignId: string; versionId: string }> {
    if (marcadorCampaign !== null) return marcadorCampaign;
    const survey = await createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId,
    });
    const id = randomUUID();
    await db.migrator.execute(sql`
      insert into app.survey_campaign
        (id, tenant_id, project_id, survey_version_id, name, status, activated_at, provenance_id)
      values (${id}, ${w.tenantA.id}, ${w.projectX.id}, ${survey.versionId},
              'Campaña del marcador', 'ACTIVE', now(), ${provenanceId})
    `);
    for (const predio of predios) {
      await db.migrator.execute(sql`
        insert into app.field_assignment
          (id, tenant_id, project_id, campaign_id, parcel_id, assignee_membership_id,
           assignee_user_id, status, assigned_at, provenance_id)
        values (${randomUUID()}, ${w.tenantA.id}, ${w.projectX.id}, ${id}, ${predio.id},
                ${irene.membershipId}, ${irene.userId}, 'PENDING', now(), ${provenanceId})
      `);
    }
    marcadorCampaign = { campaignId: id, versionId: survey.versionId };
    return marcadorCampaign;
  }

  it("un nombre entregado se ofrece para la pregunta de propietario", async () => {
    const armado = await armar();
    const predio = predios.find((p) => p.code === "010")!;
    expect(armado.get(predio.id)).toEqual({ value: "Nombre Entregado", codes: CODIGOS });
  });

  it("la cadena vacía llega como ausencia y no se ofrece", async () => {
    const armado = await armar();
    const predio = predios.find((p) => p.code === "011")!;
    // `value: null` y no `""`: la ausencia se lee como ausencia (PR #206).
    expect(armado.get(predio.id)).toEqual({ value: null, codes: [] });
  });

  it("«SIN DATO» se conserva, se muestra y no se ofrece", async () => {
    const armado = await armar();
    const predio = predios.find((p) => p.code === "012")!;
    // La palabra de la consultoría viaja íntegra —el técnico tiene que poder leerla— y la lista
    // vacía quita el botón *Usar este nombre*, que es lo único que no debe poder hacerse con ella.
    expect(armado.get(predio.id)).toEqual({ value: "SIN DATO", codes: [] });
  });

  it("lo entregado sigue intacto en la base", async () => {
    const filas = await db.migrator.execute<{ parcel_code: string; raw_value: string }>(sql`
      select parcel_code, raw_value from pii.parcel_owner_reference
       where project_id = ${w.projectX.id} and parcel_code in ('010','011','012')
       order by parcel_code
    `);
    // Nada se ha normalizado, recortado ni sustituido en el almacén: la corrección es de lectura.
    expect(
      (filas.rows as Array<{ parcel_code: string; raw_value: string }>).map((r) => r.raw_value),
    ).toEqual(["Nombre Entregado", "", "SIN DATO"]);
  });
});
