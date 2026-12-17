import {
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
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, inject, it } from "vitest";

import type { ProjectRole, SessionUser } from "@eia/domain";

import {
  FIELD_PACK_SCHEMA_VERSION,
  FIELD_SYNC_PROTOCOL_VERSION_V4,
} from "@eia/field-sync-contract";

import {
  buildRequestContext,
  createLooseCapture,
  createS3Storage,
  createUploadIntent,
  finalizeUpload,
  decideTemporaryParcel,
  declareTemporaryParcel,
  linkLooseCapture,
  withdrawLooseCaptureLink,
  listLooseCaptures,
  listLooseLinkChoices,
  loadFieldOverview,
  loadFieldProgress,
  loadLooseCaptureDetail,
  loadParcelMedia,
  processWorkSyncCommands,
  readProjectDataGeneration,
  submitLooseSurvey,
} from "../src/index";
/**
 * A push from an application that **declares which base it was minted against** (TD-166), which is
 * what every build this operation hands out does.
 *
 * These files test what the commands mean, not what happens to an application that is out of date,
 * so they go through here rather than repeating the token at eighteen call sites. The two tests
 * that *are* about the token call the use-case directly.
 */
async function pushCommands(
  database: Parameters<typeof processWorkSyncCommands>[0],
  ctx: Parameters<typeof processWorkSyncCommands>[1],
  commands: Parameters<typeof processWorkSyncCommands>[2],
  options: Parameters<typeof processWorkSyncCommands>[3] = {},
) {
  const dataGeneration = options.dataGeneration ?? (await readProjectDataGeneration(database, ctx));
  return processWorkSyncCommands(database, ctx, commands, { ...options, dataGeneration });
}

/*
 * Imported from the module rather than the package index because that is where it is: the only
 * caller is the device's sync handler, and this test files a photograph the way the phone does
 * instead of inventing a row.
 */
import { declareLooseMedia } from "../src/field/media";
/* The transaction helper the use-cases take, so the negative control runs under the same settings. */
import { withFieldContext } from "../src/field/context";

/**
 * Giving an interview a destination, and the six things that must not happen while doing it.
 *
 * The scenario is the one migration 0066 was written for. A technician holds two interviews at an
 * assembly convened before the cartography arrived. Later the axis is imported and a few parcels
 * exist, and a coordinator sits down with the inbox: one interview turns out to be about the
 * community and the road, the other about a specific parcel, and a third destination was recorded
 * wrongly and has to be corrected.
 *
 * What is asserted, beyond the happy path:
 *
 * - **linking evidences nothing.** No visit exists before or after, and the response's status and
 *   anchor are untouched;
 * - **a correction supersedes and never rewrites.** The first row keeps its author, its date and
 *   its reason, and only one link is live;
 * - **two coordinations deciding at once get a visible conflict**, not two silent destinations;
 * - **a technician without `field.responses.read` sees nothing**, including their own capture's
 *   inbox;
 * - **a parcel of another project is refused**, and a capture of another organisation does not
 *   exist as far as this surface is concerned;
 * - **no coordinate anywhere.** There is nowhere in the input for one, asserted by a rejected key.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let surveyVersionId: string;
let technician: Person;
/** A second technician, to assert that one's own capture is the whole of one's reach. */
let secondTechnician: Person;
let coordinator: Person;
/** *Coordinación de campo y cartografía*: places an interview, reads no answer (ADR-052). */
let cartography: Person;
let reviewer: Person;
let parcelX: string;
let storage: ReturnType<typeof createS3Storage>;
let parcelY: string;
let roadLabel: string;

type Person = { id: string; email: string };

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;
const BOOLEAN_CODE = "has_concern";
const TEXT_CODE = "concern_detail";

/** The two interviews of the assembly, and one that stays a draft. */
const ROAD_CAPTURE = "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0f01";
const PARCEL_CAPTURE = "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0f02";
const CORRECTED_CAPTURE = "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0f03";
const CONFLICT_CAPTURE = "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0f04";
const DRAFT_CAPTURE = "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0f05";

async function contextFor(user: Person, projectSlug = w.projectX.slug, tenantSlug?: string) {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: tenantSlug ?? w.tenantA.slug,
    projectSlug,
  });
}

async function member(
  label: string,
  role: ProjectRole,
  projectId = w.projectX.id,
): Promise<Person> {
  const user = await createUser(db.migrator, label);
  const tenantMembership = await createTenantMembership(db.migrator, {
    tenantId: w.tenantA.id,
    userId: user.id,
    role: "MEMBER",
  });
  await createProjectMembership(db.migrator, {
    tenantId: w.tenantA.id,
    projectId,
    tenantMembershipId: tenantMembership.id,
    role: role as never,
  });
  return { id: user.id, email: user.email };
}

/** Open and submit one interview as the technician who held it. */
async function submitCapture(captureId: string) {
  const ctx = await contextFor(technician);
  await createLooseCapture(db.runtime, ctx, {
    captureId,
    surveyVersionId,
    declaredRegime: "DEMO_SIMULATION",
    context: { communityLabel: "Comunidad de ensayo", placeReference: "Casa comunal" },
  });
  await submitLooseSurvey(
    db.runtime,
    ctx,
    {
      captureId,
      answers: {
        [BOOLEAN_CODE]: { kind: "boolean", value: true },
        [TEXT_CODE]: { kind: "text", value: "Lo dicho en la asamblea de ensayo." },
      },
    },
    "EIA_FIELD_MOBILE",
  );
}

/** The whole device path before a declaration: an intent, a PUT, a finalize (ADR-031). */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

async function photographOf(captureId: string, note: string | null = null) {
  const ctx = await contextFor(technician);
  const intent = await createUploadIntent(db.runtime, ctx, storage, {
    namespace: "field-media",
    filename: "asamblea.png",
    mimeType: "image/png",
    sizeBytes: PNG_BYTES.byteLength,
  });
  const put = await fetch(intent.url, { method: "PUT", headers: intent.headers, body: PNG_BYTES });
  if (!put.ok) throw new Error(`upload failed: ${put.status}`);
  const stored = await finalizeUpload(db.runtime, ctx, storage, {
    intentId: intent.intentId,
    objectKey: intent.key,
  });
  return declareLooseMedia(db.runtime, ctx, {
    captureId,
    localId: randomUUID(),
    storedObjectId: stored.storedObjectId,
    kind: "other",
    capturedAt: new Date().toISOString(),
    note,
    location: null,
  });
}

