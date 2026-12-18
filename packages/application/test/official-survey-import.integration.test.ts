import { authoredDefinitionSchema, PermissionDenied, type SessionUser } from "@eia/domain";
import {
  createProject,
  createProjectMembership,
  createTenantMembership,
  createUser,
  getTestDatabase,
  resetDatabase,
  seedTwoTenantWorld,
  setTenantCapability,
  type TwoTenantWorld,
} from "@eia/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applyOfficialSurveyImport,
  buildRequestContext,
  createSurveyTemplate,
  createSurveyDraft,
  loadSurveyAuthoring,
  planOfficialSurveyClarifications,
  planOfficialSurveyImport,
  publishSurveyVersion,
  saveSurveyDefinition,
  type OfficialSurveyImportResult,
} from "../src/index";
import { buildOfficialSurveyDefinition } from "../src/field/official-survey-definition";
import {
  syntheticOfficialDelivery,
  syntheticOfficialDocument,
} from "./fixtures/synthetic-official-delivery";

/**
 * Loading the three delivered sheets, against a real database (ADR-048).
 *
 * The unit tests beside this one prove the arithmetic that turns a printed sheet into a
 * questionnaire. This file proves the **operation**: what is written, what is refused, and what is
 * left behind when a run cannot be completed — which is where every one of the four defects the
 * December audit found actually lived.
 *
 * Each scenario gets its own project, so the order the file runs in decides nothing. The delivery
 * is `syntheticOfficialDelivery`, which is explicitly not the consultancy's file and says so; the
 * real specification is read in an isolated environment and never in CI.
 */
const db = getTestDatabase();
let w: TwoTenantWorld;
let coordinator: { id: string; email: string; tenantMembershipId: string };
let dataManager: { id: string; email: string; tenantMembershipId: string };
let technician: { id: string; email: string; tenantMembershipId: string };

const CAPABILITIES = ["core.projects", "gis.maps", "gis.parcels", "field.surveys"] as const;
const KEY_AFECTACIONES = "levantamiento_areas_afectadas";
const KEY_SOCIO = "encuesta_socioeconomica";
const KEY_PRECIO = "precio_comercial_predios";
const KEY_SERVICIOS = "servicios_ecosistemicos";

/** Somebody else's questionnaire: two questions, none of them the delivery's. */
const OTHER_DEFINITION = {
  questions: [
    {
      code: "pregunta_propia_1",
      ordinal: 0,
      type: "SHORT_TEXT" as const,
      prompt: "Pregunta escrita a mano por el equipo",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL" as const,
      section: "Sección propia",
      options: [],
      translations: {},
    },
    {
      code: "pregunta_propia_2",
      ordinal: 1,
      type: "SHORT_TEXT" as const,
      prompt: "Segunda pregunta escrita a mano",
      helpText: null,
      required: false,
      sensitivity: "NON_PERSONAL" as const,
      section: "Sección propia",
      options: [],
      translations: {},
    },
  ],
};

async function contextFor(
  user: { id: string; email: string },
  project: { slug: string },
): Promise<Awaited<ReturnType<typeof buildRequestContext>>> {
  const sessionUser: SessionUser = {
    subject: user.id,
    email: user.email,
    name: null,
    emailVerified: true,
  };
  return buildRequestContext(db.runtime, {
    sessionUser,
    tenantSlug: w.tenantA.slug,
    projectSlug: project.slug,
  });
}

/** A project of tenant A with the three people on it, and nothing in it. */
async function freshProject(label: string): Promise<{ id: string; slug: string }> {
  const project = await createProject(db.migrator, { tenantId: w.tenantA.id, slug: label });
  for (const [person, role] of [
    [coordinator, "COORDINATOR"],
    [dataManager, "PROJECT_DATA_MANAGER"],
    [technician, "FIELD_TECHNICIAN"],
  ] as const) {
    await createProjectMembership(db.migrator, {
      tenantId: w.tenantA.id,
      projectId: project.id,
      tenantMembershipId: person.tenantMembershipId,
      role,
    });
  }
  return project;
}

/** Template keys with each version's label and status — the whole of what a campaign can pick. */
function describeSelector(view: { templates: ReadonlyArray<unknown> }): string {
  return (
    view.templates as ReadonlyArray<{
      key: string;
      versions: ReadonlyArray<{ versionLabel: string; status: string }>;
    }>
  )
    .map(
      (template) =>
        `${template.key}:${template.versions
          .map((version) => `${version.versionLabel}/${version.status}`)
          .sort()
          .join(",")}`,
    )
    .sort()
    .join(" | ");
}

