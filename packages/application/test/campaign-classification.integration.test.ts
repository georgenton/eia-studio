import { CAPABILITY_CATALOG, type SessionUser } from "@eia/domain";
import {
  createCampaign,
  createProjectMembership,
  createProvenanceRecord,
  createPublishedSurvey,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { beforeEach, describe, expect, it } from "vitest";

import {
  buildRequestContext,
  loadFieldOverview,
  loadFieldProgressByInstrument,
} from "../src/index";

/**
 * Una campaña pertenece al historial cuando está **cerrada**, y nunca porque otra sea más nueva.
 *
 * El defecto se vio en una pantalla, no en un error. San Pablo tenía sus tres cuestionarios en
 * borrador, ninguno activo, y *Trabajo de campo* mostraba uno como **Operativo actual** y
 * «Ver los 2 operativos anteriores» — con el texto de una campaña cerrada debajo. Ninguno de los
 * tres había salido nunca a campo. El read model marcaba `campaigns[0]` cuando no había ninguna
 * ACTIVE, y la superficie lee `isCurrent = false` como historial.
 *
 * Decir que ha terminado algo que nadie ha empezado es peor que no decir nada: manda a buscar
 * entrevistas que no existen.
 */
describe("clasificación de campañas", () => {
  const db = getTestDatabase();
  let w: TwoTenantWorld;
  let prov = "";
  let coordinator: SessionUser;

  const ctx = async () =>
    buildRequestContext(db.runtime, {
      sessionUser: coordinator,
      tenantSlug: w.tenantA.slug,
      projectSlug: w.projectX.slug,
    });

  /*
   * Un solo reinicio, en `beforeEach`, como el resto de la suite de integración.
   *
   * Sembrar también en `beforeAll` hacía que el primer `tenant-a-N` se acuñara dos veces, y como
   * los ficheros de integración comparten la base en CI eso choca con el sembrado de otro fichero
   * en vez de fallar aquí. En local pasaba por el orden en que tocó ejecutarlos.
   */
  beforeEach(async () => {
    await resetDatabase(db.migrator);
    w = await seedTwoTenantWorld(db.migrator);
    for (const key of Object.keys(CAPABILITY_CATALOG) as Array<keyof typeof CAPABILITY_CATALOG>) {
      await setTenantCapability(db.migrator, {
        tenantId: w.tenantA.id,
        key,
        entitled: true,
        enabled: true,
      });
    }
    const user = await createUser(db.migrator, "coordinadora");
    const tm = await createTenantMembership(db.migrator, {
      tenantId: w.tenantA.id,
      userId: user.id,
      role: "MEMBER",
    });
    await createProjectMembership(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      tenantMembershipId: tm.id,
      role: "COORDINATOR",
    });
    coordinator = { subject: user.id, email: user.email, name: null, emailVerified: true };
    prov = (
      await createProvenanceRecord(db.migrator, {
        tenantId: w.tenantA.id,
        projectId: w.projectX.id,
      })
    ).id;
  });

  /** Un instrumento distinto por cuestionario, que es lo que hace un estudio con tres fichas. */
  const instrument = async () =>
    createPublishedSurvey(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
    });

  const campaign = async (versionId: string, status: "DRAFT" | "ACTIVE" | "CLOSED", name: string) =>
    createCampaign(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: prov,
      surveyVersionId: versionId,
      status,
      name,
    });

  it("tres borradores: los tres son el operativo, ninguno es historial", async () => {
    for (const n of ["áreas", "socioeconómica", "servicios"]) {
      const i = await instrument();
      await campaign(i.versionId, "DRAFT", n);
    }
    const view = await loadFieldOverview(db.runtime, await ctx());
    expect(view.campaigns).toHaveLength(3);
    expect(view.campaigns.filter((c) => c.isCurrent)).toHaveLength(3);
    expect(view.campaigns.every((c) => c.status === "DRAFT")).toBe(true);
    // Y ninguno comparte ficha con otro, así que no hay ambigüedad que mostrar.
    expect(view.campaigns.some((c) => c.sharesInstrumentWithOpenCampaign)).toBe(false);
  });

  it("tres activas: las tres son el operativo", async () => {
    for (const n of ["áreas", "socioeconómica", "servicios"]) {
      const i = await instrument();
      await campaign(i.versionId, "ACTIVE", n);
    }
    const view = await loadFieldOverview(db.runtime, await ctx());
    expect(view.campaigns.filter((c) => c.isCurrent)).toHaveLength(3);
  });

  it("una activa, dos borradores y una cerrada: sólo la cerrada es historial", async () => {
    const a = await instrument();
    const b = await instrument();
    const c = await instrument();
    const d = await instrument();
    await campaign(a.versionId, "ACTIVE", "corriendo");
    await campaign(b.versionId, "DRAFT", "preparada 1");
    await campaign(c.versionId, "DRAFT", "preparada 2");
    await campaign(d.versionId, "CLOSED", "terminada");

    const view = await loadFieldOverview(db.runtime, await ctx());
    const historial = view.campaigns.filter((x) => !x.isCurrent);
    expect(historial.map((x) => x.name)).toEqual(["terminada"]);
    // Orden: lo que corre, lo que se prepara, lo que terminó.
    expect(view.campaigns.map((x) => x.status)).toEqual(["ACTIVE", "DRAFT", "DRAFT", "CLOSED"]);
  });

  it("sólo cerradas: todo es historial y no se asciende la más nueva", async () => {
    const a = await instrument();
    const b = await instrument();
    await campaign(a.versionId, "CLOSED", "vieja");
    await campaign(b.versionId, "CLOSED", "menos vieja");
    const view = await loadFieldOverview(db.runtime, await ctx());
    expect(view.campaigns.filter((x) => x.isCurrent)).toHaveLength(0);
  });

  it("dos abiertas con la misma ficha: la ambigüedad se muestra, no se resuelve por fecha", async () => {
    // El disparador de 0065 sólo rechaza una segunda ACTIVE; dos borradores son legales.
    const i = await instrument();
    await campaign(i.versionId, "DRAFT", "primera");
    await campaign(i.versionId, "DRAFT", "segunda");
    const view = await loadFieldOverview(db.runtime, await ctx());
    expect(view.campaigns).toHaveLength(2);
    expect(view.campaigns.every((c) => c.sharesInstrumentWithOpenCampaign)).toBe(true);
    // Ninguna se degrada a historial para deshacer el empate.
    expect(view.campaigns.filter((c) => c.isCurrent)).toHaveLength(2);
  });

  it("una cerrada no comparte instrumento con la abierta que la sustituyó", async () => {
    const i = await instrument();
    await campaign(i.versionId, "CLOSED", "la que terminó");
    await campaign(i.versionId, "ACTIVE", "la que corre");
    const view = await loadFieldOverview(db.runtime, await ctx());
    expect(view.campaigns.some((c) => c.sharesInstrumentWithOpenCampaign)).toBe(false);
  });

  it("el avance cuenta lo que corre, no lo que se prepara", async () => {
    /*
     * `isCurrent` admite ahora borradores, correctamente para una lista de operativos. El avance
     * es otra pregunta: un borrador no tiene asignaciones, y una barra al 0 % de algo que nadie ha
     * empezado es ruido en una cifra que otros proyectos leen como «cómo va el campo».
     */
    const a = await instrument();
    const b = await instrument();
    await campaign(a.versionId, "ACTIVE", "corriendo");
    await campaign(b.versionId, "DRAFT", "preparada");
    const progress = await loadFieldProgressByInstrument(db.runtime, await ctx());
    expect(progress.map((p) => p.campaignName)).toEqual(["corriendo"]);
  });
});