async function count(table: string, extra = sql`true`): Promise<number> {
  const rows = await db.migrator.execute(sql`
    select count(*)::int as n from ${sql.raw(table)}
     where tenant_id = ${w.tenantA.id} and project_id = ${w.projectX.id} and ${extra}
  `);
  return (rows.rows[0] as unknown as { n: number }).n;
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const tenantId of [w.tenantA.id, w.tenantB.id]) {
    for (const capability of CAPABILITIES) {
      await setTenantCapability(db.migrator, {
        tenantId,
        key: capability,
        entitled: true,
        enabled: true,
      });
    }
  }

  const provenance = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    regime: "DEMO_SIMULATION",
  });
  const survey = await createPublishedSurvey(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
    openTextCode: TEXT_CODE,
  });
  surveyVersionId = survey.versionId;

  // The cartography that arrives *after* the interviews: one axis and one parcel in the project,
  // and a parcel in a second project of the same organisation to aim a wrong identifier at.
  const datasetX = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectX.id,
    provenanceId: provenance.id,
  });
  parcelX = (
    await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectX.id,
      provenanceId: provenance.id,
      datasetVersionId: datasetX.id,
      parcelCode: "PRED-X-001",
    })
  ).parcelId;
  roadLabel = "Vía de ensayo — tramo 1";
  await db.migrator.execute(sql`
    insert into app.alignment (id, tenant_id, project_id, dataset_version_id, label, geom, length_m,
                               provenance_id)
    values (gen_random_uuid(), ${w.tenantA.id}, ${w.projectX.id}, ${datasetX.id}, ${roadLabel},
            ST_Multi(ST_GeomFromText('MULTILINESTRING((-78.72 -3.79, -78.71 -3.785))', 4326)),
            1200.00, ${provenance.id})
  `);

  const provenanceY = await createProvenanceRecord(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    regime: "DEMO_SIMULATION",
  });
  const datasetY = await createSpatialDatasetVersion(db.migrator, {
    tenantId: w.tenantA.id,
    projectId: w.projectY.id,
    provenanceId: provenanceY.id,
  });
  parcelY = (
    await createParcelWithGeometry(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: w.projectY.id,
      provenanceId: provenanceY.id,
      datasetVersionId: datasetY.id,
      parcelCode: "PRED-Y-001",
    })
  ).parcelId;

  const storageConfig = inject("eiaTestStorage");
  storage = createS3Storage({
    bucket: storageConfig.bucket,
    region: storageConfig.region,
    endpoint: storageConfig.endpoint,
    accessKeyId: storageConfig.accessKeyId,
    secretAccessKey: storageConfig.secretAccessKey,
  });

  technician = await member("tecnico-vinculos", "FIELD_TECHNICIAN");
  secondTechnician = await member("tecnico-ajeno-vinculos", "FIELD_TECHNICIAN");
  coordinator = await member("coordinacion-vinculos", "COORDINATOR");
  // The role that places an interview and does not read it (ADR-052).
  cartography = await member("cartografia-coordinacion-vinculos", "FIELD_GIS_COORDINATOR");
  reviewer = await member("revision-vinculos", "REVIEWER");

  for (const captureId of [ROAD_CAPTURE, PARCEL_CAPTURE, CORRECTED_CAPTURE, CONFLICT_CAPTURE]) {
    await submitCapture(captureId);
  }
  // One that stays a draft, because a destination for answers nobody finished giving is a
  // decision taken on somebody else's behalf.
  const techCtx = await contextFor(technician);
  await createLooseCapture(db.runtime, techCtx, {
    captureId: DRAFT_CAPTURE,
    surveyVersionId,
    declaredRegime: "DEMO_SIMULATION",
  });
});

describe("the inbox of interviews waiting for a destination", () => {
  it("lists them with the unplaced first, and counts answers without opening them", async () => {
    const ctx = await contextFor(coordinator);
    const captures = await listLooseCaptures(db.runtime, ctx);

    expect(captures.length).toBe(5);
    expect(captures.every((capture) => capture.linkState === "UNLINKED")).toBe(true);
    const road = captures.find(
      (capture) => capture.folio.length > 0 && (capture.answerCount ?? 0) > 0,
    );
    expect(road?.answerCount).toBe(2);
    // The context as captured, never a stand-in for it.
    expect(road?.communityLabel).toBe("Comunidad de ensayo");
    expect(road?.destination).toBeNull();
  });

  it("offers the project's own roads and parcels, and no proximity ranking", async () => {
    const ctx = await contextFor(coordinator);
    const choices = await listLooseLinkChoices(db.runtime, ctx, ROAD_CAPTURE);

    expect(choices.roads.map((road) => road.label)).toContain(roadLabel);
    expect(choices.roads.find((road) => road.label === roadLabel)?.fromCartography).toBe(true);
    expect(choices.parcels.map((parcel) => parcel.parcelCode)).toEqual(["PRED-X-001"]);
    // A parcel of the other project is not on offer, because the query is scoped by the context.
    expect(choices.parcels.some((parcel) => parcel.parcelId === parcelY)).toBe(false);
  });
});

describe("a coordinator records a destination", () => {
  it("links a community interview to the road alone, which is a complete destination", async () => {
    const ctx = await contextFor(coordinator);
    const outcome = await linkLooseCapture(db.runtime, ctx, {
      captureId: ROAD_CAPTURE,
      link: {
        linkKind: "ROAD",
        roadLabel,
        isPrimary: true,
        reason: "Asamblea de la comunidad frente a este tramo; no corresponde a un predio.",
      },
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.linkState).toBe("LINKED_TO_ROAD");

    const detail = await loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE);
    expect(detail.capture.linkState).toBe("LINKED_TO_ROAD");
    expect(detail.capture.destination).toEqual({
      kind: "ROAD",
      label: roadLabel,
      parcelId: null,
    });
    // It is not pending anything: one live link, and no parcel link at all.
    expect(detail.links.filter((link) => link.live).length).toBe(1);
    expect(detail.links.some((link) => link.kind === "PARCEL")).toBe(false);
  });

  it("links another interview to a parcel of this project", async () => {
    const ctx = await contextFor(coordinator);
    const outcome = await linkLooseCapture(db.runtime, ctx, {
      captureId: PARCEL_CAPTURE,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelX,
        isPrimary: true,
        reason: "La entrevista trata del predio frentista levantado en la cartografía.",
      },
    });

    expect(outcome.ok).toBe(true);
    const detail = await loadLooseCaptureDetail(db.runtime, ctx, PARCEL_CAPTURE);
    expect(detail.capture.linkState).toBe("LINKED_TO_PARCEL");
    expect(detail.capture.destination?.label).toBe("PRED-X-001");
  });

  /**
   * The property the whole wave rests on. A link is a statement about where an interview belongs
   * and about nothing else: it completes no visit, and a loose response cannot even name one.
   */
  it("evidences no visit and changes no answer", async () => {
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.field_assignment")).toBe(0);

    const rows = await db.migrator.execute(sql`
      select status::text as status, visit_id, assignment_id,
             (select count(*)::int from app.survey_answer a
               where a.tenant_id = i.tenant_id and a.instance_id = i.id) as answers
        from app.survey_instance i
       where i.tenant_id = ${w.tenantA.id} and i.loose_capture_id = ${ROAD_CAPTURE}
    `);
    const row = rows.rows[0] as unknown as {
      status: string;
      visit_id: string | null;
      assignment_id: string | null;
      answers: number;
    };
    expect(row.status).toBe("SUBMITTED");
    expect(row.visit_id).toBeNull();
    expect(row.assignment_id).toBeNull();
    expect(row.answers).toBe(2);
  });

  it("credits no coverage: what a screen reports as field progress does not move", async () => {
    /*
     * The fourth clause of the rule, and the only one a reader would never notice being broken:
     * *«La vinculación por sí sola no crea una visita, no envía respuestas, no consume una
     * asignación y no acredita cobertura»* (order of 12 December 2026, block 4D). The first three
     * are asserted above by rows that must not exist. This one is a **number**, and a number that
     * quietly grew by one would read as a household covered that nobody was assigned — the most
     * expensive thing this product could get wrong about field progress.
     *
     * It is asserted through the **read models a screen calls**, not over the tables: the counters
     * are SECURITY DEFINER functions that `eia_policy` owns, and the question is not what the
     * tables hold but what *Trabajo de campo* and a parcel's ficha would tell a coordinator after
     * five interviews, two of them answered, were placed on this project's road and parcels.
     *
     * It holds structurally — `app.field_parcel_progress` joins `survey_instance` to
     * `field_assignment` on `si.assignment_id` (migration 0062) and a loose capture's instance has
     * none, so there is no row to count — and *structurally* is a property of today's SQL. The
     * next hand that widens that join fails a test rather than a study.
     */
    const ctx = await contextFor(coordinator);

    const overview = await loadFieldOverview(db.runtime, ctx);
    for (const campaign of overview.campaigns) {
      expect(campaign.submittedCount, campaign.name).toBe(0);
      expect(campaign.progress.total, campaign.name).toBe(0);
      expect(campaign.progress.completed, campaign.name).toBe(0);
    }

    const progress = await loadFieldProgress(db.runtime, ctx);
    // Null when there is no campaign to report on; zero when there is one and nothing is covered.
    // Either is the right answer here, and neither is "one household".
    expect(progress?.submittedCount ?? 0).toBe(0);
    expect(progress?.progress.completed ?? 0).toBe(0);
  });

  it("audits the folio and the kind, and never the reason or the place", async () => {
    const rows = await db.migrator.execute(sql`
      select details from audit.log
       where tenant_id = ${w.tenantA.id} and action = 'field.loose_capture.linked'
       order by occurred_at
    `);
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows as unknown as Array<{ details: Record<string, unknown> }>) {
      expect(Object.keys(row.details).sort()).toEqual(
        ["captureId", "corrects", "folio", "isPrimary", "linkKind"].sort(),
      );
      const serialized = JSON.stringify(row.details);
      expect(serialized).not.toContain("Asamblea");
      expect(serialized).not.toContain("Casa comunal");
      expect(serialized).not.toContain(roadLabel);
    }
  });
});

