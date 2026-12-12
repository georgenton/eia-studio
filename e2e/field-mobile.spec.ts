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
 * By default it takes any sheet with work left on it, started or not.
 *
 * `wantDenied` is what the denial test needs, and what it is **not** is «a sheet nobody has
 * started». A visit records its location outcome once, so a sheet whose visit already recorded a
 * refusal still shows the refusal — while demanding a never-started one made that test depend on a
 * pool the other tests consume: it passed alone and failed in the same run as the rest, which is
 * exactly the order-dependence this file exists to remove. `wantDenied` walks the sheets and takes
 * the first that shows the refusal; if a never-started one is reached first, the injected refusal
 * is recorded there and the same walk finds it. The first run creates it, every later run reuses
 * it, and neither needs the database reset.
 *
 * `avoidDenied` is the inverse, and 02 needs it: see the walk below.
 */
async function openSheet(
  page: Page,
  { avoidDenied = false, wantDenied = false }: { avoidDenied?: boolean; wantDenied?: boolean } = {},
): Promise<string> {
  await page.goto(FIELD);
  await expect(page.getByRole("heading", { name: "Mi trabajo", level: 1 })).toBeVisible();

  const wanted = /Continuar|Iniciar visita/;
  const cards = page.getByTestId("my-work-parcel").filter({ hasText: wanted });
  await expect(cards.first(), "this technician has no sheet with work left on it").toBeVisible();

  /*
   * Candidates in a stable order, and `avoidDenied` walks them.
   *
   * The denial test leaves a sheet whose visit recorded the refusal, and a capture of «an
   * assignment with its questionnaire» taken from that one was byte-identical to the capture of
   * the refusal, under a name that said otherwise. That is the same defect this file was rewritten
   * to remove between 02 and 03.
   */
  /*
   * The two walks start from opposite ends, so they stop competing for the same sheets.
   *
   * `wantDenied` walks **backwards**: the refusal it records lands on the last card rather than on
   * the first, which is where `avoidDenied` starts looking. Running them from the same end left
   * the screenshots test picking the sheet the denial test had just refused — and, on a long-lived
   * base, eventually finding nothing else.
   */
  const total = await cards.count();
  const order = wantDenied
    ? Array.from({ length: total }, (_, i) => total - 1 - i)
    : Array.from({ length: total }, (_, i) => i);
  for (const index of order) {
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
      if (wantDenied && denied === 0) {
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
  if (wantDenied) {
    throw new Error(
      "no sheet of this technician shows a refused location, and none was left unstarted to " +
        "record one on — the seeded campaign has no sheet this test can use",
    );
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
    /*
     * The refusal is injected into the browser API rather than left to the browser's permission
     * state, because those are not the same experiment.
     *
     * `clearPermissions()` alone passed on a developer's machine and **failed in CI**: on a runner
     * with no location provider at all, Chromium answers `POSITION_UNAVAILABLE` instead of
     * `PERMISSION_DENIED`, the product correctly records *no disponible*, and a test about a
     * refusal was asserting whatever the host happened to do. Replacing `getCurrentPosition` makes
     * the technician pressing **Bloquear** the one thing under test, identically on every machine:
     * what the application receives is a `GeolocationPositionError` with code 1, exactly as it
     * would from the real refusal.
     */
    await context.clearPermissions();
    await page.addInitScript(() => {
      const denied = {
        code: 1,
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
        message: "User denied Geolocation",
      };
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: unknown, fail?: (error: unknown) => void) => fail?.(denied),
          watchPosition: (_ok: unknown, fail?: (error: unknown) => void) => {
            fail?.(denied);
            return 0;
          },
          clearWatch: () => {},
        },
      });
    });
    try {
      await openSheet(page, { wantDenied: true });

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
     * What 01 must evidence is the agreement this change is about: every card's line says *ficha*
     * for one sheet and *fichas* for several, and the header does the same for predios.
     *
     * It deliberately does **not** demand a card with several sheets. The demonstration campaign
     * publishes **one** questionnaire, so on a clean fixture every card holds exactly one — the
     * earlier version of this assertion passed on a developer's base, which carried an extra
     * correction revisit from other work, and failed in CI with *sheets per card: 1, 1, 1, 1, 1,
     * 1, 1, 1*. A capture of a predio with the three delivered sheets needs a project loaded with
     * them (ADR-048), which is a change to the fixture and not to this spec.
     */
    const cards = page.getByTestId("my-work-parcel");
    const perCard: number[] = [];
    for (const card of await cards.all()) {
      const sheets = await card.getByTestId("my-work-ficha").count();
      perCard.push(sheets);
      const line = (await card.innerText()).toLowerCase();
      /* The whole point of the change: the number and the noun agree, at one and at several. */
      if (sheets === 1) {
        expect(line, `a card with one sheet reads plural: ${line}`).toContain("1 ficha ");
        expect(line).not.toContain("1 fichas");
      } else {
        expect(line, `a card with ${sheets} sheets reads singular`).toContain(`${sheets} fichas`);
      }
    }
    expect(perCard.length, "this technician has no parcels in the fixture").toBeGreaterThan(0);
    const total = perCard.reduce((sum, n) => sum + n, 0);
    const header = (await page.getByRole("main").innerText()).toLowerCase();
    expect(header).toContain(perCard.length === 1 ? "1 predio " : `${perCard.length} predios`);
    expect(header).toContain(total === 1 ? "1 ficha " : `${total} fichas`);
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
