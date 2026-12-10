-- 0064 · which questions are the sheet's own findings, as opposed to its header.
--
-- Hand-written beside 0063, because this column is read by the same shared rule and its reason is
-- the same kind of reason (ADR-013, ADR-042 §8).
--
-- ## What this is for
--
-- The three delivered sheets mark no field as obligatory, so the product marked none, so a sheet
-- with nothing in it could be submitted. Visión Ambiental's operating rule for the staging trial
-- (18 Sep 2026 instruction, Bloque B) closes that, and the interesting half of it is not the list
-- of required fields: it is the sentence *«al menos una respuesta propia de la evaluación, fuera
-- de la cabecera y de los datos prellenados»*.
--
-- That cannot be expressed per question. A date, a parcel number and three territorial levels can
-- all be required and all be satisfied by what the assignment already told the technician — so a
-- form that is "complete" by every per-field rule can still contain nothing anybody observed. The
-- rule needed is *at least one of this set*, and this column declares the set.
--
-- ## Why a boolean on the question rather than a list on the version
--
-- A list on the version would be a second place where question codes live, able to name a code
-- the version does not contain and to go stale when a correction renames one. A flag on the row is
-- the same fact with nowhere to drift to, and it travels in the Field Pack beside the question it
-- describes.
--
-- A *NO* and a true zero both count as answers: this column decides **which** questions are looked
-- at, never what counts as an answer to one. That distinction is the whole of invariant 4's
-- neighbourhood — an answer of «NO» is a finding, and absence is not zero (ADR-036).
--
-- ## Compatibility
--
-- `false` for every existing row, which is what every version published before today means: no
-- declared evaluation set, so the rule does not fire and a submission is refused only for what is
-- wrong with what was written. Reversal: drop the column.

ALTER TABLE app.survey_question
  ADD COLUMN counts_as_evaluation boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN app.survey_question.counts_as_evaluation IS
  'This question is one of the sheet''s own findings, not its header or identification (ADR-042). '
  'A submission must carry at least one answer among the questions of a version that declare it.';