async function selectorOf(project: { slug: string }): Promise<string> {
  return describeSelector(
    await loadSurveyAuthoring(db.runtime, await contextFor(coordinator, project)),
  );
}

function outcomes(result: OfficialSurveyImportResult): Record<string, string> {
  return Object.fromEntries(result.instruments.map((i) => [i.templateKey, i.outcome]));
}

/** A questionnaire of this key, published, that is **not** the delivery's. */
async function publishSomethingElse(project: { slug: string }, key: string): Promise<string> {
  const ctx = await contextFor(coordinator, project);
  const created = await createSurveyTemplate(db.runtime, ctx, {
    key,
    name: "Cuestionario anterior del equipo",
    description: null,
  });
  await saveSurveyDefinition(db.runtime, ctx, {
    versionId: created.versionId,
    definition: OTHER_DEFINITION as never,
  });
  await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });
  return created.templateId;
}

beforeAll(async () => {
  await resetDatabase(db.migrator);
  w = await seedTwoTenantWorld(db.migrator);
  for (const key of CAPABILITIES) {
    await setTenantCapability(db.migrator, {
      tenantId: w.tenantA.id,
      key,
      entitled: true,
      enabled: true,
    });
  }
  const make = async (label: string) => {
    const user = await createUser(db.migrator, label);
    const tenantMembership = await createTenantMembership(db.migrator, {
      tenantId: w.tenantA.id,
      userId: user.id,
      role: "MEMBER",
    });
    return { ...user, tenantMembershipId: tenantMembership.id };
  };
  coordinator = await make("official-coordinator");
  dataManager = await make("official-data-manager");
  technician = await make("official-technician");
});

afterAll(() => db.close());

describe("confirmed corrections are published as a new version", () => {
  it("copies, corrects and publishes the draft while the published source stays byte-for-byte unchanged", async () => {
    const project = await freshProject("official-confirmed-corrections");
    const ctx = await contextFor(coordinator, project);
    const current = buildOfficialSurveyDefinition(syntheticOfficialDocument("ecosystem_services"));
    // The previous contract, spelled out here: uses admitted both choices, the detail had no
    // automatic condition, and impacts offered only positive/negative. There are no responses.
    const previous = authoredDefinitionSchema.parse({
      questions: current.questions.map((question) => {
        if (/^eco_provision_[1-4]_4$/.test(question.code))
          return { ...question, type: "MULTI_CHOICE", helpText: null };
        if (question.code === "eco_changes_detail")
          return { ...question, appliesWhen: null, helpText: null };
        if (question.code === "eco_impacts") {
          const constraints = { ...question.constraints };
          delete constraints["exclusiveOptionCodes"];
          return {
            ...question,
            constraints,
            helpText: null,
            options: question.options.filter((option) => option.code !== "ninguna"),
          };
        }
        return question;
      }),
    });
    const created = await createSurveyTemplate(db.runtime, ctx, {
      key: KEY_SERVICIOS,
      name: "Servicios — ensayo de revisión",
      description: null,
    });
    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: created.versionId,
      definition: previous,
    });
    await publishSurveyVersion(db.runtime, ctx, { versionId: created.versionId });

    const frozenSource = async () => {
      const result = await db.migrator.execute(sql`
        select jsonb_build_object(
          'version', (select to_jsonb(v) from app.survey_version v where v.id = ${created.versionId}),
          'questions', (select jsonb_agg(to_jsonb(q) order by q.ordinal)
            from app.survey_question q where q.version_id = ${created.versionId}),
          'options', (select jsonb_agg(to_jsonb(o) order by q.ordinal, o.ordinal)
            from app.survey_option o join app.survey_question q on q.id = o.question_id
            where q.version_id = ${created.versionId})
        ) as snapshot
      `);
      return JSON.stringify(result.rows[0]);
    };
    const before = await frozenSource();
    const draft = await createSurveyDraft(db.runtime, ctx, {
      templateId: created.templateId,
      copyFromVersionId: created.versionId,
    });
    const copied = await loadSurveyAuthoring(db.runtime, ctx, draft.versionId);
    expect(copied.selected?.status).toBe("DRAFT");
    const plan = planOfficialSurveyClarifications(KEY_SERVICIOS, copied.selected!.definition);
    expect(plan.status).toBe("ready");
    expect(plan.changes).toHaveLength(6);
    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: draft.versionId,
      definition: authoredDefinitionSchema.parse(plan.definition),
    });
    await publishSurveyVersion(db.runtime, ctx, { versionId: draft.versionId });

    expect(await frozenSource()).toBe(before);
    const published = await loadSurveyAuthoring(db.runtime, ctx, draft.versionId);
    expect(published.selected?.status).toBe("PUBLISHED");
    expect(published.selected?.definition.questions).toHaveLength(57);
    expect(
      planOfficialSurveyClarifications(KEY_SERVICIOS, published.selected!.definition).status,
    ).toBe("already_applied");
    expect(await selectorOf(project)).toBe(`${KEY_SERVICIOS}:v1/PUBLISHED,v2/PUBLISHED`);
  });
});

