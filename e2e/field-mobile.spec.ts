import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";

import { expect, PARCEL_CODE_PATTERN, PROJECT, TENANT, test } from "./fixtures";

/**
 * The technician surface on the device it was designed for: accessibility, the refused-location
 * path, and the mobile screenshots.
 *
 * The location tests are the ones worth reading. A technician who declines the browser prompt, or
 * whose device simply cannot get a fix under a canopy, must still be able to do the work — and
 * the record must say *why* there is no coordinate rather than showing a plausible one. Nothing in
 * this suite ever asserts a real position: the granted case uses the fixture's synthetic point on
 * the reconstructed corridor.
 *
 * ## Why every test opens its own sheet
 *
 * A row that reads *Iniciar visita* proves a link exists, not that a questionnaire opened: the
 * form is mounted **after** the visit starts, so a scan taken straight after the click could have
 * been a scan of a page with no questions on it. `openSheet` therefore ends by requiring the
 * instrument header, an enabled control and both actions enabled — and every test calls it rather
 * than inheriting a page another test left behind. Each one runs alone, and in any order.
 */
const FIELD = `/t/${TENANT}/p/${PROJECT}/field`;
const OUT = "docs/screenshots/slice-3";
const BLOCKING = new Set(["serious", "critical"]);

async function scan(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const blocking = results.violations.filter((v) => BLOCKING.has(v.impact ?? ""));
  const report = blocking.map(
    (v) =>
      `${v.impact}: ${v.id} — ${v.help} (${v.nodes.length} node(s))\n    ${v.nodes[0]?.target.join(" ")}`,
  );
  expect(blocking, `axe violations:\n  ${report.join("\n  ")}`).toEqual([]);
}

/** Every control a technician could type into or choose from, inside the questionnaire. */
function controls(page: Page): Locator {
  return page.getByRole("main").locator("input:not([type=hidden]), textarea, select");
}

/**
 * Open one of this technician's sheets and leave a visit open on it, with the form usable.
 *
 * `fresh` picks a sheet **nobody has started**, which is what a new location prompt requires: the
 * outcome is recorded on the visit, so an assignment that already has one never asks again. It is
 * the one thing in this file that consumes seeded state — one assignment per run — and when the
 * pool is empty it **fails and says so** rather than skipping, because a location test that
 * quietly stops running is a location test nobody is running.
 *
 * Without it the helper prefers a sheet already in progress, so the ordinary tests leave the fresh
 * ones for the denial test instead of competing for them.
 */