describe("correcting a destination somebody got wrong", () => {
  it("supersedes the first link and keeps it whole", async () => {
    const ctx = await contextFor(coordinator);
    const wrong = await linkLooseCapture(db.runtime, ctx, {
      captureId: CORRECTED_CAPTURE,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelX,
        isPrimary: true,
        reason: "Se asumió que era el predio frentista.",
      },
    });
    expect(wrong.ok).toBe(true);
    if (!wrong.ok) return;

    const right = await linkLooseCapture(db.runtime, ctx, {
      captureId: CORRECTED_CAPTURE,
      link: {
        linkKind: "ROAD",
        roadLabel,
        isPrimary: true,
        reason: "Revisado con el acta: fue una asamblea comunitaria, no una ficha predial.",
        supersedesLinkId: wrong.linkId,
      },
    });
    expect(right.ok).toBe(true);
    if (!right.ok) return;
    expect(right.linkState).toBe("LINKED_TO_ROAD");
    expect(right.supersededLinkId).toBe(wrong.linkId);

    const detail = await loadLooseCaptureDetail(db.runtime, ctx, CORRECTED_CAPTURE);
    expect(detail.links.length).toBe(2);
    const first = detail.links.find((link) => link.linkId === wrong.linkId);
    const second = detail.links.find((link) => link.linkId === right.linkId);

    // The first keeps its own words and its own author; nothing was rewritten.
    expect(first?.reason).toBe("Se asumió que era el predio frentista.");
    expect(first?.label).toBe("PRED-X-001");
    expect(first?.live).toBe(false);
    expect(first?.supersededByLinkId).toBe(right.linkId);
    // And exactly one destination is current.
    expect(second?.live).toBe(true);
    expect(detail.links.filter((link) => link.live).length).toBe(1);
    expect(detail.capture.linkState).toBe("LINKED_TO_ROAD");
  });

  it("refuses to correct a link that was already corrected", async () => {
    const ctx = await contextFor(coordinator);
    const detail = await loadLooseCaptureDetail(db.runtime, ctx, CORRECTED_CAPTURE);
    const superseded = detail.links.find((link) => link.supersededByLinkId !== null);
    expect(superseded).toBeDefined();

    const outcome = await linkLooseCapture(db.runtime, ctx, {
      captureId: CORRECTED_CAPTURE,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelX,
        isPrimary: true,
        reason: "Intento de corregir una decisión ya corregida.",
        supersedesLinkId: superseded?.linkId ?? "",
      },
    });
    expect(outcome).toEqual({ ok: false, refusal: "superseded_link_already_superseded" });
  });

  it("refuses a database write even if a caller reached the table directly", async () => {
    // The append-only guarantee is grant *and* trigger (migration 0066), so neither the runtime
    // role nor the schema owner can rewrite a decision somebody took.
    const failure: unknown = await db.migrator
      .execute(
        sql`update app.field_loose_capture_link set reason = 'reescrito'
             where tenant_id = ${w.tenantA.id} and loose_capture_id = ${CORRECTED_CAPTURE}`,
      )
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(failure).not.toBeNull();
    // The driver wraps the failure, so the trigger's own words are on the cause. Asserted there
    // rather than loosened to "it threw": what must hold is *why* it refused.
    const cause = (failure as { cause?: { message?: string } }).cause;
    expect(cause?.message ?? "").toMatch(/append-only/);
  });
});

describe("two coordinations deciding at the same time", () => {
  it("produces a visible conflict rather than two destinations", async () => {
    const first = await contextFor(coordinator);
    const second = await contextFor(reviewer);

    const mine = await linkLooseCapture(db.runtime, first, {
      captureId: CONFLICT_CAPTURE,
      link: {
        linkKind: "ROAD",
        roadLabel,
        isPrimary: true,
        reason: "Primera decisión sobre esta entrevista.",
      },
    });
    expect(mine.ok).toBe(true);

    // The same decision again — which is what two people with the inbox open produce. The second
    // is told, by name, that somebody already decided.
    const theirs = await linkLooseCapture(db.runtime, first, {
      captureId: CONFLICT_CAPTURE,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelX,
        isPrimary: true,
        reason: "Segunda decisión, tomada sin ver la primera.",
      },
    });
    expect(theirs).toEqual({ ok: false, refusal: "another_primary_link_exists" });

    const detail = await loadLooseCaptureDetail(db.runtime, first, CONFLICT_CAPTURE);
    expect(detail.links.length).toBe(1);
    expect(detail.links.filter((link) => link.live).length).toBe(1);

    // A reviewer reads the interview and does not decide it: that is the coordination's act.
    await expect(
      linkLooseCapture(db.runtime, second, {
        captureId: CONFLICT_CAPTURE,
        link: {
          linkKind: "ROAD",
          roadLabel,
          isPrimary: true,
          reason: "Un revisor no decide el destino.",
        },
      }),
    ).rejects.toThrow(/permission denied/i);
  });

  it("admits a further reference without touching the live destination", async () => {
    const ctx = await contextFor(coordinator);
    const extra = await linkLooseCapture(db.runtime, ctx, {
      captureId: CONFLICT_CAPTURE,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelX,
        isPrimary: false,
        reason: "Referencia adicional: la asamblea trató también de este predio.",
      },
    });
    expect(extra.ok).toBe(true);

    const detail = await loadLooseCaptureDetail(db.runtime, ctx, CONFLICT_CAPTURE);
    expect(detail.links.length).toBe(2);
    // One destination, one reference. A community interview serves several parcels without being
    // duplicated, and without the extra reference becoming the destination.
    expect(detail.links.filter((link) => link.live).length).toBe(1);
    expect(detail.capture.destination?.kind).toBe("ROAD");
  });
});