/* ---------------------------------------------------------------------------------------------
 * the path an operator actually takes
 * ------------------------------------------------------------------------------------------ */

describe("1 · the delivery is previewed, approved and published once", () => {
  let project: { id: string; slug: string };

  beforeAll(async () => {
    project = await freshProject("official-happy");
  });

  it("offers one action, and the selector says the three are not here yet", async () => {
    const ctx = await contextFor(coordinator, project);
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(),
      documents: "all",
    });
    expect(outcomes(plan)).toEqual({
      [KEY_AFECTACIONES]: "would_create",
      [KEY_SOCIO]: "would_create",
      [KEY_SERVICIOS]: "would_create",
      [KEY_PRECIO]: "would_create",
    });
    expect(plan.approval?.action).toBe("publish");
    /* 130 en la socioeconomica desde el 18 dic 2026: el par X e Y (−1 + 2) y «Otras (especifique)». */
    expect(plan.instruments.map((i) => i.questions)).toEqual([73, 130, 57, 38]);
    expect(plan.selector.findings.map((f) => f.code).sort()).toEqual([
      "missing",
      "missing",
      "missing",
      "missing",
    ]);
    /* A preview writes nothing. */
    expect(await selectorOf(project)).toBe("");
  });

  it("publishes the three, and the selector then offers exactly those three", async () => {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    const applied = await applyOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
      approvedFingerprint: plan.approval?.fingerprint ?? "",
      newVersion: false,
    });
    expect(applied.instruments.every((i) => i.applied)).toBe(true);
    expect(applied.instruments.map((i) => i.publishedAs)).toEqual(["v1", "v1", "v1", "v1"]);
    /* No finding at all: three questionnaires, one published version each, each asking the
       delivery's questions — which is the claim the count-only selector could not make. */
    expect(applied.selector.findings).toEqual([]);
    expect(await selectorOf(project)).toBe(
      `${KEY_SOCIO}:v1/PUBLISHED | ${KEY_AFECTACIONES}:v1/PUBLISHED | ` +
        `${KEY_PRECIO}:v1/PUBLISHED | ${KEY_SERVICIOS}:v1/PUBLISHED`,
    );
  });

  it("offers nothing the second time, and a stale approval writes nothing", async () => {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const second = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    expect(outcomes(second)).toEqual({
      [KEY_AFECTACIONES]: "already_published",
      [KEY_SOCIO]: "already_published",
      [KEY_SERVICIOS]: "already_published",
      [KEY_PRECIO]: "already_published",
    });
    expect(second.approval).toBeNull();
    expect(second.selector.findings).toEqual([]);

    const before = await selectorOf(project);
    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification,
        documents: "all",
        approvedFingerprint: "0".repeat(64),
        newVersion: false,
      }),
    ).rejects.toThrow(/not the one that was approved/);
    expect(await selectorOf(project)).toBe(before);
  });
});

/* ---------------------------------------------------------------------------------------------
 * the mixed case: two sheets missing and one that differs
 * ------------------------------------------------------------------------------------------ */

/**
 * The audit's second finding, and the one with the worst outcome.
 *
 * A project already holding a *different* `precio_comercial_predios` v1 used to have the other two
 * published and that one skipped — a selector with two new questionnaires and one from before, and
 * a screen that reported a clean selector because it counted versions without reading them.
 */
