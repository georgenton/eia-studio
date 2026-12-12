---
"@eia/field": minor
---

*Mi trabajo* is a list of predios, and a photograph's only copy is released by a verified
acknowledgement.

**The card.** A project runs one campaign per delivered sheet, so a technician holds up to three
assignments for the same predio on the same morning. The screen grouped by the **sheet**: three
unrelated rows reading *Predio 021*, under three headings, in three parts of a scrolling list.
There is now one card per predio — its code, its sector, its abscissa, its state and *Ubicar
predio* — with the three sheets inside it, each carrying its own name, state and action (*Iniciar ·
Continuar borrador · Revisar · Ver ficha*, with a glyph and a word, never colour alone). Submitting
one leaves the other two available, and **a sheet that is available and not started is not a
synchronisation debt**: it does not count towards the chip, the badge or the sign-out refusal.

The grouping key is the `parcelId` the server has sent since protocol v3 and the device threw away.
Local migration **12** stores it — additive, forward-only, nothing backfilled, because the id is a
uuid that is not derivable from a code people retype. A row written by an earlier build keeps every
draft, answer, command and photograph, stands as a card of its own, and says that this device cannot
yet name its predio; one refresh with signal fills it in. There is no «Predio 0»: a missing
identifier is reported as missing.

**Three audited defects.** (1) Both media acknowledgement paths wrote `server_media_id = localId` —
the id the device minted at the shutter — into the column that decides whether the file may be
deleted, and `superseded` settles as *done*, so a receipt meaning *your intent is obsolete* deleted
a photograph. The acknowledgement now compares the **stored object first**, then the photograph, the
visit or folio, the digest and only then the outcome; a refusal keeps the file and records the
cause. (2) `uploadPendingLooseMedia` took a scope and walked every row on the device, asking one
project for an authorization for another project's photograph. (3) The pack-less synchronisation
used `scopes[0]`, so a second project's folios were never attempted while the screen said the queue
had run — and the push filtered the outbox by kind rather than by scope. Commands and photographs
are now separated by holder and by scope, one pass each, one failure each.

**The three fichas work in airplane mode.** The loose-capture screen passed `territory={null}`, so
the one interview that exists *because* the cartography has not arrived had no provincia → cantón →
parroquia cascade and no check of a territorial code on submit. It now reads the same downloaded
catalogue as the assigned sheet, pages by section, and refuses a submit with an **index of what is
missing and where** whose rows jump to the question. A draft can always be saved.

**A ficha opens before the GPS answers.** *Iniciar visita* awaited the platform first — bounded at
twelve seconds, after an unbounded permission dialog — so the press produced nothing visible, and an
application killed during the wait produced no visit and no draft at all. The visit and its draft
are written offline with the position pending, the sheet opens, and the outcome is recorded exactly
afterwards: denied, unavailable or the fix with its own timestamp, never `0,0`. A simulated position
stays distinguishable (`location_mocked`), and a visit left without its `visit.start` is settled and
queued by the next synchronisation. Every «today» in a field date is now the day **in Ecuador**
rather than in UTC, which was offering tomorrow after 19:00.