describe("the photographs of an interview", () => {
  /**
   * The count is real, so it is printed. What it counts is photographs of an **interview**: the
   * single-anchor CHECK admits the visit-and-assignment pair or the folio, so a row counted here
   * carries no visit at all and cannot be read as evidence that anybody went to a parcel.
   */
  it("counts them by folio, and the row carries no visit and no assignment", async () => {
    const declared = await photographOf(ROAD_CAPTURE, "Vista de la casa comunal");
    expect(declared.alreadyDeclared).toBe(false);

    const ctx = await contextFor(coordinator);
    const captures = await listLooseCaptures(db.runtime, ctx);
    const row = captures.find((capture) => capture.captureId === ROAD_CAPTURE);
    expect(row?.photoCount).toBe(1);
    // And an interview nobody photographed keeps a zero that the surface does not print.
    expect(captures.find((c) => c.captureId === PARCEL_CAPTURE)?.photoCount).toBe(0);

    const anchors = await db.migrator.execute(sql`
      select visit_id, assignment_id, loose_capture_id from app.field_media
       where tenant_id = ${w.tenantA.id} and id = ${declared.mediaId}
    `);
    const anchor = anchors.rows[0] as unknown as {
      visit_id: string | null;
      assignment_id: string | null;
      loose_capture_id: string | null;
    };
    expect(anchor.visit_id).toBeNull();
    expect(anchor.assignment_id).toBeNull();
    expect(anchor.loose_capture_id).toBe(ROAD_CAPTURE);
    expect(await count("app.field_visit")).toBe(0);
  });

  it("describes them in the detail, with no coordinate and no signed link", async () => {
    const ctx = await contextFor(coordinator);
    const detail = await loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE);

    expect(detail.media.length).toBe(1);
    const photograph = detail.media[0]!;
    expect(photograph.note).toBe("Vista de la casa comunal");
    expect(photograph.mimeType).toBe("image/png");
    expect(photograph.sizeBytes).toBe(PNG_BYTES.byteLength);
    // Whether a position was recorded, never the position; and no URL, because a link is a
    // five-minute bearer credential minted one at a time by the download route.
    expect(photograph.hasLocation).toBe(false);
    expect(Object.keys(photograph).sort()).toEqual(
      ["capturedAt", "hasLocation", "kind", "mediaId", "mimeType", "note", "sizeBytes"].sort(),
    );
  });

  /**
   * ADR-032 §3 asserted from the other side: a query written for the parcel ficha cannot reach a
   * photograph of an assembly. `loadParcelMedia` joins through `assignment_id`, which this row
   * does not have, so the isolation is the join rather than a rule somebody has to remember.
   */
  it("never appears among a parcel's visit photographs", async () => {
    const ctx = await contextFor(coordinator);
    const parcelMedia = await loadParcelMedia(db.runtime, ctx, parcelX);
    expect(parcelMedia).toEqual([]);
  });

  it("is not readable by somebody who cannot read the interview", async () => {
    const ctx = await contextFor(technician);
    // The author can file a photograph and still cannot read the project's inbox: declaring is
    // `media.upload` on one's own capture, reading is `field.responses.read` (SECURITY.md §10b).
    await expect(loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE)).rejects.toThrow(
      /permission denied/i,
    );
  });
});

/**
 * The circle this closes, and why the draft refusal had to go.
 *
 * An interview whose parcel is not in the cartography cannot be submitted — the sheet asks for a
 * number that does not exist yet — so under the old rule it could never be placed, so cartography
 * never saw it, so the number never arrived. Placing is not delivering: no visit, no answer sent,
 * no assignment consumed, no coverage. What stays protected is **whose work it is**.
 */
