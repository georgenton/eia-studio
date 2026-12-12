import { PARCEL_CODE_PATTERN, PARCELS, expect, PROJECT, TENANT, test } from "./fixtures";

/**
 * A technician must not reach another technician's work by editing the address bar.
 *
 * These run as technician 1 against assignments the fixture gave technician 2. The response is
 * **404**, not a denial: a distinguishable error confirms the assignment exists, which is exactly
 * what someone probing ids is trying to learn. Hiding the link is not the control — the read model
 * raises `NotFound`, and the RLS policy has already refused the row underneath it.
 */
const FIELD = `/t/${TENANT}/p/${PROJECT}/field`;

/**
 * An assignment id that belongs to somebody else.
 *
 * Discovered honestly: technician 2's ids are not visible to technician 1 anywhere, so the test
 * asserts on the *shape* of the refusal using an id that is well-formed and not in their list.
 * A real foreign id is exercised in the integration suite, which can see both sides.
 */
const FOREIGN_ASSIGNMENT = "00000000-0000-4000-8000-0000000000ff";

test.describe("FieldFlow · technician isolation", () => {
  test("My Work lists only this technician's own assignments", async ({ page }) => {
    await page.goto(FIELD);
    // One card per parcel, titled by its code (ADR-046). Counting the sheet links instead would
    // count each parcel once per form and say nothing about which parcels this person holds.
    const codes = await page
      .getByTestId("my-work-parcel")
      .getByRole("heading", { level: 2 })
      .allInnerTexts();

    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) expect(code.trim()).toMatch(PARCEL_CODE_PATTERN);
    // The fixture assigns every third parcel to the other technician, so a complete list would be
    // 12. Seeing fewer is the isolation working, not an empty page hiding a failure.
    expect(codes.length).toBeLessThan(12);
    for (const text of codes) expect(text).not.toContain("Técnico de campo 2");
  });

  test("an assignment id that is not theirs answers 404", async ({ page }) => {
    const response = await page.goto(`${FIELD}/assignments/${FOREIGN_ASSIGNMENT}`);
    expect(response?.status()).toBe(404);
  });

  test("a malformed assignment id answers 404 rather than an error page", async ({ page }) => {
    const response = await page.goto(`${FIELD}/assignments/not-a-uuid`);
    expect(response?.status()).toBe(404);
  });

  test("the technician surface never exposes the project's other work", async ({ page }) => {
    await page.goto(FIELD);
    const main = page.getByRole("main");
    // No campaign totals, no workload, no other technician's name, no submitted-response counts.
    await expect(main).not.toContainText("Carga por técnico");
    await expect(main).not.toContainText("Técnico de campo 2");
    await expect(main).not.toContainText("field.responses.read");
    await expect(main).not.toContainText("Asignadas");
  });

  test("a technician cannot reach the coordinator's Parcel Workspace visit history", async ({
    page,
  }) => {
    // `gis.parcels` is effective for the project, so the route exists; what the technician gets
    // there is their own work only, never the project's responses.
    await page.goto(`/t/${TENANT}/p/${PROJECT}/parcels/${PARCELS.first}?tab=visitas`);
    const main = page.getByRole("main");
    await expect(main).not.toContainText("Técnico de campo 2");
  });

  /*
   * A photograph of a parcel can hold a person, a house number or a number plate, so it sits behind
   * `field.responses.read` rather than behind parcel access (ADR-032). A technician holds neither
   * that key nor `field.read`, and the workspace tab says so instead of listing the project's
   * photographs — or, worse, showing an empty list that would read as "there are none".
   */
  test("a technician cannot browse the project's photographs from the Parcel Workspace", async ({
    page,
  }) => {
    await page.goto(`/t/${TENANT}/p/${PROJECT}/parcels/${PARCELS.first}?tab=media`);
    const main = page.getByRole("main");
    await expect(main).toContainText("sin acceso al trabajo de campo");
    await expect(main).not.toContainText("Fotografías de campo");
  });
});

/**
 * Social Intelligence is a different door, and a technician does not have the key (Slice 4 §43).
 *
 * A technician captured these responses; that does not make the project's coding queue theirs to
 * browse. The route resolves — `social.analytics` is effective for the project — and the surface
 * refuses, because the permission that governs individual responses is absent.
 */
test.describe("Social Intelligence · a technician has no coding access", () => {
  test("the Social route denies rather than showing an empty queue", async ({ page }) => {
    await page.goto(`/t/${TENANT}/p/${PROJECT}/social`);
    const main = page.getByRole("main");

    // Denied, not zeros: a page of empty tallies would read as a finding about the project.
    await expect(main).toContainText(/no incluye|permiso/i);
    await expect(main).not.toContainText("Propuesta de la IA");
    await expect(main).not.toContainText("Temas validados");
  });

  test("the rail offers no Social destination the technician can act on", async ({ page }) => {
    await page.goto(`/t/${TENANT}/p/${PROJECT}/field`);
    await expect(page.getByRole("main")).not.toContainText("Codificación de respuestas abiertas");
  });
});
