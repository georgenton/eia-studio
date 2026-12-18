-- 0087 · the database accepts a question that declares its pair.
--
-- 0063 closed this JSON object to unknown keys and 0080 opened it for the first two question
-- rules. The same thing happened again, and in the same place: the TypeScript type, the wire
-- schema and the shared validator all accepted `pairedWithQuestionCode`, and saving a draft
-- that used it failed at this CHECK — which is the constraint doing its job, not an obstacle.
-- Coordenada X and Coordenada Y are answered together or not at all, and the rule that says so
-- has to be storable before a version carrying it can be published.
--
-- The value is a question **code**, bounded by the same grammar `exclusiveOptionCodes` uses for
-- its entries — the one `surveyQuestionCodeSchema` enforces above. JSON null is permitted here,
-- unlike in 0080's array, because a copied draft may carry an explicit null for a question whose
-- pair was removed; absent and null both mean *no pair*, and the shared validator reads them the
-- same way. What this CHECK does **not** do is verify the partner exists or that it names this
-- question back: a reference among a definition's own questions belongs to the whole-definition
-- publication validator (ADR-042), which is where the other cross-question rules already live
-- and the only place that can see every question at once.
--
-- No RLS, role, grant or data change, and no question or response is rewritten. Keep this
-- database contract during an application rollback: restoring 0080's CHECK would reject an
-- already-published version carrying a pair, and the rollback binary must also understand one.

ALTER TABLE app.survey_question
  DROP CONSTRAINT survey_question_constraints_shape,
  ADD CONSTRAINT survey_question_constraints_shape CHECK (
    constraints IS NULL
    OR (
      jsonb_typeof(constraints) = 'object'
      AND (
        constraints - 'minNumber' - 'maxNumber' - 'maxLength' - 'minDate' - 'maxDate'
          - 'maxDateIsToday' - 'format' - 'unit' - 'exclusiveOptionCodes'
          - 'pairedWithQuestionCode'
      ) = '{}'::jsonb
      AND (
        NOT constraints ? 'format'
        OR constraints ->> 'format' IN ('plain', 'identifier', 'phone', 'chainage')
      )
      AND CASE
        WHEN NOT constraints ? 'exclusiveOptionCodes' THEN true
        WHEN jsonb_typeof(constraints -> 'exclusiveOptionCodes') = 'array' THEN
          jsonb_array_length(constraints -> 'exclusiveOptionCodes') <= 30
          AND NOT jsonb_path_exists(
            constraints -> 'exclusiveOptionCodes',
            'strict $[*] ? (@.type() != "string" || !(@ like_regex "^[a-z][a-z0-9_]{0,39}$"))'
          )
        ELSE false
      END
      AND CASE
        WHEN NOT constraints ? 'pairedWithQuestionCode' THEN true
        WHEN jsonb_typeof(constraints -> 'pairedWithQuestionCode') = 'null' THEN true
        WHEN jsonb_typeof(constraints -> 'pairedWithQuestionCode') = 'string' THEN
          constraints ->> 'pairedWithQuestionCode' ~ '^[a-z][a-z0-9_]{0,39}$'
        ELSE false
      END
    )
  );
