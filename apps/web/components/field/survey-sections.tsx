"use client";

import { territoryOptionLabel, type TerritoryIndex } from "@eia/domain";
import type { Translator } from "@eia/i18n";
import { useId, useMemo, useState } from "react";

import type { FormSection, ResolvedIssue, SectionStatus } from "./survey-answer-state";
import styles from "./survey-form.module.css";

/**
 * The two things the field test asked for by name: *which apartado am I in?* and *what is missing?*
 *
 * Both are navigation rather than validation. The rules live in the domain; these components turn
 * their output into something a person can walk through, and every entry is a control that moves
 * the caret to the question it names — a list of problems nobody can reach is the state the
 * November sheet was stuck in.
 */

export function SectionIndex({
  sections,
  statusOf,
  activeKey,
  onGo,
  t,
}: {
  sections: ReadonlyArray<FormSection>;
  statusOf: (section: FormSection) => SectionStatus;
  activeKey: string | null;
  onGo: (key: string) => void;
  t: Translator;
}) {
  const headingId = useId();
  if (sections.length <= 1) return null;

  return (
    <nav aria-labelledby={headingId} className={styles.index}>
      <h2 className={styles.indexTitle} id={headingId}>
        {t("field.sections.index")}
      </h2>
      <p className={styles.indexHint}>{t("field.sections.indexHint")}</p>
      <ol className={styles.indexList}>
        {sections.map((section, position) => {
          const status = statusOf(section);
          const current = section.key === activeKey;
          return (
            <li key={section.key}>
              <button
                aria-current={current ? "true" : undefined}
                className={`${styles.indexEntry} ${current ? styles.indexEntryActive : ""}`}
                data-section-link={section.key}
                onClick={() => onGo(section.key)}
                type="button"
              >
                <span className={styles.indexNumber}>{position + 1}</span>
                <span className={styles.indexLabel}>
                  {section.title ?? t("field.sections.ungrouped")}
                </span>
                <span className={styles.indexCounts}>
                  {t("field.sections.answered", {
                    answered: status.answered,
                    total: status.total,
                  })}
                  {status.issues > 0 ? (
                    // Not colour alone: the number is the signal and it is read aloud.
                    <span className={styles.indexIssues}>
                      {" · "}
                      {t("field.sections.withIssues", { count: status.issues })}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * *Hay N campos por revisar*, with a way to each one.
 *
 * Shown after a submit that could not go through, and kept on screen while the technician works:
 * every correction updates it, and it disappears when nothing is left. The sheet and its answers
 * are untouched throughout — this panel has no power to clear anything, which is deliberate.
 */
export function IssueSummary({
  issues,
  onGo,
  onDismiss,
  t,
}: {
  issues: ReadonlyArray<ResolvedIssue>;
  onGo: (questionCode: string) => void;
  onDismiss: () => void;
  t: Translator;
}) {
  const headingId = useId();
  if (issues.length === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      className={styles.summary}
      data-testid="survey-issue-summary"
      role="alert"
      tabIndex={-1}
    >
      <h2 className={styles.summaryTitle} id={headingId}>
        {issues.length === 1
          ? t("field.review.one")
          : t("field.review.many", { count: issues.length })}
      </h2>
      <p className={styles.summaryLead}>{t("field.review.lead")}</p>
      <ol className={styles.summaryList}>
        {issues.map((issue) => (
          <li key={`${issue.questionCode}:${issue.code}`}>
            <button
              className={styles.summaryEntry}
              data-issue-link={issue.questionCode}
              onClick={() => onGo(issue.questionCode)}
              type="button"
            >
              <span className={styles.summaryPrompt}>{issue.prompt}</span>
              {issue.section ? (
                <span className={styles.summarySection}>
                  {t("field.review.inSection", { section: issue.section })}
                </span>
              ) : null}
              <span className={styles.summaryMessage}>{issue.message}</span>
            </button>
          </li>
        ))}
      </ol>
      <button className={styles.summaryClose} onClick={onDismiss} type="button">
        {t("field.review.keepEditing")}
      </button>
    </section>
  );
}

/**
 * One level of the territorial cascade: a filter, a list, and a reason when it is not yet usable.
 *
 * A native `<select>` on purpose — it is the control every browser and every screen reader already
 * knows, and under a chosen parent each list is short. The filter above it exists because the
 * country has a thousand parishes and somebody looking for one should not have to scroll; it folds
 * accents and case, so *canar* finds CAÑAR.
 */
export function TerritorySelect({
  id,
  index,
  kind,
  parentCode,
  parentPrompt,
  value,
  disabled,
  describedBy,
  invalid,
  required,
  onChange,
  t,
}: {
  id: string;
  index: TerritoryIndex;
  kind: "ec_province" | "ec_canton" | "ec_parish";
  parentCode: string | null;
  parentPrompt: string | null;
  value: string;
  disabled: boolean;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
  onChange: (code: string) => void;
  t: Translator;
}) {
  const [filter, setFilter] = useState("");
  const filterId = `${id}-filter`;
  const needsParent = parentPrompt !== null && parentCode === null;

  const options = useMemo(
    () => index.search(kind, parentCode, filter, 400),
    [index, kind, parentCode, filter],
  );

  if (needsParent) {
    return (
      <p className={styles.help} id={`${id}-waiting`}>
        {t("field.territory.chooseFirst", { parent: parentPrompt })}
      </p>
    );
  }

  return (
    <div className={styles.territory}>
      {options.length > 12 || filter !== "" ? (
        <input
          aria-label={t("field.territory.search")}
          className={styles.territoryFilter}
          disabled={disabled}
          id={filterId}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t("field.territory.search")}
          type="search"
          value={filter}
        />
      ) : null}
      <select
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-required={required || undefined}
        className={styles.control}
        disabled={disabled}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        <option value="">—</option>
        {/*
            A chosen code whose label the filter hides would otherwise vanish from its own control,
            and the next save would send an empty answer nobody asked for.
        */}
        {value !== "" && !options.some((option) => option.code === value) ? (
          <option value={value}>{index.readingOf(kind, value) ?? value}</option>
        ) : null}
        {options.map((option) => (
          <option key={option.code} value={option.code}>
            {territoryOptionLabel(option)}
          </option>
        ))}
      </select>
      {options.length === 0 && filter !== "" ? (
        <p className={styles.help}>{t("field.territory.noMatches")}</p>
      ) : null}
    </div>
  );
}