describe("2 · a conflict on one sheet refuses the whole run", () => {
  let project: { id: string; slug: string };

  beforeAll(async () => {
    project = await freshProject("official-mixed");
    await publishSomethingElse(project, KEY_PRECIO);
  });

  it("names the one that differs, and offers the next-version action for the batch", async () => {
    const ctx = await contextFor(coordinator, project);
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(),
      documents: "all",
    });
    expect(outcomes(plan)).toEqual({
      [KEY_AFECTACIONES]: "would_create",
      [KEY_SOCIO]: "would_create",
      [KEY_SERVICIOS]: "would_create",
      [KEY_PRECIO]: "needs_new_version",
    });
    expect(plan.approval?.action).toBe("publish_next_version");
    expect(plan.selector.findings).toEqual(
      expect.arrayContaining([{ code: "content_differs", templateKey: KEY_PRECIO, label: "v1" }]),
    );
  });

  it("writes nothing at all when the ordinary publication is asked for", async () => {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    const before = await selectorOf(project);

    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification,
        documents: "all",
        approvedFingerprint: plan.approval?.fingerprint ?? "",
        newVersion: false,
      }),
    ).rejects.toThrow(/not the one that was approved/);

    /* Not «two of three were written»: the project is exactly as it was. */
    expect(await selectorOf(project)).toBe(before);
    expect(before).toBe(`${KEY_PRECIO}:v1/PUBLISHED`);
  });

  it("writes all three when the reviewed action is the one that is asked for", async () => {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    const applied = await applyOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
      approvedFingerprint: plan.approval?.fingerprint ?? "",
      newVersion: true,
    });
    expect(applied.instruments.every((i) => i.applied)).toBe(true);
    expect(await selectorOf(project)).toBe(
      `${KEY_SOCIO}:v1/PUBLISHED | ${KEY_AFECTACIONES}:v1/PUBLISHED | ` +
        `${KEY_PRECIO}:v1/PUBLISHED,v2/PUBLISHED | ${KEY_SERVICIOS}:v1/PUBLISHED`,
    );
    /*
     * The old version is still there and still published: a correction is the next version, and
     * the selector says both of the true things about it — a campaign now has a choice to make,
     * and the older of the two does not ask what the delivery asks.
     */
    expect(applied.selector.findings).toEqual([
      { code: "several_published", templateKey: KEY_PRECIO, labels: ["v1", "v2"] },
      { code: "content_differs", templateKey: KEY_PRECIO, label: "v1" },
    ]);
  });
});

/* ---------------------------------------------------------------------------------------------
 * somebody else's draft
 * ------------------------------------------------------------------------------------------ */

/**
 * The audit's first finding: a draft was taken over.
 *
 * The import used to reuse an open draft as its own working version — replacing its questions and
 * publishing it. Whatever was in it became the delivery, under the draft's own provenance, with no
 * record that anything had been displaced.
 */
