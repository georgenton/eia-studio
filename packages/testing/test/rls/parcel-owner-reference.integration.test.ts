import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asContext,
  attempt,
  createAssignment,
  createCampaign,
  createParcelWithGeometry,
  createProjectMembership,
  createProvenanceRecord,
  createPublishedSurvey,
  createSpatialDatasetVersion,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  type TwoTenantWorld,
} from "../../src/index";

/**
 * La referencia de propietario que trae la cartografía, en la base (ADR-062).
 *
 * **Todo lo de aquí corre como `eia_app`**, por `asContext`, nunca como el migrador: una prueba que
 * demostrara una política conectada como dueño no demostraría nada, porque al dueño sólo lo ata
 * `FORCE ROW LEVEL SECURITY` y la pregunta es qué ve el rol de ejecución.
 *
 * Las dos negativas que la orden pide por su nombre están abajo con esas palabras: **otro proyecto
 * con el mismo código** y **otro técnico sin esa asignación**.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;

interface Montaje {
  readonly tenantId: string;
  readonly projectId: string;
  readonly parcelId: string;
  readonly provenanceId: string;
  readonly campaignId: string;
  readonly tecnico: { userId: string; membershipId: string };
  readonly otroTecnico: { userId: string; membershipId: string };
  readonly refVinculada: string;
  readonly refSinVincular: string;
  /** Un predio del proyecto Y, para probar que la clave foránea lleva el proyecto. */
  readonly parcelIdOtroProyecto: string;
}
let m: Montaje;

const CODIGO = "001";

async function montar(tenantId: string, projectId: string, tenantMembershipId: string) {
  const prov = await createProvenanceRecord(db.migrator, { tenantId, projectId });
  const dsv = await createSpatialDatasetVersion(db.migrator, {
    tenantId,
    projectId,
    provenanceId: prov.id,
    kind: "parcels",
  });
  const parcel = await createParcelWithGeometry(db.migrator, {
    tenantId,
    projectId,
    provenanceId: prov.id,
    datasetVersionId: dsv.id,
    parcelCode: `P-${CODIGO}`,
  });
  const survey = await createPublishedSurvey(db.migrator, {
    tenantId,
    projectId,
    provenanceId: prov.id,
  });
  const campaign = await createCampaign(db.migrator, {
    tenantId,
    projectId,
    provenanceId: prov.id,
    surveyVersionId: survey.versionId,
  });
  return { prov, parcel, campaign, tenantMembershipId };
}

