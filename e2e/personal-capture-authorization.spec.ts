import { expect, PROJECT, TENANT, test, USERS } from "./fixtures";

/**
 * The entry point TD-190 named: recording, reading and withdrawing the authorization under which
 * this project may collect identifiable personal data (ADR-057).
 *
 * The use-cases have been checked, audited and tested since the table existed; what had never been
 * driven is the only thing that makes them reachable — a screen. This suite drives it for the two
 * answers that matter: a coordinator reads which authorization governs their project and can enter
 * none, and somebody holding `security.manage` enters one and withdraws it.
 *
 * **It restores what it changed, and that is why the withdrawal is part of the test rather than
 * tidying at the end.** While an authorization is in force this project accepts real capture, and
 * the demo project is shared with every spec that runs after this one. The suite is single-worker
 * and not fully parallel, so nothing runs *beside* it — but everything runs *after* it, and a run
 * that left an authorization standing would change what those specs are allowed to write.
 */
test.describe.configure({ mode: "serial" });

const ACTIVATION = `/t/${TENANT}/p/${PROJECT}/intake?stage=activation`;
const REFERENCE = "Acta de prueba E2E 2026-12-16 · sin valor legal";

test.describe("the authorization to collect personal data", () => {
  test("a coordinator reads it and cannot enter one", async ({ page }) => {
    await page.goto(ACTIVATION);
    const main = page.getByRole("main");

    await expect(
      main.getByText(/Autorización para capturar datos personales|Authorization to collect/),
    ).toBeVisible();
    // The ordinary state, said plainly: no authorization means simulation, not a blocked screen.
    await expect(
      main.getByText(/sólo admite simulación operativa|only admits operational simulation/),
    ).toBeVisible();
    await expect(main.getByText(/no está en tu rol|not part of your role/)).toBeVisible();
    await expect(
      main.getByRole("button", { name: /Registrar la autorización|Record the authorization/ }),
    ).toHaveCount(0);
  });

  test("somebody with security.manage records it, and withdraws it", async ({ browser }) => {
    const context = await browser.newContext({ storageState: USERS.owner.state });
    const page = await context.newPage();
    try {
      await page.goto(ACTIVATION);
      const main = page.getByRole("main");

      const record = main.getByRole("button", {
        name: /Registrar la autorización|Record the authorization/,
      });
      // The button is there, and refuses a reference too short to identify anything.
      await expect(record).toBeDisabled();

      await main.getByLabel(/Referencia de la decisión|Reference of the decision/).fill(REFERENCE);
      await expect(record).toBeEnabled();
      await record.click();
      await expect(page.getByRole("status")).toContainText(/registrada|recorded/i);

      // What is shown back is the reference as typed — not a normalised, prettified or inferred
      // version of it. The product records; it does not interpret.
      await expect(main.getByText(REFERENCE)).toBeVisible();
      await expect(main.getByText(/Sin vencimiento declarado|No expiry declared/)).toBeVisible();

      const reason = main.getByLabel(/Por qué se retira|Why it is withdrawn/);
      await expect(reason).toBeVisible();
      const withdraw = main.getByRole("button", { name: /^Retirar$|^Withdraw$/ });
      await expect(withdraw).toBeDisabled();

      await reason.fill("Fin de la prueba automatizada de extremo a extremo");
      await expect(withdraw).toBeEnabled();
      await withdraw.click();
      await expect(page.getByRole("status")).toContainText(/retirada|withdrawn/i);

      // Withdrawing deletes nothing: the project is back to simulation and the reference stays
      // readable in the history, which is the whole point of an append-only record.
      await expect(
        main.getByText(/Sin autorización vigente|No authorization in force/),
      ).toBeVisible();
      await expect(main.getByText(/Historial|History/)).toBeVisible();
      await expect(main.getByText(REFERENCE)).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