describe("3 · an open draft is not the importer's to use", () => {
  let project: { id: string; slug: string };
  let draftVersionId: string;

  beforeAll(async () => {
    project = await freshProject("official-draft");
    const templateId = await publishSomethingElse(project, KEY_PRECIO);
    const ctx = await contextFor(coordinator, project);
    const draft = await createSurveyDraft(db.runtime, ctx, {
      templateId,
      copyFromVersionId: null,
    });
    draftVersionId = draft.versionId;
    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: draftVersionId,
      definition: OTHER_DEFINITION as never,
    });
  });

  it("offers no action while the draft is open", async () => {
    const ctx = await contextFor(coordinator, project);
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(),
      documents: "all",
    });
    expect(outcomes(plan)[KEY_PRECIO]).toBe("blocked_by_draft");
    expect(
      plan.instruments.find((i) => i.templateKey === KEY_PRECIO)?.inProject.openDraftLabel,
    ).toBe("v2");
    expect(plan.approval).toBeNull();
    expect(plan.selector.findings).toEqual(
      expect.arrayContaining([{ code: "draft_open", templateKey: KEY_PRECIO, label: "v2" }]),
    );
  });

  it("refuses even when the next version is asked for, and leaves the draft exactly as it was", async () => {
    const ctx = await contextFor(coordinator, project);
    const before = await selectorOf(project);
    const content = await loadSurveyAuthoring(db.runtime, ctx, draftVersionId);

    for (const newVersion of [false, true]) {
      await expect(
        applyOfficialSurveyImport(db.runtime, ctx, {
          specification: syntheticOfficialDelivery(),
          documents: "all",
          approvedFingerprint: "0".repeat(64),
          newVersion,
        }),
      ).rejects.toThrow(/not the one that was approved/);
    }

    expect(await selectorOf(project)).toBe(before);
    const after = await loadSurveyAuthoring(db.runtime, ctx, draftVersionId);
    expect(after.selected?.status).toBe("DRAFT");
    expect(after.selected?.definition).toEqual(content.selected?.definition);
  });

  /**
   * «Repeat it with the draft opened after the preview.»
   *
   * The approval was taken against a project with no draft in it. By the time it is used there is
   * one, so the approval no longer describes this operation — and the refusal arrives before
   * anything is written, rather than the draft being quietly used.
   */
  it("refuses an approval taken before the draft existed", async () => {
    const other = await freshProject("official-draft-after");
    const templateId = await publishSomethingElse(other, KEY_PRECIO);
    const ctx = await contextFor(coordinator, other);
    const specification = syntheticOfficialDelivery();

    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    expect(plan.approval?.action).toBe("publish_next_version");

    const draft = await createSurveyDraft(db.runtime, ctx, { templateId, copyFromVersionId: null });
    await saveSurveyDefinition(db.runtime, ctx, {
      versionId: draft.versionId,
      definition: OTHER_DEFINITION as never,
    });
    const before = await selectorOf(other);

    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification,
        documents: "all",
        approvedFingerprint: plan.approval?.fingerprint ?? "",
        newVersion: true,
      }),
    ).rejects.toThrow(/not the one that was approved/);
    expect(await selectorOf(other)).toBe(before);
  });
});

/* ---------------------------------------------------------------------------------------------
 * what the approval covers
 * ------------------------------------------------------------------------------------------ */

/**
 * The audit's fourth finding: the approval named the definitions and nothing else.
 *
 * A definition's description quotes the first twelve characters of its sheet's hash, so replacing
 * the other fifty-two left the old fingerprint intact — and so did changing the project, because
 * the fingerprint had never been about one.
 */
describe("4 · the approval names this project, this file and this state", () => {
  it("refuses a file whose hash differs only in its last character", async () => {
    const project = await freshProject("official-hash");
    const ctx = await contextFor(coordinator, project);
    const original = "a".repeat(64);
    const tampered = `${original.slice(0, 63)}b`;

    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(original),
      documents: "all",
    });
    /* The delivery fingerprint does not move: the definitions really are identical. */
    const tamperedPlan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(tampered),
      documents: "all",
    });
    expect(tamperedPlan.runFingerprint).toBe(plan.runFingerprint);
    /* The approval does move, which is the whole difference between the two. */
    expect(tamperedPlan.approval?.fingerprint).not.toBe(plan.approval?.fingerprint);

    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification: syntheticOfficialDelivery(tampered),
        documents: "all",
        approvedFingerprint: plan.approval?.fingerprint ?? "",
        newVersion: false,
      }),
    ).rejects.toThrow(/not the one that was approved/);
    expect(await selectorOf(project)).toBe("");
  });

  it("refuses an approval taken against another project", async () => {
    const one = await freshProject("official-project-one");
    const two = await freshProject("official-project-two");
    const specification = syntheticOfficialDelivery();
    const planOne = await planOfficialSurveyImport(db.runtime, await contextFor(coordinator, one), {
      specification,
      documents: "all",
    });
    const planTwo = await planOfficialSurveyImport(db.runtime, await contextFor(coordinator, two), {
      specification,
      documents: "all",
    });
    expect(planOne.approval?.fingerprint).not.toBe(planTwo.approval?.fingerprint);

    await expect(
      applyOfficialSurveyImport(db.runtime, await contextFor(coordinator, two), {
        specification,
        documents: "all",
        approvedFingerprint: planOne.approval?.fingerprint ?? "",
        newVersion: false,
      }),
    ).rejects.toThrow(/not the one that was approved/);
    expect(await selectorOf(two)).toBe("");
  });
});

/* ---------------------------------------------------------------------------------------------
 * one transaction
 * ------------------------------------------------------------------------------------------ */