/** Inserta como migrador: lo que se prueba es quién la **lee**, no quién la pudo escribir. */
async function sembrarReferencia(input: {
  tenantId: string;
  projectId: string;
  provenanceId: string;
  parcelCode: string;
  parcelId: string | null;
  ownerReference: string | null;
  rawValue?: string;
  sourceLabel?: string;
}): Promise<string> {
  const id = randomUUID();
  await db.migrator.execute(sql`
    insert into pii.parcel_owner_reference
      (id, tenant_id, project_id, source_label, source_sha256, source_date, parcel_code,
       raw_value, owner_reference, parcel_id, linked_at, is_current, provenance_id)
    values (${id}, ${input.tenantId}, ${input.projectId},
            ${input.sourceLabel ?? "PREDIOS_CAMPO.zip"},
            ${"a".repeat(64)}, '2026-12-25', ${input.parcelCode},
            ${input.rawValue ?? input.ownerReference ?? ""}, ${input.ownerReference},
            ${input.parcelId}, ${input.parcelId === null ? null : sql`now()`}, true,
            ${input.provenanceId})`);
  return id;
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);

  const base = await montar(w.tenantA.id, w.projectX.id, w.memberAProjectXMembershipId);

  const tecnicoUser = await createUser(db.migrator, "tecnico-ref");
  const tecnicoTm = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: tecnicoUser.id,
    role: "MEMBER",
  });
  const tecnicoPm = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    tenantMembershipId: tecnicoTm.id,
    role: "FIELD_TECHNICIAN",
  });
  const otroUser = await createUser(db.migrator, "otro-tecnico-ref");
  const otroTm = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: otroUser.id,
    role: "MEMBER",
  });
  const otroPm = await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    tenantMembershipId: otroTm.id,
    role: "FIELD_TECHNICIAN",
  });

  await createAssignment(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: base.prov.id,
    campaignId: base.campaign.id,
    parcelId: base.parcel.parcelId,
    assigneeMembershipId: tecnicoPm.id,
    assigneeUserId: tecnicoUser.id,
    status: "PENDING",
  });

  const refVinculada = await sembrarReferencia({
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: base.prov.id,
    parcelCode: CODIGO,
    parcelId: base.parcel.parcelId,
    ownerReference: "Nombre De Referencia",
  });
  const refSinVincular = await sembrarReferencia({
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: base.prov.id,
    parcelCode: "002",
    parcelId: null,
    ownerReference: "Otro Nombre De Referencia",
  });

  // El mismo código, en otro proyecto de la misma organización y en otra organización.
  const otroProyecto = await montar(w.tenantA.id, w.projectY.id, w.memberAProjectXMembershipId);
  await sembrarReferencia({
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: otroProyecto.prov.id,
    parcelCode: CODIGO,
    parcelId: otroProyecto.parcel.parcelId,
    ownerReference: "Referencia Del Otro Proyecto",
  });
  const otraOrg = await montar(w.tenantB.id, w.projectZ.id, w.ownerB.membershipId);
  await sembrarReferencia({
    tenantId: w.tenantB.id,
    projectId: w.projectZ.id,
    provenanceId: otraOrg.prov.id,
    parcelCode: CODIGO,
    parcelId: otraOrg.parcel.parcelId,
    ownerReference: "Referencia De Otra Organizacion",
  });

  m = {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    parcelId: base.parcel.parcelId,
    provenanceId: base.prov.id,
    campaignId: base.campaign.id,
    tecnico: { userId: tecnicoUser.id, membershipId: tecnicoPm.id },
    otroTecnico: { userId: otroUser.id, membershipId: otroPm.id },
    refVinculada,
    refSinVincular,
    parcelIdOtroProyecto: otroProyecto.parcel.parcelId,
  };
});

afterAll(async () => {
  await resetDatabase(db.migrator);
});

async function codigosVisibles(ctx: {
  userId: string;
  ownerReferenceAccess?: boolean;
  personalAnswersAccess?: boolean;
  projectId?: string | null;
}): Promise<string[]> {
  return asContext(
    db.runtime,
    {
      userId: ctx.userId,
      tenantId: m.tenantId,
      projectId: ctx.projectId === undefined ? m.projectId : ctx.projectId,
      ownerReferenceAccess: ctx.ownerReferenceAccess === true,
      personalAnswersAccess: ctx.personalAnswersAccess === true,
    },
    async (tx) => {
      const rows = (await tx.execute(
        sql`select parcel_code from pii.parcel_owner_reference order by parcel_code`,
      )) as unknown as Array<{ parcel_code: string }>;
      const list = Array.isArray(rows)
        ? rows
        : ((rows as { rows?: Array<{ parcel_code: string }> }).rows ?? []);
      return list.map((r) => r.parcel_code);
    },
  );
}