describe("a draft can be placed, and by whom", () => {
  it("lets the technician place their own unfinished interview, without submitting it", async () => {
    const ctx = await contextFor(technician);
    const outcome = await linkLooseCapture(db.runtime, ctx, {
      captureId: DRAFT_CAPTURE,
      link: {
        linkKind: "ROAD",
        roadLabel,
        isPrimary: true,
        reason: "La asamblea fue sobre esta vía; el predio todavía no está en la cartografía.",
      },
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.linkState).toBe("LINKED_TO_ROAD");

    /*
     * And nothing was delivered by placing it. This folio was opened and never answered, so it has
     * no `survey_instance` row at all; what matters is that there is no **submitted** one, and that
     * no visit came into existence.
     */
    const status = await db.migrator.execute<{ status: string }>(
      sql`select status::text as status from app.survey_instance
           where tenant_id = ${w.tenantA.id} and loose_capture_id = ${DRAFT_CAPTURE}`,
    );
    expect(status.rows[0]?.status ?? "(sin entrevista)").not.toBe("SUBMITTED");
    const visits = await count("app.field_visit", sql`true`);
    expect(visits).toBe(0);
  });

  it("withdraws that placement and leaves the folio unplaced, with both decisions kept", async () => {
    const ctx = await contextFor(technician);
    const live = await db.migrator.execute<{ id: string }>(
      sql`select l.id from app.field_loose_capture_link l
           where l.tenant_id = ${w.tenantA.id} and l.loose_capture_id = ${DRAFT_CAPTURE}
             and l.is_primary
             and not exists (select 1 from app.field_loose_capture_link s
                              where s.tenant_id = l.tenant_id and s.supersedes_link_id = l.id)`,
    );
    const liveId = live.rows[0]?.id ?? "";
    expect(liveId).not.toBe("");

    const outcome = await withdrawLooseCaptureLink(db.runtime, ctx, {
      captureId: DRAFT_CAPTURE,
      linkId: liveId,
      reason: "Me equivoqué de vía al vincularlo en la asamblea.",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.linkState).toBe("UNLINKED");
    expect(outcome.withdrawnLinkId).toBe(liveId);

    // Two rows, nothing rewritten, and the withdrawal says which decision it undid.
    const rows = await db.migrator.execute<{
      id: string;
      is_primary: boolean;
      supersedes_link_id: string | null;
      reason: string;
    }>(
      sql`select id, is_primary, supersedes_link_id, reason
            from app.field_loose_capture_link
           where tenant_id = ${w.tenantA.id} and loose_capture_id = ${DRAFT_CAPTURE}
           order by linked_at`,
    );
    expect(rows.rows.length).toBe(2);
    expect(rows.rows[0]?.reason).toMatch(/La asamblea fue sobre esta vía/);
    expect(rows.rows[1]?.is_primary).toBe(false);
    expect(rows.rows[1]?.supersedes_link_id).toBe(liveId);

    // Audited as its own act, with the folio and the link it undid, and no reason.
    const audited = await db.migrator.execute<{ details: Record<string, unknown> }>(
      sql`select details from audit.log
           where tenant_id = ${w.tenantA.id}
             and action = 'field.loose_capture.link_withdrawn'
           order by occurred_at desc limit 1`,
    );
    const details = audited.rows[0]?.details ?? {};
    expect(details["withdrew"]).toBe(liveId);
    expect(JSON.stringify(details)).not.toMatch(/equivoqué/);
  });

  it("refuses to withdraw a placement that is no longer the live one", async () => {
    const ctx = await contextFor(coordinator);
    const outcome = await withdrawLooseCaptureLink(db.runtime, ctx, {
      captureId: DRAFT_CAPTURE,
      linkId: "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0fff",
      reason: "Una pantalla que ya cambió.",
    });
    expect(outcome).toEqual({ ok: false, refusal: "no_live_link_to_withdraw" });
  });

  /**
   * A second technician holds `field.capture` and no coordination grant, so the folio is not theirs
   * to place. **Two layers refuse it, and the outer one is the row-level policy**: the capture is
   * simply not visible to them (`captured_by_user_id = current_user_id() OR
   * can_read_field_responses()`), so the use-case cannot find it and answers *not found* rather
   * than confirming that a folio with that identifier exists — the same non-enumeration rule the
   * workspace routes follow (ADR-016).
   *
   * The domain's `another_technicians_capture` sits behind that, for a read model written one day
   * without the predicate; it is asserted directly in `packages/domain/test/loose-capture.test.ts`.
   */
  it("hides another technician's folio rather than discussing it", async () => {
    const ctx = await contextFor(secondTechnician);
    await expect(
      linkLooseCapture(db.runtime, ctx, {
        captureId: DRAFT_CAPTURE,
        link: {
          linkKind: "ROAD",
          roadLabel,
          isPrimary: true,
          reason: "Un folio que no es mío.",
        },
      }),
    ).rejects.toThrow(/not found/i);
    await expect(
      withdrawLooseCaptureLink(db.runtime, ctx, {
        captureId: DRAFT_CAPTURE,
        linkId: "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0fff",
        reason: "Tampoco puedo deshacer lo que no veo.",
      }),
    ).rejects.toThrow(/not found/i);
  });
});

describe("the controls", () => {
  it("refuses a parcel of another project of the same organisation", async () => {
    const ctx = await contextFor(coordinator);
    const outcome = await linkLooseCapture(db.runtime, ctx, {
      captureId: ROAD_CAPTURE,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelY,
        isPrimary: false,
        reason: "Un identificador de otro proyecto, escrito a mano.",
      },
    });
    expect(outcome).toEqual({ ok: false, refusal: "parcel_of_another_project" });
  });

  /**
   * A technician holds neither `field.read` nor `field.responses.read` (TENANCY.md §3.1), so the
   * inbox is not a filtered view for them — it is closed. Including for the interview they
   * themselves captured: *how many of the project's interviews are unplaced* is a coordination
   * question, and answering it from their own row would answer it partially and misleadingly.
   *
   * What **is** theirs is placing their own folio, which is the separate `field.capture` door and
   * is covered above. Reading the project's queue and saying where one's own interview belongs are
   * two different acts, and this test is the first one staying shut.
   */
  it("keeps the project's inbox closed to a technician, including their own capture", async () => {
    const ctx = await contextFor(technician);
    await expect(listLooseCaptures(db.runtime, ctx)).rejects.toThrow(/permission denied/i);
    await expect(loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE)).rejects.toThrow(
      /permission denied/i,
    );
  });

  /**
   * And a role that does no field work at all reaches neither act. A REVIEWER holds
   * `field.responses.read` — they may read an interview — and neither `field.corrections.request`
   * nor `field.capture`, so placing one is denied before a row is read.
   */
  it("denies placing to somebody who neither coordinates nor captures", async () => {
    const ctx = await contextFor(reviewer);
    await expect(
      linkLooseCapture(db.runtime, ctx, {
        captureId: ROAD_CAPTURE,
        link: {
          linkKind: "ROAD",
          roadLabel,
          isPrimary: true,
          reason: "Revisar no es decidir dónde se levantó una entrevista.",
        },
      }),
    ).rejects.toThrow(/permission denied/i);
  });

  it("does not let another project's coordinator see or place this interview", async () => {
    const coordinatorY = await member("coordinacion-proyecto-y", "COORDINATOR", w.projectY.id);
    const ctx = await contextFor(coordinatorY, w.projectY.slug);

    expect(await listLooseCaptures(db.runtime, ctx)).toEqual([]);
    await expect(loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE)).rejects.toThrow(
      /not found/i,
    );
    await expect(
      linkLooseCapture(db.runtime, ctx, {
        captureId: ROAD_CAPTURE,
        link: {
          linkKind: "ROAD",
          roadLabel,
          isPrimary: true,
          reason: "Una coordinación de otro proyecto del mismo despacho.",
        },
      }),
    ).rejects.toThrow(/not found/i);
  });

  it("does not let another organisation see or place this interview", async () => {
    const ctx = await contextFor(w.ownerB, w.projectZ.slug, w.tenantB.slug);

    expect(await listLooseCaptures(db.runtime, ctx)).toEqual([]);
    await expect(loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE)).rejects.toThrow(
      /not found/i,
    );
    await expect(
      linkLooseCapture(db.runtime, ctx, {
        captureId: ROAD_CAPTURE,
        link: {
          linkKind: "PARCEL",
          parcelId: parcelX,
          isPrimary: true,
          reason: "Un predio de otra organización, nombrado desde fuera.",
        },
      }),
    ).rejects.toThrow(/not found/i);

    // And nothing of tenant A moved: the one link a coordinator of tenant A recorded.
    const links = await count(
      "app.field_loose_capture_link",
      sql`loose_capture_id = ${ROAD_CAPTURE}`,
    );
    expect(links).toBe(1);
  });

  /**
   * GPS may suggest a candidate; it never decides one. The enforcement is that there is nowhere to
   * put a coordinate: the link request is `.strict()`, so a payload carrying one is rejected rather
   * than ignored — and a silently ignored coordinate is the shape in which it would come back.
   */
  it("rejects a coordinate, because no input of this flow has a place for one", async () => {
    const ctx = await contextFor(coordinator);
    await expect(
      linkLooseCapture(db.runtime, ctx, {
        captureId: ROAD_CAPTURE,
        link: {
          linkKind: "ROAD",
          roadLabel,
          isPrimary: false,
          reason: "Con una coordenada adjunta.",
          latitude: -3.79,
          longitude: -78.72,
        },
      }),
    ).rejects.toThrow(/payload rejected/i);
  });
});

/**
 * The same two acts, arriving from a phone (migration 0072).
 *
 * Two literals on an existing protocol rather than a new version: a v3 device never sends them,
 * `commandResultSchema` gained no field, and the installed APK keeps parsing every answer it gets
 * (`protocol.ts`, `COMMAND_TYPES`). What the device needs back is the **link identifier**, because
 * the server mints it and a phone cannot withdraw a placement it cannot name.
 */
describe("the same placement, arriving from a device", () => {
  const envelope = (type: string, payload: Record<string, unknown>) => ({
    commandId: randomUUID(),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
    deviceRevision: 1,
    occurredAt: new Date().toISOString(),
    appVersion: "0.1.0",
    packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
    type,
    payload,
  });

  it("places and withdraws over the sync route, and hands the link id back", async () => {
    const ctx = await contextFor(technician);
    const placed = await pushCommands(db.runtime, ctx, [
      envelope("loose.link", {
        captureId: DRAFT_CAPTURE,
        linkKind: "ROAD",
        parcelId: null,
        roadLabel,
        reason: "Vinculada desde el teléfono en la asamblea.",
      }) as never,
    ]);
    expect(placed.results[0]?.outcome).toBe("applied");
    const linkId = placed.results[0]?.message ?? "";
    expect(linkId).toMatch(/^[0-9a-f-]{36}$/);

    const withdrawn = await pushCommands(db.runtime, ctx, [
      envelope("loose.link.withdraw", {
        captureId: DRAFT_CAPTURE,
        linkId,
        reason: "Era la vía de al lado.",
      }) as never,
    ]);
    expect(withdrawn.results[0]?.outcome).toBe("applied");

    const detail = await loadLooseCaptureDetail(
      db.runtime,
      await contextFor(coordinator),
      DRAFT_CAPTURE,
    );
    expect(detail.capture.linkState).toBe("UNLINKED");

    // Both acts left a receipt, told apart by their own command type.
    const receipts = await db.migrator.execute<{ command_type: string }>(
      sql`select command_type::text as command_type from app.field_sync_receipt
           where tenant_id = ${w.tenantA.id} and entity_id = ${DRAFT_CAPTURE}
             and command_type::text like 'loose.link%'
           order by command_type`,
    );
    expect(receipts.rows.map((row) => row.command_type)).toEqual([
      "loose.link",
      "loose.link.withdraw",
    ]);
  });

  it("answers a refusal as a rejection the device can read, without writing a row", async () => {
    const ctx = await contextFor(technician);
    const before = await count(
      "app.field_loose_capture_link",
      sql`loose_capture_id = ${DRAFT_CAPTURE}`,
    );
    const response = await pushCommands(db.runtime, ctx, [
      envelope("loose.link.withdraw", {
        captureId: DRAFT_CAPTURE,
        linkId: "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0fff",
        reason: "Ya no hay nada vigente que deshacer.",
      }) as never,
    ]);
    expect(response.results[0]).toMatchObject({
      outcome: "rejected",
      message: "no_live_link_to_withdraw",
    });
    expect(
      await count("app.field_loose_capture_link", sql`loose_capture_id = ${DRAFT_CAPTURE}`),
    ).toBe(before);
  });
});

