/**
 * Where this used to live.
 *
 * The helper moved to `@eia/db` on 27 November 2026, because reaching a database through a tunnel
 * is a database concern and three operator scripts in two packages now need it — and
 * `packages/application` importing a file out of `apps/web` would be a boundary violation for the
 * sake of forty lines. The explanation of *why* `servername` alone does not work lives with it.
 *
 * This file stays so `bootstrap-owner.ts` and its negative-control test keep their import path.
 */
export { tunnelTlsOptions } from "@eia/db";