describe("pii.parcel_owner_reference", () => {
  it("quien reparte la lee, sin pii.read", async () => {
    // Irene: `field.assignments.manage` y ningún permiso sobre datos personales.
    expect(await codigosVisibles({ userId: w.ownerA.id, ownerReferenceAccess: true })).toEqual([
      "001",
      "002",
    ]);
  });

  it("quien ya leía datos personales la lee", async () => {
    expect(await codigosVisibles({ userId: w.ownerA.id, personalAnswersAccess: true })).toEqual([
      "001",
      "002",
    ]);
  });

  it("sin ninguna de las dos llaves y sin asignación, no ve nada", async () => {
    expect(await codigosVisibles({ userId: w.ownerA.id })).toEqual([]);
  });

  it("el técnico ve sólo la de su predio asignado", async () => {
    // Y no la `002`, que no está vinculada a ningún predio y por tanto no es de nadie todavía.
    expect(await codigosVisibles({ userId: m.tecnico.userId })).toEqual(["001"]);
  });

  it("otro técnico sin esa asignación no la ve", async () => {
    expect(await codigosVisibles({ userId: m.otroTecnico.userId })).toEqual([]);
  });

  it("otro proyecto con el mismo código no la ve", async () => {
    const vistos = await asContext(
      db.runtime,
      {
        userId: w.ownerA.id,
        tenantId: w.tenantA.id,
        projectId: w.projectY.id,
        ownerReferenceAccess: true,
      },
      async (tx) => {
        const rows = (await tx.execute(
          sql`select owner_reference from pii.parcel_owner_reference where parcel_code = ${CODIGO}`,
        )) as unknown as Array<{ owner_reference: string }>;
        const list = Array.isArray(rows)
          ? rows
          : ((rows as { rows?: Array<{ owner_reference: string }> }).rows ?? []);
        return list.map((r) => r.owner_reference);
      },
    );
    // Una fila, la suya: el mismo código en dos proyectos son dos referencias distintas.
    expect(vistos).toEqual(["Referencia Del Otro Proyecto"]);
  });

  it("otra organización con el mismo código no la ve", async () => {
    const vistos = await asContext(
      db.runtime,
      {
        userId: w.ownerB.id,
        tenantId: w.tenantB.id,
        projectId: w.projectZ.id,
        ownerReferenceAccess: true,
      },
      async (tx) => {
        const rows = (await tx.execute(
          sql`select owner_reference from pii.parcel_owner_reference where parcel_code = ${CODIGO}`,
        )) as unknown as Array<{ owner_reference: string }>;
        const list = Array.isArray(rows)
          ? rows
          : ((rows as { rows?: Array<{ owner_reference: string }> }).rows ?? []);
        return list.map((r) => r.owner_reference);
      },
    );
    expect(vistos).toEqual(["Referencia De Otra Organizacion"]);
  });

  it("escribir exige la llave de quien reparte", async () => {
    const refusal = await attempt(
      asContext(
        db.runtime,
        { userId: m.tecnico.userId, tenantId: m.tenantId, projectId: m.projectId },
        async (tx) =>
          tx.execute(sql`
            insert into pii.parcel_owner_reference
              (id, tenant_id, project_id, source_label, source_sha256, source_date, parcel_code,
               raw_value, owner_reference, is_current, provenance_id)
            values (${randomUUID()}, ${m.tenantId}, ${m.projectId}, 'inventada',
                    ${"b".repeat(64)}, '2026-12-26', '003', 'x', 'x', true, ${m.provenanceId})`),
      ),
    );
    expect(refusal).toMatch(/row-level security/i);
  });

  it("el rol de ejecución no tiene concedido reescribir lo que dijo la entrega", async () => {
    // Primera capa: el GRANT es por columna, así que la sentencia ni siquiera llega al disparador.
    const refusal = await attempt(
      asContext(
        db.runtime,
        {
          userId: w.ownerA.id,
          tenantId: m.tenantId,
          projectId: m.projectId,
          ownerReferenceAccess: true,
        },
        async (tx) =>
          tx.execute(
            sql`update pii.parcel_owner_reference set raw_value = 'otra cosa' where id = ${m.refVinculada}`,
          ),
      ),
    );
    expect(refusal).toMatch(/permission denied|row-level security/i);
  });

  it("y el disparador lo rechaza también para quien sí tiene el permiso", async () => {
    // Segunda capa, probada como dueño: a él no lo ata el GRANT, y la cita sigue siendo una cita.
    for (const [columna, sentencia] of [
      ["raw_value", sql`set raw_value = 'otra cosa'`],
      ["owner_reference", sql`set owner_reference = 'Otro Nombre'`],
      ["source_sha256", sql`set source_sha256 = ${"c".repeat(64)}`],
      ["parcel_code", sql`set parcel_code = '999'`],
      // Los dos que una revisión encontró sin proteger: una fila cuyo id o fecha se pudiera mover
      // es una cita que cambia de autor o de fecha.
      ["id", sql`set id = gen_random_uuid()`],
      ["created_at", sql`set created_at = now() - interval '5 days'`],
    ] as const) {
      const refusal = await attempt(
        db.migrator.execute(
          sql`update pii.parcel_owner_reference ${sentencia} where id = ${m.refVinculada}`,
        ),
      );
      expect(refusal, `${columna} debería rechazarse`).toMatch(/quotation/i);
    }
  });

  it("una referencia de un proyecto no puede apuntar a un predio de otro", async () => {
    // El CHECK anterior sólo comprobaba que parcel_id y linked_at fueran nulos a la vez, y la clave
    // foránea sólo llevaba organización y predio: una referencia de A podía apuntar a un predio de B
    // de la misma organización sin infringir nada. Ahora la clave lleva las tres columnas.
    const inserta = await attempt(
      asContext(
        db.runtime,
        {
          userId: w.ownerA.id,
          tenantId: m.tenantId,
          projectId: m.projectId,
          ownerReferenceAccess: true,
        },
        async (tx) =>
          tx.execute(sql`
            insert into pii.parcel_owner_reference
              (id, tenant_id, project_id, source_label, source_sha256, source_date, parcel_code,
               raw_value, owner_reference, parcel_id, linked_at, is_current, provenance_id)
            values (${randomUUID()}, ${m.tenantId}, ${m.projectId}, 'cruzada',
                    ${"d".repeat(64)}, '2026-12-26', '777', 'x', 'x',
                    ${m.parcelIdOtroProyecto}, now(), true, ${m.provenanceId})`),
      ),
    );
    expect(inserta).toMatch(/foreign key|violates/i);

    const actualiza = await attempt(
      asContext(
        db.runtime,
        {
          userId: w.ownerA.id,
          tenantId: m.tenantId,
          projectId: m.projectId,
          ownerReferenceAccess: true,
        },
        async (tx) =>
          tx.execute(
            sql`update pii.parcel_owner_reference
                   set parcel_id = ${m.parcelIdOtroProyecto}, linked_at = now()
                 where id = ${m.refSinVincular}`,
          ),
      ),
    );
    expect(actualiza).toMatch(/foreign key|violates/i);
  });

  it("vincular dentro del mismo proyecto sí funciona", async () => {
    await asContext(
      db.runtime,
      {
        userId: w.ownerA.id,
        tenantId: m.tenantId,
        projectId: m.projectId,
        ownerReferenceAccess: true,
      },
      async (tx) => {
        await tx.execute(
          sql`update pii.parcel_owner_reference
                 set parcel_id = ${m.parcelId}, linked_at = now()
               where id = ${m.refSinVincular}`,
        );
      },
    );
    const ok = await asContext(
      db.runtime,
      {
        userId: w.ownerA.id,
        tenantId: m.tenantId,
        projectId: m.projectId,
        ownerReferenceAccess: true,
      },
      async (tx) => {
        const rows = (await tx.execute(
          sql`select parcel_id from pii.parcel_owner_reference where id = ${m.refSinVincular}`,
        )) as unknown as Array<{ parcel_id: string | null }>;
        const list = Array.isArray(rows)
          ? rows
          : ((rows as { rows?: Array<{ parcel_id: string | null }> }).rows ?? []);
        return list[0]?.parcel_id ?? null;
      },
    );
    expect(ok).toBe(m.parcelId);
  });

  it("retirar una referencia es is_current = false, y eso sí se permite", async () => {
    await asContext(
      db.runtime,
      {
        userId: w.ownerA.id,
        tenantId: m.tenantId,
        projectId: m.projectId,
        ownerReferenceAccess: true,
      },
      async (tx) => {
        await tx.execute(
          sql`update pii.parcel_owner_reference set is_current = false where id = ${m.refSinVincular}`,
        );
      },
    );
    // Y la fila sigue ahí: nada se borra.
    expect(await codigosVisibles({ userId: w.ownerA.id, ownerReferenceAccess: true })).toEqual([
      "001",
      "002",
    ]);
  });
});