/**
 * The audit's third finding: an error part-way through left part of the batch written.
 *
 * `createSurveyTemplate`, `saveSurveyDefinition` and `publishSurveyVersion` each opened their own
 * transaction, so three sheets were up to nine commits. The failure is injected here as a trigger
 * on a question of the **second** sheet, which is exactly the shape the audit described.
 */
describe("5 · a failure on the second sheet leaves nothing behind", () => {
  let project: { id: string; slug: string };

  beforeAll(async () => {
    project = await freshProject("official-rollback");
  });

  it("fails, writes nothing, and the retry afterwards is clean", async () => {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });

    /* Created and dropped inside the test, so a failed assertion cannot leave it behind. */
    await db.migrator.execute(sql`
      create or replace function app.test_refuse_second_sheet() returns trigger as $$
      begin
        if new.code = 'c_price_per_m2' then
          raise exception 'injected failure on the second sheet';
        end if;
        return new;
      end;
      $$ language plpgsql;
      create trigger test_refuse_second_sheet before insert on app.survey_question
        for each row execute function app.test_refuse_second_sheet();
    `);
    try {
      await expect(
        applyOfficialSurveyImport(db.runtime, ctx, {
          specification,
          documents: "all",
          approvedFingerprint: plan.approval?.fingerprint ?? "",
          newVersion: false,
        }),
        /*
         * The driver wraps the raise in its own message; what names the injection is the row it
         * refused, which belongs to the second sheet.
         */
      ).rejects.toThrow(/c_price_per_m2/);

      /* Not the first sheet published and the second a draft: nothing. */
      expect(await selectorOf(project)).toBe("");
    } finally {
      /*
       * The function goes too, not only the trigger: an `app` function that does not pin its
       * `search_path` is a finding the security suite raises about the schema, and a fixture that
       * leaves one behind would be failing somebody else's test with its own leftovers.
       */
      await db.migrator.execute(sql`drop trigger test_refuse_second_sheet on app.survey_question`);
      await db.migrator.execute(sql`drop function app.test_refuse_second_sheet()`);
    }

    const retryPlan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    const applied = await applyOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
      approvedFingerprint: retryPlan.approval?.fingerprint ?? "",
      newVersion: false,
    });
    expect(applied.instruments.every((i) => i.applied)).toBe(true);
    expect(applied.selector.findings).toEqual([]);
  });
});

/* ---------------------------------------------------------------------------------------------
 * two people pressing at once
 * ------------------------------------------------------------------------------------------ */

describe("6 · two publications at the same instant", () => {
  it("writes one of them and refuses the other, with one version per instrument", async () => {
    const project = await freshProject("official-race");
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    const request = {
      specification,
      documents: "all" as const,
      approvedFingerprint: plan.approval?.fingerprint ?? "",
      newVersion: false,
    };

    const [first, second] = await Promise.allSettled([
      applyOfficialSurveyImport(db.runtime, ctx, request),
      applyOfficialSurveyImport(db.runtime, await contextFor(coordinator, project), request),
    ]);
    const settled = [first, second];
    expect(settled.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = settled.find((outcome) => outcome.status === "rejected");
    expect(String((rejected as PromiseRejectedResult).reason)).toMatch(
      /not the one that was approved/,
    );

    expect(await selectorOf(project)).toBe(
      `${KEY_SOCIO}:v1/PUBLISHED | ${KEY_AFECTACIONES}:v1/PUBLISHED | ` +
        `${KEY_PRECIO}:v1/PUBLISHED | ${KEY_SERVICIOS}:v1/PUBLISHED`,
    );
  });
});

/* ---------------------------------------------------------------------------------------------
 * who may do which half
 * ------------------------------------------------------------------------------------------ */

describe("7 · previewing is not publishing", () => {
  let project: { id: string; slug: string };

  beforeAll(async () => {
    project = await freshProject("official-roles");
  });

  it("a technician reads nothing of it", async () => {
    await expect(
      planOfficialSurveyImport(db.runtime, await contextFor(technician, project), {
        specification: syntheticOfficialDelivery(),
        documents: "all",
      }),
    ).rejects.toBeInstanceOf(PermissionDenied);
  });

  it("a data manager previews the delivery and cannot publish it", async () => {
    const ctx = await contextFor(dataManager, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    expect(plan.approval?.action).toBe("publish");

    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification,
        documents: "all",
        approvedFingerprint: plan.approval?.fingerprint ?? "",
        newVersion: false,
      }),
    ).rejects.toBeInstanceOf(PermissionDenied);
    expect(await selectorOf(project)).toBe("");
  });

  it("the coordinator publishes what the data manager previewed", async () => {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    const applied = await applyOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
      approvedFingerprint: plan.approval?.fingerprint ?? "",
      newVersion: false,
    });
    expect(applied.instruments.every((i) => i.applied)).toBe(true);
  });
});

