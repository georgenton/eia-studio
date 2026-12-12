---
"@eia/application": patch
---

The three delivered instruments are published in one run, and their counts are declared.

A consultancy delivers **three** official forms for one road, and what a project needs is not
"the three were written" but "the three are what is there": a campaign is assigned by picking a
questionnaire from a list, and a training version or a leftover draft in that list is a wrong form
a technician can choose.

`pnpm survey:import-official --document all` covers the three in the delivery's order —
`levantamiento_areas_afectadas`, `precio_comercial_predios`, `servicios_ecosistemicos` — approved by
**one** fingerprint over all three rather than three flags. Afterwards, and after a `plan` too, it
reads the project's questionnaire selector back and names everything in it that is not one of the
three: another template, a second published version, a draft left open. `apply` fails if that list
is not empty.

**The counts are declared, not only measured.** `OFFICIAL_SURVEYS` writes down what each instrument
must come to — 79, 38 and 57 questions, 5, 8 and 5 operating minimums, 8, 4 and 1 personal
questions — and the command refuses to import a definition that disagrees, in `plan` as well and
before anything is written. The specification of the delivered sheets is never committed, so that
table is the only thing standing between a change to the engine and a question count that moves
without anybody comparing it (TD-163).

**The arithmetic is not the paper's, and it does not happen twice.** The sheets print 79, 37 and 55
scalar fields; the engine reaches 79, 38 and 57, because the commercial sheet prints the condition
*CULTIVOS (SI APLICA)* and never prints the question that decides it (+1), and the ecosystem sheet's
single *«Provincia – Cantón – Parroquia»* blank becomes the state catalogue's three dependent
selectors (−1 + 3). Each adaptation is keyed to a **printed** field identifier and the build fails
when that field is absent, so handing an already-adapted definition back is refused rather than
adapted again: 38 cannot become 39.

**A transcribed questionnaire says so.** `createSurveyTemplate` and `createSurveyDraft` accept an
optional `transcribedFrom { label, sha256 }`; with it the version's provenance is
`IMPORTED_DOCUMENT` and its method names the sheet and its hash, without it `SYSTEM_GENERATED` as
before. Both stay `LIVE_OPERATIONAL` — an instrument is a live working document of the firm however
it arrived, and a rehearsal **answer** carries its own regime on its own provenance record.

The translation itself moves out of the command into `official-survey-definition.ts`, which touches
no database, so the arithmetic can be pinned by a unit test with no connection and no delivered
file.
