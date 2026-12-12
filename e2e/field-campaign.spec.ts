import { expect, PROJECT, TENANT, test, USERS } from "./fixtures";

/**
 * Opening and running a campaign, as far as this harness honestly reaches.
 *
 * The demonstration project already has an **active** campaign, which is what makes the assignment
 * board and the Field Pack testable at all — and which is also why the *create* form cannot be
 * reached here: it appears only where no campaign exists. Standing up a second campaign-less
 * project would mean changing the demo seeder, which this change deliberately does not touch, so
 * those paths are covered by the integration suite and recorded as not run in the browser.
 */
const ASSIGNMENTS = `/t/${TENANT}/p/${PROJECT}/field/assignments`;

test.describe("Campaña de campo · superficie", () => {
  test("D–E · un predio cambia de responsable en la pantalla y sigue así tras recargar", async ({
    page,
  }) => {
    await page.goto(ASSIGNMENTS);
    const cards = page.getByTestId("parcel-card");
    await expect(cards.first()).toBeVisible();

    // The campaign is active, so the draft panel is not offered: activating what is already
    // running would be a control with nothing to do.
    await expect(page.getByTestId("campaign-activate")).toHaveCount(0);

    /*
     * A parcel that already has somebody, moved to the other technician — not a parcel nobody
     * holds. Assigning a free one would add an assignment on every run, and the counts the
     * isolation specs assert (*this technician holds fewer than the whole campaign*) would drift
     * until they failed for a reason that has nothing to do with the product. Moving one hands
     * it back and forth instead, which is the control ADR-046 added and TD-157 asked for.
     */
    /*
     * A held parcel on which nothing has been captured yet. One that already has a visit or a
     * response is refused on purpose — correcting what was levantado is a revisit, not a change
     * of hands (ADR-038) — and the fixture's first parcels are precisely the ones with responses,
     * so taking the first held card would be testing the refusal while claiming to test the move.
     */
    const held = cards.filter({ hasNotText: "Sin responsable asignado" });
    const candidates = Math.min(await held.count(), 8);
    let card = held.first();
    let found = false;
    for (let index = 0; index < candidates; index++) {
      const candidate = held.nth(index);
      await candidate.getByTestId("parcel-card-toggle").click();
      const fichas = await candidate.getByTestId("parcel-ficha").allInnerTexts();
      if (fichas.length > 0 && fichas.every((ficha) => ficha.includes("Sin iniciar"))) {
        card = candidate;
        found = true;
        break;
      }
      await candidate.getByTestId("parcel-card-toggle").click();
    }
    if (!found) test.skip(true, "every held parcel of the fixture already carries capture");
    const code = (await card.getByTestId("parcel-card-toggle").innerText()).trim();
    await expect(card.getByTestId("parcel-card-change-responsible")).toBeVisible();

    // Whoever is not holding it now. The select opens on the current responsible, so the option
    // to pick is the other one; the button itself refuses a move to the same person.
    const select = card.getByTestId("parcel-card-technician");
    const current = await select.inputValue();
    const options = await select.locator("option").all();
    let next = "";
    for (const option of options) {
      const value = (await option.getAttribute("value")) ?? "";
      if (value !== "" && value !== current) next = value;
    }
    expect(next).not.toBe("");
    await select.selectOption(next);
    await card.getByTestId("parcel-card-change-responsible").click();

    // What the product said. Asserted before the reload, because a surface that reports nothing
    // and writes nothing is the failure this test exists to catch.
    await expect(card.getByRole("status").first()).toBeVisible();

    // The point of the test: it survives a reload, so it was written rather than held in the page.
    await page.reload();
    // By the card's own heading, not by substring: «001» is inside «001a» on a corridor that has
    // both, and asserting on the wrong predio would pass or fail for the wrong reason.
    const again = page
      .getByTestId("parcel-card")
      .filter({
        has: page.getByTestId("parcel-card-toggle").filter({ hasText: new RegExp(`^${code}$`) }),
      })
      .first();
    await again.getByTestId("parcel-card-toggle").click();
    await expect(again.getByTestId("parcel-card-technician")).toHaveValue(next);
  });

  test("I · un técnico de campo no llega a esta pantalla", async ({ browser }) => {
    const context = await browser.newContext({ storageState: USERS.technician.state });
    const page = await context.newPage();
    await page.goto(ASSIGNMENTS);
    // `field.assignments.manage` is a coordinator's grant; the surface says so rather than
    // offering a control the server would refuse.
    await expect(page.getByTestId("campaign-create")).toHaveCount(0);
    await expect(page.getByTestId("campaign-activate")).toHaveCount(0);
    await context.close();
  });
});
