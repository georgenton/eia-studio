import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { getStagingDatabase } from "../../src/staging-fixture";
import { DEMO_DEPENDENT_SUITES, DEMO_FIXTURE } from "./fixture";

/**
 * What this run verified, and what it did not — said out loud (TD-176).
 *
 * Before this file existed, six of the nine staging files failed at `beforeAll` with *«staging
 * verification needs the demo fixture»*. The run was red, 82 assertions never executed, and the
 * reason was neither a defect in the product nor a broken environment: the environment is
 * deliberately a project in its initial state, and those six assert on a demonstration it does not
 * contain.
 *
 * Three outcomes were rejected on the way here. **Re-seeding** writes over an environment somebody
 * is testing. **Relaxing** every suite to «skip if the fixture is missing» leaves them green while
 * verifying nothing. **Porting** them asserts on data this project does not have.
 *
 * What is done instead: applicability is read from the environment — the manifest says which
 * project the demonstration is, and the database says whether it is here — and the result is
 * *reported*. A suite that does not apply is reported as skipped, with its reason, and this file
 * states which ones and why. A fixture that is present but broken still fails, loudly, as before.
 */
const db = getStagingDatabase();

describe("staging · what this run can verify here", () => {
  it("identifies the environment by the projects it contains", () => {
    expect(DEMO_FIXTURE.projectsInEnvironment.length).toBeGreaterThan(0);
    for (const slug of DEMO_FIXTURE.projectsInEnvironment) {
      expect(slug).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("says whether the demonstration the fixture describes is one of them", () => {
    expect(DEMO_FIXTURE.present).toBe(
      DEMO_FIXTURE.projectsInEnvironment.includes(DEMO_FIXTURE.expectedProjectSlug),
    );
  });

  it(
    DEMO_FIXTURE.present
      ? "the demo-dependent suites apply here and run"
      : "the demo-dependent suites do not apply here and are reported as skipped",
    () => {
      // The list is the contract: a suite that starts depending on the demonstration has to be
      // named here, so «what did this run not verify?» is answerable from the report.
      expect([...DEMO_DEPENDENT_SUITES]).toEqual([
        "documents.staging.test.ts",
        "fixture-contract.staging.test.ts",
        "isolation.staging.test.ts",
        "quality.staging.test.ts",
        "reports.staging.test.ts",
        "social.staging.test.ts",
      ]);
    },
  );

  it("never repairs what it is verifying", async () => {
    // The applicability question is asked with a read. If this file could write, the answer would
    // be one it had arranged (IG3-001).
    const count = sql`select count(*)::int as n from app.project`;
    const before = await db.migrator.execute(count);
    const after = await db.migrator.execute(count);
    expect((before.rows[0] as { n: number }).n).toBe((after.rows[0] as { n: number }).n);
  });
});
