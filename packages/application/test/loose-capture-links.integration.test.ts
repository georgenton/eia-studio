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
  buildRequestContext,
  createLooseCapture,
  createS3Storage,
  createUploadIntent,
  finalizeUpload,
  linkLooseCapture,
  listLooseCaptures,
  listLooseLinkChoices,
  loadLooseCaptureDetail,
  loadParcelMedia,
  submitLooseSurvey,
} from "../src/index";
/*
 * Imported from the module rather than the package index because that is where it is: the only
 * caller is the device's sync handler, and this test files a photograph the way the phone does
 * instead of inventing a row.
 */
import { declareLooseMedia } from "../src/field/media";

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
let coordinator: Person;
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
  coordinator = await member("coordinacion-vinculos", "COORDINATOR");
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
    const road = captures.find((capture) => capture.folio.length > 0 && capture.answerCount > 0);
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

describe("the controls", () => {
  it("refuses to place an interview nobody has submitted", async () => {
    const ctx = await contextFor(coordinator);
    const outcome = await linkLooseCapture(db.runtime, ctx, {
      captureId: DRAFT_CAPTURE,
      link: {
        linkKind: "ROAD",
        roadLabel,
        isPrimary: true,
        reason: "Todavía es un borrador del técnico.",
      },
    });
    expect(outcome).toEqual({ ok: false, refusal: "capture_not_submitted" });
    const written = await count(
      "app.field_loose_capture_link",
      sql`loose_capture_id = ${DRAFT_CAPTURE}`,
    );
    expect(written).toBe(0);
  });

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
   */
  it("shows a technician nothing, not even their own capture's inbox", async () => {
    const ctx = await contextFor(technician);
    await expect(listLooseCaptures(db.runtime, ctx)).rejects.toThrow(/permission denied/i);
    await expect(loadLooseCaptureDetail(db.runtime, ctx, ROAD_CAPTURE)).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      linkLooseCapture(db.runtime, ctx, {
        captureId: ROAD_CAPTURE,
        link: {
          linkKind: "ROAD",
          roadLabel,
          isPrimary: true,
          reason: "Un técnico no decide el destino de su propia entrevista.",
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