/* ---------------------------------------------------------------------------------------------
 * the order the sheets are filled in
 * ------------------------------------------------------------------------------------------ */

/**
 * The order a project offers its instruments in is the delivery's, and the server decides it.
 *
 * Alphabetically the three delivered sheets are *Análisis de precio comercial…*, *Ficha de
 * levantamiento…*, *Servicios ecosistémicos…* — the second sheet first — and inside one parcel's
 * card on *Mi trabajo* there was no order at all, because three sheets of one parcel tie on status,
 * chainage and parcel code alike. `survey_template.delivery_ordinal` (migration 0071) is what the
 * import declares and what every surface now sorts by.
 */
describe("8 · the delivery is offered in the order it is filled in", () => {
  let project: { id: string; slug: string };

  beforeAll(async () => {
    project = await freshProject("official-order");
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    await applyOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
      approvedFingerprint: plan.approval?.fingerprint ?? "",
      newVersion: false,
    });
  });

  it("stores the sheet's place in the delivery, not its place in the alphabet", async () => {
    const rows = await db.migrator.execute(sql`
      select key, delivery_ordinal, name
        from app.survey_template
       where project_id = ${project.id}
       order by coalesce(delivery_ordinal, 32767), name, key
    `);
    expect(
      (rows.rows as unknown as ReadonlyArray<{ key: string; delivery_ordinal: number }>).map(
        (r) => [r.key, Number(r.delivery_ordinal)],
      ),
    ).toEqual([
      [KEY_AFECTACIONES, 1],
      [KEY_SOCIO, 2],
      [KEY_SERVICIOS, 3],
      [KEY_PRECIO, 4],
    ]);
  });

  it("offers them in that order wherever a person chooses one", async () => {
    const view = await loadSurveyAuthoring(db.runtime, await contextFor(coordinator, project));
    expect(view.templates.map((template) => template.key)).toEqual([
      KEY_AFECTACIONES,
      KEY_SOCIO,
      KEY_SERVICIOS,
      KEY_PRECIO,
    ]);
  });

  it("leaves an instrument nobody declared a position for after them, by name", async () => {
    const ctx = await contextFor(coordinator, project);
    /* Written question by question in the editor (ADR-037): it declares no position. */
    await createSurveyTemplate(db.runtime, ctx, {
      key: "aa_primera_alfabeticamente",
      name: "AAA — un instrumento escrito a mano",
      description: null,
    });
    const view = await loadSurveyAuthoring(db.runtime, ctx);
    /* First by name, and still last: an undeclared position is not «the first one». */
    expect(view.templates.map((template) => template.key)).toEqual([
      KEY_AFECTACIONES,
      KEY_SOCIO,
      KEY_SERVICIOS,
      KEY_PRECIO,
      "aa_primera_alfabeticamente",
    ]);
  });

  it("refuses two instruments of one project in the same place", async () => {
    await expect(
      db.migrator.execute(sql`
        update app.survey_template set delivery_ordinal = 1
         where project_id = ${project.id} and key = ${KEY_SERVICIOS}
      `),
      /* The driver wraps the violation; what it refused is the statement above. */
    ).rejects.toThrow(/Failed query/);
  });
});

