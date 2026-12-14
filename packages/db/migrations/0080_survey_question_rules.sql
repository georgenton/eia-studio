-- 0080 · the database accepts the same optional question rules as the clients.
--
-- 0063 deliberately closed both JSON objects to unknown keys. Updating the TypeScript
-- interfaces alone did not change those CHECKs: publication failed before either new rule
-- could be stored. Extend the two shapes without rewriting any question or response.
--
-- Legacy NULL/objects keep their previous interpretation. New keys are optional, but when
-- present they must have their declared type; JSON null is not an absent optional value.
-- The array's codes are bounded strings. References and exclusivity among a question's
-- offered options still belong to the whole-definition publication validator (ADR-042).
--
-- No RLS, role, grant or data change. Keep this database contract during an application
-- rollback: restoring 0063's CHECKs would reject already-published new versions. The rollback
-- binary must also understand any published definitions carrying these rules.

ALTER TABLE app.survey_question
  DROP CONSTRAINT survey_question_constraints_shape,
  ADD CONSTRAINT survey_question_constraints_shape CHECK (
    constraints IS NULL
    OR (
      jsonb_typeof(constraints) = 'object'
      AND (
        constraints - 'minNumber' - 'maxNumber' - 'maxLength' - 'minDate' - 'maxDate'
          - 'maxDateIsToday' - 'format' - 'unit' - 'exclusiveOptionCodes'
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
    )
  );
--> statement-breakpoint

ALTER TABLE app.survey_question
  DROP CONSTRAINT survey_question_applies_when_shape,
  ADD CONSTRAINT survey_question_applies_when_shape CHECK (
    applies_when IS NULL
    OR (
      jsonb_typeof(applies_when) = 'object'
      AND applies_when ? 'whenQuestionCode'
      AND applies_when ? 'anyOfOptionCodes'
      AND CASE
        WHEN jsonb_typeof(applies_when -> 'anyOfOptionCodes') = 'array' THEN
          jsonb_array_length(applies_when -> 'anyOfOptionCodes') BETWEEN 1 AND 30
        ELSE false
      END
      AND (
        applies_when - 'whenQuestionCode' - 'anyOfOptionCodes' - 'disableWhenNotApplicable'
      ) = '{}'::jsonb
      AND (
        NOT applies_when ? 'disableWhenNotApplicable'
        OR jsonb_typeof(applies_when -> 'disableWhenNotApplicable') = 'boolean'
      )
    )
  );