async function openSheet(
  page: Page,
  { fresh = false, avoidDenied = false }: { fresh?: boolean; avoidDenied?: boolean } = {},
): Promise<string> {
  await page.goto(FIELD);
  await expect(page.getByRole("heading", { name: "Mi trabajo", level: 1 })).toBeVisible();

  const wanted = fresh ? /Iniciar visita/ : /Continuar|Iniciar visita/;
  const cards = page.getByTestId("my-work-parcel").filter({ hasText: wanted });
  await expect(
    cards.first(),
    fresh
      ? "this run needs a sheet nobody has started yet, to provoke a new location prompt; " +
          "the seeded campaign has none left — re-seed the e2e database"
      : "this technician has no sheet with work left on it",
  ).toBeVisible();

  /*
   * Candidates in a stable order, and `avoidDenied` walks them.
   *
   * The denial test starts a visit on a fresh sheet, so the sheet most recently *in progress* is
   * the denied one — and a capture of «an assignment with its questionnaire» taken from it was
   * byte-identical to the capture of the refusal, under a name that said otherwise. That is the
   * same defect this file was rewritten to remove between 02 and 03.
   */
  const total = await cards.count();
  for (let index = 0; index < total; index += 1) {
    const card = cards.nth(index);
    const code = (await card.getByRole("heading", { level: 2 }).innerText()).trim();
    expect(code).toMatch(PARCEL_CODE_PATTERN);

    const rows = card.getByTestId("my-work-ficha").filter({ hasText: wanted });
    const rowCount = await rows.count();
    for (let row = 0; row < rowCount; row += 1) {
      await rows.nth(row).click();
      await expect(page).toHaveURL(/\/field\/assignments\//);

      const start = page.getByRole("button", { name: "Iniciar visita" });
      if ((await start.count()) > 0) await start.click();

      await expect(page.getByTestId("survey-instrument")).toBeVisible({ timeout: 20_000 });
      const denied = await page
        .getByRole("main")
        .getByText("Permiso de ubicación denegado")
        .count();
      if (avoidDenied && denied > 0) {
        await page.goto(FIELD);
        continue;
      }

      /* The questionnaire is here, and it can actually be filled in and sent. */
      await expect(controls(page).first()).toBeEnabled();
      await expect(page.getByRole("button", { name: "Guardar borrador" })).toBeEnabled();
      await expect(page.getByTestId("survey-submit")).toBeEnabled();
      return code;
    }
    await page.goto(FIELD);
  }
  throw new Error(
    avoidDenied
      ? "every open sheet of this technician recorded a refused location; 02 would have been a " +
          "second picture of 04"
      : "no sheet of this technician could be opened with a usable questionnaire",
  );
}

/** A sheet this technician already sent. Seeded, so no test depends on another one having run. */
async function openSubmittedSheet(page: Page): Promise<void> {
  await page.goto(FIELD);
  const done = page.getByRole("link").filter({ hasText: "Ver ficha enviada" }).first();
  await expect(
    done,
    "the seeded campaign holds no submitted sheet for this technician",
  ).toBeVisible();
  await done.click();
  await expect(page).toHaveURL(/\/field\/assignments\//);
}

test.describe("FieldFlow · the technician's device", () => {
  test("My Work passes the accessibility scan", async ({ page }) => {
    await page.goto(FIELD);
    await expect(page.getByRole("heading", { name: "Mi trabajo", level: 1 })).toBeVisible();
    await scan(page);
  });

  test("an assignment with its questionnaire passes the accessibility scan", async ({ page }) => {
    await openSheet(page);
    await scan(page);
  });

  test("a submitted response — read-only — passes the accessibility scan", async ({ page }) => {
    await openSubmittedSheet(page);
    const main = page.getByRole("main");
    await expect(main.getByText(/fue enviada y no se edita/)).toBeVisible();
    /* Read-only means the actions are *absent*, not merely greyed: a disabled «Enviar ficha» on a
       sheet that was already sent is still an invitation to press it. */
    await expect(page.getByTestId("survey-submit")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Guardar borrador" })).toHaveCount(0);
    for (const control of await controls(page).all()) await expect(control).toBeDisabled();
    await scan(page);
  });

  test("a visit left without saving a draft is still the same visit when it is reopened", async ({
    page,
  }) => {
    const code = await openSheet(page);
    const url = page.url();

    /*
     * Away without pressing anything, and back. Navigating rather than clicking a link is the
     * point: while a visit is open and unsent there **is** no «Volver a mi trabajo» — the footer
     * holds the two actions instead — so leaving is what a technician's back gesture does.
     */
    await page.goto(FIELD);
    await expect(page.getByRole("heading", { name: "Mi trabajo", level: 1 })).toBeVisible();
    await page.goto(url);

    /* The visit is open and nobody is asked to start a second one on the same assignment. */
    await expect(page.getByRole("heading", { level: 1 })).toContainText(code);
    await expect(page.getByRole("button", { name: "Iniciar visita" })).toHaveCount(0);
    await expect(page.getByTestId("survey-instrument")).toBeVisible();
    await expect(page.getByTestId("survey-submit")).toBeEnabled();
  });

  test("a refused location is recorded as refused, and the visit continues", async ({
    page,
    context,
  }) => {
    // Take the permission away for this test only: the project grants it, so this is the
    // technician pressing "Block" — not a misconfigured fixture.
    await context.clearPermissions();
    try {
      await openSheet(page, { fresh: true });

      const main = page.getByRole("main");
      // The outcome is named in the visit block, in the technician's language.
      await expect(main.getByText("Permiso de ubicación denegado")).toBeVisible({
        timeout: 20_000,
      });
      await expect(main).not.toContainText("Ubicación capturada");
      // And the work is not blocked by it — `openSheet` has already required the form to be
      // usable, so what is left to say is that the refusal did not disable it.
      await expect(page.getByRole("button", { name: "Guardar borrador" })).toBeEnabled();

      await scan(page);
      await page.screenshot({ path: `${OUT}/04-location-denied.png`, fullPage: true });
    } finally {
      await context.grantPermissions(["geolocation"]);
    }
  });

  test("mobile screenshots", async ({ page }) => {
    await page.goto(FIELD);
    await expect(page.getByRole("heading", { name: "Mi trabajo", level: 1 })).toBeVisible();
    /*
     * 01 has to show what the card is *for*: a predio whose sheets are **inside** it, each with its
     * own state (ADR-046). A list of cards holding one sheet each is a picture of the list and no
     * evidence of the grouping, so this asserts that at least one card holds more than one.
     *
     * Not three. Three is what a technician sees on a study where the three delivered sheets are
     * published (ADR-048); this fixture's campaign has **one** questionnaire, so the most it can
     * show is the parcel whose original and whose correction revisit sit in one card. Evidencing
     * three from the product means a campaign with the three official instruments, which is a
     * change to the demonstration fixture and not to this spec.
     */
    const cards = page.getByTestId("my-work-parcel");
    const perCard: number[] = [];
    for (const card of await cards.all()) {
      perCard.push(await card.getByTestId("my-work-ficha").count());
    }
    expect(perCard.length, "this technician has no parcels in the fixture").toBeGreaterThan(0);
    expect(
      Math.max(...perCard),
      `no card groups more than one sheet (sheets per card: ${perCard.join(", ")})`,
    ).toBeGreaterThan(1);
    await page.screenshot({ path: `${OUT}/01-my-work-mobile.png`, fullPage: true });

    await openSheet(page, { avoidDenied: true });
    /* What separates 02 from 04 is the location line, so it is asserted rather than assumed. */
    await expect(
      page.getByRole("main").getByText(/Ubicación (capturada|no disponible|no solicitada)/),
    ).toBeVisible();
    await page.screenshot({ path: `${OUT}/02-assignment-mobile.png`, fullPage: true });

    await openSubmittedSheet(page);
    await expect(page.getByRole("main").getByText(/fue enviada y no se edita/)).toBeVisible();
    await expect(page.getByTestId("survey-submit")).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/03-submitted-mobile.png`, fullPage: true });
  });
});
