-- 0063 · what a question asks for, beyond its type.
--
-- Hand-written, because the CHECKs below are the shape of a contract three clients read (ADR-013).
--
-- ## Why the type was not enough
--
-- The field test of 27 November put the official affectations sheet on a technician's phone and
-- the sheet came back unsent. The reasons were all of one kind: the product knew a question was
-- `SHORT_TEXT` and did not know it was a **cédula**, knew another was `DATE` and offered a line to
-- type into rather than a calendar, knew a third was `SHORT_TEXT` and let *asdasd* stand where the
-- state publishes a closed list of cantons.
--
-- A type says how an answer is stored. These three columns say what the sheet asks for:
--
--   `constraints`  — bounds, length, unit, and the format a string carries (an identifier is
--                    digits with its leading zeros intact, not a number).
--   `applies_when` — *«2.2 … (SOLO SI TIENE ESCRITURAS)»*, as a rule rather than a note nobody
--                    enforces. One shape only: this question applies when that question holds one
--                    of these options.
--   `catalog`      — the official list an answer is drawn from, and the question above it in the
--                    cascade.
--
-- ## Why they are nullable, and why that is the whole compatibility story
--
-- Every version published before today has NULL in all three and is reviewed exactly as it was:
-- its type and its required flag. Nothing is backfilled, nothing is reinterpreted, and no answer
-- already given changes meaning. A questionnaire that needs the new rules is a **new version**
-- (ADR-037: a published one is never edited), and the answers already collected keep pointing at
-- the version they were asked under.
--
-- ## What the database checks and what it does not
--
-- Shape only: that the JSON is an object, that its keys are ones this product defines, that a
-- catalogue names a kind from the closed list. Whether `applies_when.whenQuestionCode` names a
-- question **of this version**, and whether its option codes exist, is checked where the whole
-- definition is visible at once — publication (`assertAuthoredVersionPublishable`) — because a
-- CHECK sees one row and a questionnaire is a graph.

ALTER TABLE app.survey_question
  ADD COLUMN constraints jsonb,
  ADD COLUMN applies_when jsonb,
  ADD COLUMN catalog jsonb;

-- An object, with no key this product does not define. An unknown key is almost always a client
-- that has moved on without the server, and silently storing it would make the two disagree about
-- what a question asks.
ALTER TABLE app.survey_question
  ADD CONSTRAINT survey_question_constraints_shape CHECK (
    constraints IS NULL
    OR (
      jsonb_typeof(constraints) = 'object'
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_object_keys(constraints) AS key
        WHERE key NOT IN (
          'minNumber', 'maxNumber', 'maxLength', 'minDate', 'maxDate',
          'maxDateIsToday', 'format', 'unit'
        )
      )
      AND (
        NOT constraints ? 'format'
        OR constraints ->> 'format' IN ('plain', 'identifier', 'phone', 'chainage')
      )
    )
  );

ALTER TABLE app.survey_question
  ADD CONSTRAINT survey_question_applies_when_shape CHECK (
    applies_when IS NULL
    OR (
      jsonb_typeof(applies_when) = 'object'
      AND applies_when ? 'whenQuestionCode'
      AND applies_when ? 'anyOfOptionCodes'
      AND jsonb_typeof(applies_when -> 'anyOfOptionCodes') = 'array'
      AND jsonb_array_length(applies_when -> 'anyOfOptionCodes') BETWEEN 1 AND 30
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_object_keys(applies_when) AS key
        WHERE key NOT IN ('whenQuestionCode', 'anyOfOptionCodes')
      )
    )
  );

ALTER TABLE app.survey_question
  ADD CONSTRAINT survey_question_catalog_shape CHECK (
    catalog IS NULL
    OR (
      jsonb_typeof(catalog) = 'object'
      AND catalog ->> 'kind' IN ('country', 'ec_province', 'ec_canton', 'ec_parish')
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_object_keys(catalog) AS key
        WHERE key NOT IN ('kind', 'parentQuestionCode')
      )
    )
  );

-- A question that draws its answer from a catalogue stores a **code**, and a code is text. The
-- cheapest place to make that true for ever is beside the catalogue itself: nothing else in the
-- product would stop somebody publishing a numeric question bound to the province list, and the
-- first leading zero would be lost on the way in.
ALTER TABLE app.survey_question
  ADD CONSTRAINT survey_question_catalog_is_text CHECK (
    catalog IS NULL OR type IN ('SHORT_TEXT', 'SINGLE_CHOICE')
  );

COMMENT ON COLUMN app.survey_question.constraints IS
  'Bounds, length, unit and string format the delivered sheet states. NULL means the sheet stated none.';
COMMENT ON COLUMN app.survey_question.applies_when IS
  'This question applies when another question holds one of these options (ADR-041). NULL: always.';
COMMENT ON COLUMN app.survey_question.catalog IS
  'The official catalogue an answer is drawn from, and the question above it in the cascade.';
