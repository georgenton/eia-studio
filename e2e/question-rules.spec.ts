import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";

import type { Locator, Page, TestInfo } from "@playwright/test";

import { expect, signIn, test } from "./fixtures";

const run = promisify(execFile);

interface RulesFixture {
  tenantSlug: string;
  projectSlug: string;
  technicianEmail: string;
  parcelCode: string;
  assignments: Array<{ templateKey: string; assignmentId: string; versionLabel: string }>;
}

function question(page: Page, code: string): Locator {
  return page.locator(`[data-question="${code}"]`);
}

/** Click the visible label: its mobile touch target includes, and may cover, the small input. */
async function choose(host: Locator, label: string): Promise<void> {
  await host
    .locator("label")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .click();
}

async function saveAndReload(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Guardar borrador", exact: true }).click();
  await expect(page.getByText("Borrador guardado.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("survey-instrument")).toBeVisible();
}

/** The actual mobile viewport, scrolled to the requested controls; no DOM or image alteration. */
async function capture(page: Page, info: TestInfo, code: string, name: string): Promise<void> {
  const host = question(page, code);
  await host.evaluate((element) => {
    window.scrollTo({
      top: window.scrollY + element.getBoundingClientRect().top - 100,
      behavior: "instant",
    });
  });
  await expect(host).toBeInViewport();
  await page.screenshot({ path: info.outputPath(name), fullPage: false });
}

test("the four requested rules work and persist in the real mobile web form", async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const { stdout } = await run(
    "pnpm",
    ["--filter", "@eia/application", "exec", "tsx", "test/fixtures/e2e-question-rules-fixture.ts"],
    { cwd: process.cwd(), env: process.env, timeout: 90_000 },
  );
  const fixture = JSON.parse(stdout.trim().split("\n").at(-1) ?? "null") as RulesFixture;
  /* However many sheets the delivery carries, not a literal: it was three until 17 Dec 2026. */
  const fichas = fixture.assignments.length;
  expect(fichas).toBeGreaterThanOrEqual(3);
  const field = `/t/${fixture.tenantSlug}/p/${fixture.projectSlug}/field`;

  // A new synthetic identity, ordinary login and ordinary technician permissions. No auth mocks
  // or stored sessions from the shared demo campaign, and no screenshot of the credential form.
  await signIn(page, { email: fixture.technicianEmail });
  await page.goto(field);
  await expect(page.getByTestId("my-work-parcel")).toHaveCount(1);
  await expect(page.getByTestId("my-work-ficha")).toHaveCount(fichas);
  await expect(page.getByTestId("my-work-parcel")).toContainText(fixture.parcelCode);

  async function open(templateKey: string) {
    const assignment = fixture.assignments.find((entry) => entry.templateKey === templateKey);
    expect(assignment, `fixture lacks ${templateKey}`).toBeDefined();
    await page.goto(field);
    await page.locator(`a[href="${field}/assignments/${assignment!.assignmentId}"]`).click();
    await page.getByRole("button", { name: "Iniciar visita", exact: true }).click();
    await expect(page.getByTestId("survey-instrument")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("survey-instrument")).toContainText(assignment!.versionLabel);
  }

  await open("servicios_ecosistemicos");
  for (const row of [1, 2, 3, 4]) {
    const use = question(page, `eco_provision_${row}_4`);
    await expect(use.getByRole("radio")).toHaveCount(2);
    await expect(use.getByRole("checkbox")).toHaveCount(0);
    await choose(use, "Individual");
    await expect(use.getByRole("radio", { name: "Individual", exact: true })).toBeChecked();
    await choose(use, "Colectivo");
    await expect(use.getByRole("radio", { name: "Colectivo", exact: true })).toBeChecked();
    await expect(use.getByRole("radio", { name: "Individual", exact: true })).not.toBeChecked();
  }

  const changes = question(page, "eco_changes");
  const detail = question(page, "eco_changes_detail").getByRole("textbox");
  const retainedText = "Texto sintético de ensayo: se conserva al cambiar la respuesta.";
  await choose(changes, "Sí");
  await detail.fill(retainedText);
  await choose(changes, "No");
  await expect(detail).toBeDisabled();
  await expect(detail).toHaveValue(retainedText);
  await choose(changes, "Sí");
  await expect(detail).toBeEnabled();
  await expect(detail).toHaveValue(retainedText);
  await choose(changes, "No");

  const impacts = question(page, "eco_impacts");
  await choose(impacts, "Positivos");
  await choose(impacts, "Negativos");
  await expect(impacts.getByRole("checkbox", { name: "Positivos", exact: true })).toBeChecked();
  await expect(impacts.getByRole("checkbox", { name: "Negativos", exact: true })).toBeChecked();
  await choose(impacts, "Ninguna");
  await expect(impacts.getByRole("checkbox", { name: "Ninguna", exact: true })).toBeChecked();
  await expect(impacts.getByRole("checkbox", { name: "Positivos", exact: true })).not.toBeChecked();
  await expect(impacts.getByRole("checkbox", { name: "Negativos", exact: true })).not.toBeChecked();
  await choose(impacts, "Positivos");
  await expect(impacts.getByRole("checkbox", { name: "Ninguna", exact: true })).not.toBeChecked();
  await choose(impacts, "Ninguna");

  await saveAndReload(page);
  for (const row of [1, 2, 3, 4]) {
    const use = question(page, `eco_provision_${row}_4`);
    await expect(use.getByRole("radio", { name: "Colectivo", exact: true })).toBeChecked();
    await expect(use.getByRole("radio", { name: "Individual", exact: true })).not.toBeChecked();
  }
  await expect(changes.getByRole("radio", { name: "No", exact: true })).toBeChecked();
  await expect(detail).toBeDisabled();
  await expect(detail).toHaveValue(retainedText);
  await expect(impacts.getByRole("checkbox", { name: "Ninguna", exact: true })).toBeChecked();
  await expect(impacts.locator("input:checked")).toHaveCount(1);
  await capture(page, info, "eco_provision_1_4", "alexis-01-uso.png");
  await capture(page, info, "eco_changes", "alexis-04-no-cuales.png");
  await capture(page, info, "eco_impacts", "alexis-05-ninguna.png");

  for (const sheet of [
    { key: "levantamiento_areas_afectadas", prefix: "a", screenshot: "alexis-02-abs-areas.png" },
    { key: "precio_comercial_predios", prefix: "c", screenshot: "alexis-03-abs-precio.png" },
  ]) {
    await open(sheet.key);
    const initial = question(page, `${sheet.prefix}_parcel_side_initial`);
    const final = question(page, `${sheet.prefix}_parcel_side_final`);
    await expect(initial.locator("legend")).toHaveText("LADO: DER/IZQ · ABS I");
    await expect(final.locator("legend")).toHaveText("LADO: DER/IZQ · ABS F");
    await choose(initial, "DER");
    await choose(final, "IZQ");
    await choose(initial, "IZQ");
    await expect(final.getByRole("radio", { name: "IZQ", exact: true })).toBeChecked();
    await choose(initial, "DER");
    await saveAndReload(page);
    await expect(initial.getByRole("radio", { name: "DER", exact: true })).toBeChecked();
    await expect(final.getByRole("radio", { name: "IZQ", exact: true })).toBeChecked();
    await capture(page, info, `${sheet.prefix}_parcel_side_initial`, sheet.screenshot);
    await expect(final).toBeInViewport();
  }

  // Written only after all assertions, so a partial set of pictures is never a passing report.
  await writeFile(
    info.outputPath("alexis-metadata.json"),
    JSON.stringify(
      {
        status: "passed",
        scope: "real mobile web form; Chromium emulation, not Android or a deployment",
        source: "syntheticOfficialDelivery; target controls and neutral filler questions",
        environment: "isolated local CI tenant and project; DEMO_SIMULATION",
        revision: process.env.GITHUB_SHA ?? "local-unrecorded",
        runUrl: process.env.GITHUB_RUN_ID
          ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
          : null,
        playwrightProject: info.project.name,
        browser: "chromium",
        viewport: page.viewportSize(),
        technicianRole: "FIELD_TECHNICIAN",
        versions: fixture.assignments.map(({ templateKey, versionLabel }) => ({
          templateKey,
          versionLabel,
        })),
        verified: [
          "Individual/Colectivo single choice on all four rows, persisted",
          "ABS I and ABS F independent in both questionnaires, persisted",
          "No disables ¿Cuáles? and preserves text through Sí/No and draft reload",
          "Ninguna is exclusive; Positivos and Negativos can coexist; persisted",
        ],
      },
      null,
      2,
    ),
  );
});
