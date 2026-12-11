"use client";

import type { CaptureAuthorizationListItem, CaptureAuthorizationOptions } from "@eia/application";
import { Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useMemo, useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import {
  checkCaptureAuthorizationAction,
  grantCaptureAuthorizationAction,
  revokeCaptureAuthorizationAction,
} from "@/lib/capture-authorization-actions";

import styles from "./field-work.module.css";

/**
 * *Autorización de captura propia* — one person, one operation, a window (ADR-043).
 *
 * The surface is deliberately small and says three things it would be easy to leave implicit:
 *
 *  - **what an authorization reaches** — own capture, own evidence, and nothing about anybody
 *    else's responses, photographs or parcels (`scopeNote`);
 *  - **that an assembly charge is a different fact** (`assemblyNote`), because the owner asked for
 *    that distinction to survive, and a screen that offered both in one form would erase it;
 *  - **that nothing in the capture path consults it yet** (`pendingEffect`). A surface that looked
 *    like it had widened somebody's access while it had not is worse than no surface: the next
 *    person to read it would believe the mechanism was live.
 *
 * *Comprobar* is the dry run. It asks the resolver the authorization's own question and reports
 * the **named** refusal, because "vencida" and "la ficha no está en la lista" lead to two
 * different actions and only one of them is granting again.
 */
export function CaptureAuthorizationSurface({
  tenant,
  project,
  options,
  authorizations,
}: {
  readonly tenant: string;
  readonly project: string;
  readonly options: CaptureAuthorizationOptions;
  readonly authorizations: readonly CaptureAuthorizationListItem[];
}) {
  const { t, fmt } = useI18n();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [membershipId, setMembershipId] = useState(options.members[0]?.membershipId ?? "");
  /*
   * Which kind of operation. A project with no open campaign is not a project nobody can be
   * authorized in — it is the loose-capture case (migration 0066), so the form opens on *jornada*
   * when there is no campaign to name rather than refusing to be used.
   */
  const [operationKind, setOperationKind] = useState<"CAMPAIGN" | "JORNADA">(
    options.operations.length > 0 ? "CAMPAIGN" : "JORNADA",
  );
  const [campaignId, setCampaignId] = useState(options.operations[0]?.campaignId ?? "");
  const [operationLabel, setOperationLabel] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [revokeReason, setRevokeReason] = useState<Readonly<Record<string, string>>>({});

  /*
   * The operation's own questionnaire is pre-selected rather than assumed: a campaign names one
   * version today (migración 0065), and the allowlist is still written out, so an authorization
   * never widens by inheriting whatever the operation later points at.
   */
  const operationVersionId = useMemo(
    () =>
      operationKind === "CAMPAIGN"
        ? (options.operations.find((o) => o.campaignId === campaignId)?.surveyVersionId ?? null)
        : // A jornada points at nothing, so there is nothing to pre-select: the coordinator ticks
          // the sheets the interview will use, which is the allowlist being written rather than
          // inherited.
          null,
    [campaignId, operationKind, options.operations],
  );
  const selected = chosen.length > 0 ? chosen : operationVersionId ? [operationVersionId] : [];

  function run(
    action: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>,
  ) {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.ok) setMessage(result.message);
      else setError(result.error);
    });
  }

  const canGrant =
    membershipId !== "" &&
    (operationKind === "CAMPAIGN" ? campaignId !== "" : operationLabel.trim().length >= 4) &&
    selected.length > 0 &&
    validFrom !== "" &&
    validUntil !== "" &&
    reason.trim().length >= 12;

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader label={t("field.captureAuthorization.title")} />
        <PanelBody>
          <p className={styles.lead}>{t("field.captureAuthorization.lead")}</p>
          <p className={styles.help}>{t("field.captureAuthorization.scopeNote")}</p>
          <p className={styles.help}>{t("field.captureAuthorization.assemblyNote")}</p>
          <p className={styles.help} data-testid="capture-auth-pending-effect">
            {t("field.captureAuthorization.pendingEffect")}
          </p>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader label={t("field.captureAuthorization.grantTitle")} />
        <PanelBody>
          {options.members.length === 0 ? (
            <p data-testid="capture-auth-no-people">{t("field.captureAuthorization.noPeople")}</p>
          ) : (
            <div className={styles.form}>
              <label className={styles.field}>
                {t("field.captureAuthorization.person")}
                <select
                  data-testid="capture-auth-person"
                  onChange={(e) => setMembershipId(e.target.value)}
                  value={membershipId}
                >
                  {options.members.map((m) => (
                    <option key={m.membershipId} value={m.membershipId}>
                      {m.name ?? m.email}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                {t("field.captureAuthorization.operationKind")}
                <select
                  data-testid="capture-auth-operation-kind"
                  onChange={(e) => {
                    setOperationKind(e.target.value === "JORNADA" ? "JORNADA" : "CAMPAIGN");
                    setChosen([]);
                  }}
                  value={operationKind}
                >
                  <option disabled={options.operations.length === 0} value="CAMPAIGN">
                    {t("field.captureAuthorization.operationKindCampaign")}
                  </option>
                  <option value="JORNADA">
                    {t("field.captureAuthorization.operationKindJornada")}
                  </option>
                </select>
              </label>
              {operationKind === "CAMPAIGN" ? (
                <label className={styles.field}>
                  {t("field.captureAuthorization.operation")}
                  <select
                    data-testid="capture-auth-operation"
                    onChange={(e) => {
                      setCampaignId(e.target.value);
                      setChosen([]);
                    }}
                    value={campaignId}
                  >
                    {options.operations.map((o) => (
                      <option key={o.campaignId} value={o.campaignId}>
                        {o.campaignName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className={styles.field}>
                  {t("field.captureAuthorization.operationLabel")}
                  <input
                    data-testid="capture-auth-operation-label"
                    maxLength={120}
                    onChange={(e) => setOperationLabel(e.target.value)}
                    placeholder={t("field.captureAuthorization.operationLabelPlaceholder")}
                    type="text"
                    value={operationLabel}
                  />
                  <span className={styles.help}>
                    {t("field.captureAuthorization.operationLabelHelp")}
                  </span>
                </label>
              )}
              {operationKind === "JORNADA" && options.operations.length === 0 ? (
                <p className={styles.help} data-testid="capture-auth-no-operations">
                  {t("field.captureAuthorization.noOperations")}
                </p>
              ) : null}
              <fieldset className={styles.field}>
                <legend>{t("field.captureAuthorization.instruments")}</legend>
                {options.instruments.map((i) => (
                  <label key={i.surveyVersionId}>
                    <input
                      checked={selected.includes(i.surveyVersionId)}
                      data-testid={`capture-auth-instrument-${i.surveyVersionId}`}
                      onChange={(e) => {
                        setChosen(
                          e.target.checked
                            ? [...selected, i.surveyVersionId]
                            : selected.filter((id) => id !== i.surveyVersionId),
                        );
                      }}
                      type="checkbox"
                    />
                    {` ${i.templateName} · ${i.versionLabel}`}
                  </label>
                ))}
                <small className={styles.muted}>
                  {t("field.captureAuthorization.instrumentsHelp")}
                </small>
              </fieldset>
              <label className={styles.field}>
                {t("field.captureAuthorization.validFrom")}
                <input
                  data-testid="capture-auth-valid-from"
                  onChange={(e) => setValidFrom(e.target.value)}
                  type="date"
                  value={validFrom}
                />
              </label>
              <label className={styles.field}>
                {t("field.captureAuthorization.validUntil")}
                <input
                  data-testid="capture-auth-valid-until"
                  onChange={(e) => setValidUntil(e.target.value)}
                  type="date"
                  value={validUntil}
                />
              </label>
              <label className={styles.field}>
                {t("field.captureAuthorization.reason")}
                <textarea
                  className={styles.textarea}
                  data-testid="capture-auth-reason"
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  value={reason}
                />
                <small className={styles.muted}>{t("field.captureAuthorization.reasonHelp")}</small>
              </label>
              <button
                className={styles.primary}
                data-testid="capture-auth-grant"
                disabled={pending || !canGrant}
                onClick={() => {
                  run(() =>
                    grantCaptureAuthorizationAction({
                      tenant,
                      project,
                      subjectMembershipId: membershipId,
                      operationKind,
                      operationCampaignId: operationKind === "CAMPAIGN" ? campaignId : undefined,
                      operationLabel:
                        operationKind === "JORNADA" ? operationLabel.trim() : undefined,
                      instruments: selected.map((surveyVersionId) => ({
                        surveyVersionId,
                        templateId:
                          options.instruments.find((i) => i.surveyVersionId === surveyVersionId)
                            ?.templateId ?? "",
                      })),
                      // The window is a day on screen and an instant in the record; the end of
                      // the chosen day, so "hasta el 20" includes the 20th.
                      validFrom: new Date(`${validFrom}T00:00:00`).toISOString(),
                      validUntil: new Date(`${validUntil}T23:59:59`).toISOString(),
                      reason: reason.trim(),
                    }),
                  );
                }}
                type="button"
              >
                {pending
                  ? t("field.captureAuthorization.granting")
                  : t("field.captureAuthorization.grant")}
              </button>
            </div>
          )}
          {message !== null && (
            <p className={styles.ok} data-testid="capture-auth-ok">
              {message}
            </p>
          )}
          {error !== null && (
            <p className={styles.error} data-testid="capture-auth-error">
              {error}
            </p>
          )}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader label={t("field.captureAuthorization.listTitle")} />
        <PanelBody>
          {authorizations.length === 0 ? (
            <p data-testid="capture-auth-empty">{t("field.captureAuthorization.empty")}</p>
          ) : (
            <ul>
              {authorizations.map((a) => (
                <li className={styles.row} data-testid="capture-auth-row" key={a.id}>
                  <strong>{t(`field.captureAuthorization.state.${a.state}`)}</strong>
                  {" · "}
                  {/*
                   * The kind is said rather than left to be inferred from a name: a jornada is
                   * not a campaign, and the reader of this list is deciding whether to grant
                   * again.
                   */}
                  {t(
                    a.operationKind === "CAMPAIGN"
                      ? "field.captureAuthorization.operationKindCampaign"
                      : "field.captureAuthorization.operationKindJornada",
                  )}
                  {" · "}
                  <span data-testid="capture-auth-operation-name">{a.operationName}</span>
                  {" · "}
                  {t("field.captureAuthorization.window", {
                    from: fmt.dateTime(a.validFrom),
                    until: fmt.dateTime(a.validUntil),
                  })}
                  <ul className={styles.muted}>
                    {a.instruments.map((i) => (
                      <li key={i.surveyVersionId}>{`${i.templateName} · ${i.versionLabel}`}</li>
                    ))}
                  </ul>
                  <button
                    className={styles.secondary}
                    data-testid={`capture-auth-check-${a.id}`}
                    disabled={pending || a.instruments.length === 0}
                    onClick={() => {
                      run(() =>
                        checkCaptureAuthorizationAction({
                          tenant,
                          project,
                          subjectUserId: a.subjectUserId,
                          campaignId: a.operationCampaignId,
                          surveyVersionId: a.instruments[0]?.surveyVersionId ?? "",
                        }),
                      );
                    }}
                    type="button"
                  >
                    {t("field.captureAuthorization.check")}
                  </button>
                  {a.revokedAt === null && (
                    <>
                      <input
                        className={styles.input}
                        data-testid={`capture-auth-revoke-reason-${a.id}`}
                        onChange={(e) => {
                          setRevokeReason({ ...revokeReason, [a.id]: e.target.value });
                        }}
                        placeholder={t("field.captureAuthorization.revokeReason")}
                        type="text"
                        value={revokeReason[a.id] ?? ""}
                      />
                      <button
                        className={styles.secondary}
                        data-testid={`capture-auth-revoke-${a.id}`}
                        disabled={pending || (revokeReason[a.id] ?? "").trim().length < 12}
                        onClick={() => {
                          run(() =>
                            revokeCaptureAuthorizationAction({
                              tenant,
                              project,
                              authorizationId: a.id,
                              reason: (revokeReason[a.id] ?? "").trim(),
                            }),
                          );
                        }}
                        type="button"
                      >
                        {t("field.captureAuthorization.revoke")}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