/**
 * A destination that is not on any map yet: the placeholder the technician declared (ADR-051).
 *
 * This is the half of the circle the rest of this file could not close. An interview held at a
 * house the cartography does not contain had no destination at all — the parcel does not exist, the
 * road alone says less than the technician knows, and until migration 0075 a `TEMPORARY_PARCEL`
 * link could not even be written: the domain accepted the variant, the kind CHECK of migration 0073
 * required the placeholder's id, and nothing on the way through set it.
 *
 * What is asserted:
 *
 * - the placement **writes**, over the sync route the phone uses, and hands the link id back;
 * - **the official parcel count does not move**, before or after;
 * - a folio Cartography has already settled is **refused by name**, not written;
 * - a placeholder of another project is refused and names nothing;
 * - the interview's own status and answers are untouched — placing is not delivering;
 * - the receipt says `temporary.link`, so *what did this device do?* has its own answer.
 */
describe("an interview placed on a temporary parcel", () => {
  const PLACEHOLDER = "018f6f1a-4b2c-7d66-8e37-9a0b1c2d3e01";
  const SETTLED_PLACEHOLDER = "018f6f1a-4b2c-7d66-8e37-9a0b1c2d3e02";
  const OTHER_PROJECT_PLACEHOLDER = "018f6f1a-4b2c-7d66-8e37-9a0b1c2d3e03";

  const envelope = (type: string, payload: Record<string, unknown>) => ({
    commandId: randomUUID(),
    protocolVersion: FIELD_SYNC_PROTOCOL_VERSION_V4,
    deviceRevision: 1,
    occurredAt: new Date().toISOString(),
    appVersion: "0.1.0",
    packSchemaVersion: FIELD_PACK_SCHEMA_VERSION,
    type,
    payload,
  });

  let parcelsBefore = 0;

  beforeAll(async () => {
    parcelsBefore = await count("app.parcel");
    const ctx = await contextFor(technician);
    for (const id of [PLACEHOLDER, SETTLED_PLACEHOLDER]) {
      await declareTemporaryParcel(db.runtime, ctx, {
        temporaryParcelId: id,
        declaredRegime: "DEMO_SIMULATION",
        context: { placeReference: "Casa junto a la quebrada", communityLabel: "La Bramadora" },
        notes: "No aparece en la cartografía entregada.",
        location: null,
        locationOutcome: "not_attempted",
      });
    }
    // One that Cartography has settled: it is no longer a destination for new interviews.
    // The coordinator settles it: `field.temporary_parcels.review` is theirs as well as the GIS
    // specialist's, because a coordinator answers for the study's coverage (ADR-051).
    await decideTemporaryParcel(db.runtime, await contextFor(coordinator), {
      temporaryParcelId: SETTLED_PLACEHOLDER,
      decision: "MATCHES_EXISTING_PARCEL",
      parcelId: parcelX,
      justification: "Corresponde al predio ya levantado en la cartografía entregada.",
    });
  });

  it("writes the placement over the sync route and hands the link id back", async () => {
    const ctx = await contextFor(technician);
    const response = await pushCommands(db.runtime, ctx, [
      envelope("temporary.link", {
        captureId: DRAFT_CAPTURE,
        temporaryParcelId: PLACEHOLDER,
        reason: "La entrevista es de la casa que declaré como predio temporal en este recorrido.",
      }) as never,
    ]);

    expect(response.results[0]?.outcome).toBe("applied");
    expect(response.results[0]?.message).toMatch(/^[0-9a-f-]{36}$/);

    const detail = await loadLooseCaptureDetail(
      db.runtime,
      await contextFor(coordinator),
      DRAFT_CAPTURE,
    );
    expect(detail.capture.linkState).toBe("LINKED_TO_TEMPORARY_PARCEL");
    expect(detail.links.filter((link) => link.live).length).toBe(1);
  });

  it("leaves the project's parcel count exactly where it was", async () => {
    expect(await count("app.parcel")).toBe(parcelsBefore);
  });

  it("does not deliver the interview it placed", async () => {
    /*
     * This capture was opened and never submitted, which is exactly the case the placement exists
     * for: the sheet asks for a parcel number that does not exist yet. So there is **no**
     * `survey_instance` at all, and placing it created none — no visit, no assignment, no response.
     * A destination recorded while the interview is still open settles nothing about the answers.
     */
    const instances = await db.migrator.execute(sql`
      select 1 from app.survey_instance
       where tenant_id = ${w.tenantA.id} and loose_capture_id = ${DRAFT_CAPTURE}
    `);
    expect(instances.rows.length).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.field_assignment")).toBe(0);
  });

  it("refuses a folio Cartography has already settled, by name, and writes nothing", async () => {
    const ctx = await contextFor(technician);
    const before = await count(
      "app.field_loose_capture_link",
      sql`temporary_parcel_id = ${SETTLED_PLACEHOLDER}`,
    );
    const response = await pushCommands(db.runtime, ctx, [
      envelope("temporary.link", {
        captureId: CONFLICT_CAPTURE,
        temporaryParcelId: SETTLED_PLACEHOLDER,
        reason: "Intento de colgar una entrevista de un folio ya resuelto.",
      }) as never,
    ]);
    expect(response.results[0]).toMatchObject({
      outcome: "rejected",
      message: "temporary_parcel_not_open",
    });
    expect(
      await count(
        "app.field_loose_capture_link",
        sql`temporary_parcel_id = ${SETTLED_PLACEHOLDER}`,
      ),
    ).toBe(before);
  });

  it("refuses a placeholder that is not this project's, and names nothing", async () => {
    const ctx = await contextFor(technician);
    const response = await pushCommands(db.runtime, ctx, [
      envelope("temporary.link", {
        captureId: CONFLICT_CAPTURE,
        temporaryParcelId: OTHER_PROJECT_PLACEHOLDER,
        reason: "Un identificador que este proyecto no tiene.",
      }) as never,
    ]);
    expect(response.results[0]).toMatchObject({
      outcome: "rejected",
      message: "parcel_of_another_project",
    });
  });

  it("carries its interviews to the parcel when Cartography settles the folio", async () => {
    /*
     * The journey the December order asks for, end to end: a technician places an interview on a
     * placeholder, Cartography says which parcel it is, and the interview ends up on **that
     * parcel** — without anybody placing it a second time and inventing a reason for a decision
     * already taken.
     */
    const before = await loadLooseCaptureDetail(
      db.runtime,
      await contextFor(coordinator),
      DRAFT_CAPTURE,
    );
    expect(before.capture.linkState).toBe("LINKED_TO_TEMPORARY_PARCEL");
    // And the destination is named by its folio, not by an empty string (the third kind used to
    // fall through to `road_label`, which a placeholder link never carries).
    expect(before.capture.destination?.label).toMatch(/\S/);

    const outcome = await decideTemporaryParcel(db.runtime, await contextFor(coordinator), {
      temporaryParcelId: PLACEHOLDER,
      decision: "MATCHES_EXISTING_PARCEL",
      parcelId: parcelX,
      justification: "La cartografía corregida sí contiene este predio: es el PRED-X-001.",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.relinkedCaptures).toBe(1);

    const after = await loadLooseCaptureDetail(
      db.runtime,
      await contextFor(coordinator),
      DRAFT_CAPTURE,
    );
    expect(after.capture.linkState).toBe("LINKED_TO_PARCEL");
    expect(after.capture.destination?.parcelId).toBe(parcelX);

    // Append-only: the placeholder link is still there, with its own author, date and reason, and
    // the new one says which link it corrected.
    const live = after.links.filter((link) => link.live);
    expect(live.length).toBe(1);
    const superseded = after.links.find((link) => link.kind === "TEMPORARY_PARCEL");
    expect(superseded).toBeDefined();
    expect(superseded?.live).toBe(false);
    expect(superseded?.reason).toBe(before.links.find((l) => l.live)?.reason);
    expect(live[0]?.supersedesLinkId).toBe(superseded?.linkId);

    /*
     * And what the interview **is** did not move, which is the half a relink could plausibly break:
     * changing where something belongs is not an occasion to touch what it says. Asserted field by
     * field rather than by trusting that a link row is a link row — the folio is the interview's
     * only stable reference, the version is what its answers resolve against (ADR-006), and the
     * regime is what decides whether it may be processed at all.
     */
    expect(after.capture.folio).toBe(before.capture.folio);
    expect(after.capture.versionLabel).toBe(before.capture.versionLabel);
    expect(after.capture.instrumentName).toBe(before.capture.instrumentName);
    expect(after.capture.answerCount).toBe(before.capture.answerCount);
    expect(after.capture.photoCount).toBe(before.capture.photoCount);
    expect(after.capture.responseStatus).toBe(before.capture.responseStatus);
    expect(after.capture.capturedByUserId).toBe(before.capture.capturedByUserId);
    expect(after.capture.occurredOn).toBe(before.capture.occurredOn);
    expect(after.capture.createdAt).toBe(before.capture.createdAt);
    // The provenance record is the same record: a new one would be a new claim about the origin
    // of answers nobody re-asked.
    expect(after.capture.provenanceId).toBe(before.capture.provenanceId);
    const regime = await db.migrator.execute<{ regime: string }>(sql`
      select p.regime::text as regime
        from app.field_loose_capture c
        join app.provenance_record p on p.id = c.provenance_id
       where c.id = ${DRAFT_CAPTURE} and c.tenant_id = ${w.tenantA.id}
    `);
    expect(regime.rows[0]?.regime).toBe("DEMO_SIMULATION");
  });

  /**
   * The same journey, with an interview that **has something to lose**.
   *
   * The test above walks `DRAFT_CAPTURE`, which was opened and never answered: its `answerCount` is
   * nothing and its `photoCount` is zero, so comparing them before and after compares two absences.
   * That is a real assertion about the folio, the version and the provenance, and it is no
   * assertion at all about answers and photographs surviving a relink.
   *
   * So this one submits a folio with two answers and a photograph, reads **the values and the row
   * identifiers** out of the database first, settles the placeholder it hangs from, and reads them
   * again. It fails if a value changes, if a row is replaced by an equivalent one, or if the
   * photograph stops being the same photograph.
   */
  describe("and that interview has answers and a photograph", () => {
    const FULL_CAPTURE = "018f6f1a-4b2c-7d66-8e37-9a0b1c2d3e11";
    const FULL_PLACEHOLDER = "018f6f1a-4b2c-7d66-8e37-9a0b1c2d3e12";
    let mediaId = "";

    interface Content {
      readonly answers: readonly { id: string; code: string; value: string }[];
      readonly media: readonly { id: string; storedObjectId: string; note: string | null }[];
      readonly instanceId: string | null;
    }

    async function contentOf(captureId: string): Promise<Content> {
      const answers = await db.migrator.execute<{ id: string; code: string; value: string }>(sql`
        select a.id, q.code,
               coalesce(a.text_value, a.boolean_value::text, a.number_value::text, '') as value
          from app.survey_answer a
          join app.survey_instance i on i.tenant_id = a.tenant_id and i.id = a.instance_id
          join app.survey_question q on q.tenant_id = a.tenant_id and q.id = a.question_id
         where a.tenant_id = ${w.tenantA.id} and i.loose_capture_id = ${captureId}
         order by q.code
      `);
      const media = await db.migrator.execute<{
        id: string;
        stored_object_id: string;
        note: string | null;
      }>(sql`
        select id, stored_object_id, note from app.field_media
         where tenant_id = ${w.tenantA.id} and loose_capture_id = ${captureId}
         order by id
      `);
      const instances = await db.migrator.execute<{ id: string }>(sql`
        select id from app.survey_instance
         where tenant_id = ${w.tenantA.id} and loose_capture_id = ${captureId}
      `);
      return {
        answers: answers.rows.map((r) => ({ id: r.id, code: r.code, value: r.value })),
        media: media.rows.map((r) => ({
          id: r.id,
          storedObjectId: r.stored_object_id,
          note: r.note,
        })),
        instanceId: instances.rows[0]?.id ?? null,
      };
    }

    let before: Content;
    let beforeDetail: Awaited<ReturnType<typeof loadLooseCaptureDetail>>;

    beforeAll(async () => {
      const techCtx = await contextFor(technician);
      await declareTemporaryParcel(db.runtime, techCtx, {
        temporaryParcelId: FULL_PLACEHOLDER,
        declaredRegime: "DEMO_SIMULATION",
        context: { placeReference: "Casa con cerco de caña", communityLabel: "La Bramadora" },
        notes: "Declarada para probar el arrastre con contenido.",
        location: null,
        locationOutcome: "not_attempted",
      });
      await submitCapture(FULL_CAPTURE);
      mediaId = (await photographOf(FULL_CAPTURE, "Frente de la vivienda")).mediaId;
      await pushCommands(db.runtime, techCtx, [
        envelope("temporary.link", {
          captureId: FULL_CAPTURE,
          temporaryParcelId: FULL_PLACEHOLDER,
          reason: "La entrevista es de la casa que declaré como predio temporal en el recorrido.",
        }) as never,
      ]);
      before = await contentOf(FULL_CAPTURE);
      beforeDetail = await loadLooseCaptureDetail(
        db.runtime,
        await contextFor(coordinator),
        FULL_CAPTURE,
      );
    }, 120_000);

    it("starts with answers and a photograph that actually exist", async () => {
      // The guard the previous test lacked: if this fails, everything below compares two absences.
      expect(before.answers.length).toBe(2);
      expect(before.answers.map((a) => a.code)).toEqual([BOOLEAN_CODE, TEXT_CODE].sort());
      expect(before.answers.find((a) => a.code === TEXT_CODE)?.value).toBe(
        "Lo dicho en la asamblea de ensayo.",
      );
      expect(before.media.length).toBe(1);
      expect(before.media[0]?.id).toBe(mediaId);
      expect(before.instanceId).not.toBeNull();
      expect(beforeDetail.capture.linkState).toBe("LINKED_TO_TEMPORARY_PARCEL");
    });

    it("keeps every answer and the photograph, by value and by row id", async () => {
      const outcome = await decideTemporaryParcel(db.runtime, await contextFor(coordinator), {
        temporaryParcelId: FULL_PLACEHOLDER,
        decision: "MATCHES_EXISTING_PARCEL",
        parcelId: parcelX,
        justification: "La cartografía corregida contiene esta casa: es el PRED-X-001.",
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.relinkedCaptures).toBe(1);

      const after = await contentOf(FULL_CAPTURE);
      // Identity, not equivalence: the same rows, with the same values, in the same instance.
      expect(after.answers).toEqual(before.answers);
      expect(after.media).toEqual(before.media);
      expect(after.instanceId).toBe(before.instanceId);
    });

    it("moved the destination and kept the folio, the version and the author", async () => {
      const after = await loadLooseCaptureDetail(
        db.runtime,
        await contextFor(coordinator),
        FULL_CAPTURE,
      );
      expect(after.capture.linkState).toBe("LINKED_TO_PARCEL");
      expect(after.capture.destination?.parcelId).toBe(parcelX);
      expect(after.capture.folio).toBe(beforeDetail.capture.folio);
      expect(after.capture.versionLabel).toBe(beforeDetail.capture.versionLabel);
      expect(after.capture.answerCount).toBe(2);
      expect(after.capture.photoCount).toBe(1);
      expect(after.capture.responseStatus).toBe(beforeDetail.capture.responseStatus);
      expect(after.capture.capturedByUserId).toBe(beforeDetail.capture.capturedByUserId);
      expect(after.capture.occurredOn).toBe(beforeDetail.capture.occurredOn);
      expect(after.capture.createdAt).toBe(beforeDetail.capture.createdAt);
      expect(after.capture.provenanceId).toBe(beforeDetail.capture.provenanceId);

      // The placeholder link stays, superseded, with its own reason.
      const superseded = after.links.find((link) => link.kind === "TEMPORARY_PARCEL");
      expect(superseded?.live).toBe(false);
      expect(after.links.filter((link) => link.live).length).toBe(1);
      expect(after.links.find((link) => link.live)?.supersedesLinkId).toBe(superseded?.linkId);
    });

    it("keeps the capture regime it was given", async () => {
      const regime = await db.migrator.execute<{ regime: string }>(sql`
        select p.regime::text as regime
          from app.field_loose_capture c
          join app.provenance_record p on p.id = c.provenance_id
         where c.id = ${FULL_CAPTURE} and c.tenant_id = ${w.tenantA.id}
      `);
      expect(regime.rows[0]?.regime).toBe("DEMO_SIMULATION");
    });
  });

  it("completes nothing it was not asked to complete", async () => {
    /*
     * The tempting version of the previous test's code is the one that "finishes" the parcel:
     * an instance submitted, a visit created, coverage moved. A link says where an interview
     * belongs. It says nothing about anybody having been sent there.
     */
    const instances = await db.migrator.execute(sql`
      select status::text as status from app.survey_instance
       where tenant_id = ${w.tenantA.id} and loose_capture_id = ${DRAFT_CAPTURE}
    `);
    expect(instances.rows.length).toBe(0);
    expect(await count("app.field_visit")).toBe(0);
    expect(await count("app.field_assignment")).toBe(0);
    expect(await count("app.parcel")).toBe(parcelsBefore);
  });

  it("leaves a receipt of its own kind", async () => {
    const receipts = await db.migrator.execute<{ command_type: string }>(
      sql`select command_type::text as command_type from app.field_sync_receipt
           where tenant_id = ${w.tenantA.id} and entity_id = ${DRAFT_CAPTURE}
             and command_type::text = 'temporary.link'`,
    );
    expect(receipts.rows.length).toBe(1);
  });
});

/**
 * The role that decides **where** an interview belongs and may not read **what** it says
 * (ADR-052 §4, migración 0078).
 *
 * The failure this guards against is not a denial: before 0078 the row policy on
 * `app.field_loose_capture` admitted *mine, or `field.responses.read`*, so the inbox would have
 * been **empty** for this role — a plausible, entirely false reading of a queue that is not empty.
 * So the two halves are asserted together: the folios are visible, and the answers are refused by
 * the database rather than trimmed by the read model.
 */
describe("coordinación de campo y cartografía places an interview without reading it", () => {
  it("sees every folio in the queue", async () => {
    /*
     * Compared against what the coordinator sees rather than against a literal: the claim is *the
     * same folios*, which is what makes the next test's zero a refusal rather than an empty queue.
     * A literal would also have to be edited by every test that adds a folio, which is how a
     * hardcoded total quietly becomes the thing under test.
     */
    const captures = await listLooseCaptures(db.runtime, await contextFor(cartography));
    const asCoordinator = await listLooseCaptures(db.runtime, await contextFor(coordinator));
    expect(captures.length).toBe(asCoordinator.length);
    expect(captures.length).toBeGreaterThan(0);
    expect(captures.map((capture) => capture.folio).every((folio) => folio.length > 0)).toBe(true);
  });

  it("is told the answers are not included, and never shown a zero instead", async () => {
    const asCoordinator = await listLooseCaptures(db.runtime, await contextFor(coordinator));
    const withAnswers = asCoordinator.find((capture) => (capture.answerCount ?? 0) > 0);
    expect(withAnswers?.answerCount).toBe(2);

    const asCartography = await listLooseCaptures(db.runtime, await contextFor(cartography));
    const same = asCartography.find((capture) => capture.captureId === withAnswers?.captureId);
    // Not 0. A zero would read as *this interview is empty*, which is false.
    expect(same?.answerCount).toBeNull();
    expect(asCartography.every((capture) => capture.answerCount === null)).toBe(true);
  });

  it("opens the detail with the folio, the history and no answers", async () => {
    const detail = await loadLooseCaptureDetail(
      db.runtime,
      await contextFor(cartography),
      ROAD_CAPTURE,
    );
    expect(detail.capture.folio.length).toBeGreaterThan(0);
    expect(detail.answersWithheld).toBe(true);
    expect(Object.keys(detail.answers)).toHaveLength(0);
    // The questionnaire is the form, not anybody's answers, and stays readable (SECURITY §10b).
    expect(detail.questions.length).toBeGreaterThan(0);

    const asCoordinator = await loadLooseCaptureDetail(
      db.runtime,
      await contextFor(coordinator),
      ROAD_CAPTURE,
    );
    expect(asCoordinator.answersWithheld).toBe(false);
    expect(Object.keys(asCoordinator.answers).length).toBeGreaterThan(0);
  });

  /**
   * The negative control, below the read model.
   *
   * `app.survey_answer` was deliberately left alone by 0078, so the restriction is the row policy
   * and not a branch in TypeScript: the same transaction that can read the capture cannot read a
   * single answer of it, whatever query is issued.
   */
  it("cannot read an answer even with the query written by hand", async () => {
    const ctx = await contextFor(cartography);
    const seen = await withFieldContext(db.runtime, ctx, async (tx) => {
      const captures = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from app.field_loose_capture
      `);
      const answers = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from app.survey_answer
      `);
      return {
        captures: Number(captures.rows[0]?.n ?? 0),
        answers: Number(answers.rows[0]?.n ?? 0),
      };
    });
    expect(seen.captures).toBe(
      (await listLooseCaptures(db.runtime, await contextFor(coordinator))).length,
    );
    expect(seen.answers).toBe(0);

    const asCoordinator = await withFieldContext(
      db.runtime,
      await contextFor(coordinator),
      async (tx) => {
        const answers = await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from app.survey_answer
        `);
        return Number(answers.rows[0]?.n ?? 0);
      },
    );
    expect(asCoordinator).toBeGreaterThan(0);
  });

  it("places the interview it can see", async () => {
    // Its own capture, so the assertion is about this role and not about what an earlier test in
    // this file left placed.
    const captureId = "018f5d3b-7c2e-7f44-9d15-6b7c8d9e0f09";
    await submitCapture(captureId);
    const outcome = await linkLooseCapture(db.runtime, await contextFor(cartography), {
      captureId,
      link: {
        linkKind: "PARCEL",
        parcelId: parcelX,
        isPrimary: true,
        reason: "La cartografía de la entrega sitúa esta entrevista en el predio PRED-X-001.",
      },
    });
    expect(outcome.ok).toBe(true);
  });

  it("is refused the inbox when it holds neither key", async () => {
    // A technician reaches their own capture through the device's sync handler, not through this
    // screen: `field.capture` deliberately does not open the queue (ADR-052 §4).
    await expect(listLooseCaptures(db.runtime, await contextFor(technician))).rejects.toThrow();
  });
});