describe("9 · a project loaded before a position could be declared", () => {
  let project: { id: string; slug: string };

  /** The positions this project's instruments carry, by key, as the database holds them. */
  async function ordinals(): Promise<Record<string, number | null>> {
    const rows = await db.migrator.execute(sql`
      select key, delivery_ordinal from app.survey_template where project_id = ${project.id}
    `);
    return Object.fromEntries(
      (rows.rows as unknown as ReadonlyArray<{ key: string; delivery_ordinal: number | null }>).map(
        (row) => [row.key, row.delivery_ordinal === null ? null : Number(row.delivery_ordinal)],
      ),
    );
  }

  async function previewAndApply(): Promise<OfficialSurveyImportResult> {
    const ctx = await contextFor(coordinator, project);
    const specification = syntheticOfficialDelivery();
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
    });
    return applyOfficialSurveyImport(db.runtime, ctx, {
      specification,
      documents: "all",
      approvedFingerprint: plan.approval?.fingerprint ?? "",
      newVersion: plan.approval?.action === "publish_next_version",
    });
  }

  beforeAll(async () => {
    project = await freshProject("official-order-completion");
    await previewAndApply();
    /*
     * What a project loaded by the previous version of this code looks like: the three
     * questionnaires, published and identical to the delivery, and no position on any of them.
     * The column arrived nullable (migration 0071), so this is the state of every project loaded
     * before it — not a state this product can produce today.
     */
    await db.migrator.execute(sql`
      update app.survey_template set delivery_ordinal = null where project_id = ${project.id}
    `);
  });

  it("offers to declare the order, and offers no ordinary publication", async () => {
    const ctx = await contextFor(coordinator, project);
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(),
      documents: "all",
    });
    /* Every instrument is already here, identical: there is nothing to publish and it says so. */
    expect(outcomes(plan)).toEqual({
      [KEY_AFECTACIONES]: "already_published",
      [KEY_SOCIO]: "already_published",
      [KEY_SERVICIOS]: "already_published",
      [KEY_PRECIO]: "already_published",
    });
    expect(plan.approval?.action).toBe("complete_order");
  });

  it("declares the three positions and writes nothing else", async () => {
    const before = await selectorOf(project);
    const result = await previewAndApply();

    expect(await ordinals()).toEqual({
      [KEY_AFECTACIONES]: 1,
      [KEY_SOCIO]: 2,
      [KEY_SERVICIOS]: 3,
      [KEY_PRECIO]: 4,
    });
    /* No version was created, none was published, and no label moved. */
    expect(await selectorOf(project)).toBe(before);
    expect(result.instruments.every((instrument) => !instrument.applied)).toBe(true);
    expect(
      Object.fromEntries(
        result.instruments.map((i) => [i.templateKey, i.deliveryOrdinalCompleted]),
      ),
    ).toEqual({
      [KEY_AFECTACIONES]: 1,
      [KEY_SOCIO]: 2,
      [KEY_SERVICIOS]: 3,
      [KEY_PRECIO]: 4,
    });
  });

  it("then offers nothing at all, and a repeat changes nothing", async () => {
    const ctx = await contextFor(coordinator, project);
    const plan = await planOfficialSurveyImport(db.runtime, ctx, {
      specification: syntheticOfficialDelivery(),
      documents: "all",
    });
    /* The delivery is here, identical, and in its declared order: there is nothing left to do. */
    expect(plan.approval).toBeNull();
    const before = await ordinals();
    /* And an apply that nobody can legitimately reach is refused rather than repeating itself. */
    await expect(
      applyOfficialSurveyImport(db.runtime, ctx, {
        specification: syntheticOfficialDelivery(),
        documents: "all",
        approvedFingerprint: "",
        newVersion: false,
      }),
    ).rejects.toThrow(/not the one that was approved/);
    expect(await ordinals()).toEqual(before);
  });

  it("never takes a position another instrument of the project already holds", async () => {
    const ctx = await contextFor(coordinator, project);
    /* Somebody's own questionnaire, sitting where the delivery's first sheet belongs. */
    await db.migrator.execute(sql`
      update app.survey_template set delivery_ordinal = null
       where project_id = ${project.id} and key = ${KEY_AFECTACIONES}
    `);
    const mine = await createSurveyTemplate(db.runtime, ctx, {
      key: "escrita_a_mano_en_primera_posicion",
      name: "Cuestionario del equipo",
      description: null,
      deliveryOrdinal: 1,
    });
    expect(mine.templateId).toBeTruthy();

    const result = await previewAndApply();
    /*
     * The import does not move anybody out of the way, and does not fail the run either: the
     * position stays undeclared, the sheet sorts last, and two instruments claiming to be first
     * is a finding for whoever loaded them rather than a decision this code may take.
     */
    expect((await ordinals())[KEY_AFECTACIONES]).toBeNull();
    expect(
      result.instruments.find((i) => i.templateKey === KEY_AFECTACIONES)?.deliveryOrdinalCompleted,
    ).toBeNull();
    expect(await ordinals()).toMatchObject({ [KEY_SERVICIOS]: 3, [KEY_PRECIO]: 4 });
  });
});
