"use client";

import type { EligibleTechnician, ParcelWorkBoard, ParcelWorkCard } from "@eia/application";
import { FICHA_STATE_PRESENTATION, formatChainage } from "@eia/domain";
import { Panel, PanelBody, PanelHeader } from "@eia/ui";
import { useState, useTransition } from "react";

import { useI18n } from "@/components/i18n/locale-provider";
import { fichaStateLabel } from "@/lib/labels";
import { assignTechnicianAction, type AssignTechnicianResult } from "@/lib/field-work-actions";

import styles from "./field-work.module.css";

/**
 * The board, read the way the work is organised: **one card per parcel**.
 *
 * What this replaces was one row per parcel *per campaign*, on a page you switched between three
 * sheets with. «Predio 1» was therefore three unrelated rows on three screens, and assigning it
 * was three acts — which is the thing the owner's success measure is about.
 *
 * A card is keyed by `parcelId` and by nothing else. Not by the label, not by the bare number, not
 * by its position in the list and not by a code: two deliveries can legitimately print the same
 * number, a position changes the moment the ordering does, and a code is text somebody typed. The
 * uuid is the only identity a parcel has inside one tenant and project.
 *
 * **There is no «Predio 0».** A missing datum is drawn as a missing datum — the abscissa and the
 * sector are simply absent from the header when the parcel has none. A zero standing in for an
 * unknown is a figure a reader acts on.
 *
 * Pressing a card unfolds its sheets, each with its own name, its own state and its own action.
 * A state is a glyph *and* a word: eighteen chips distinguished only by hue is not a legend
 * anybody reads, and `FICHA_STATE_PRESENTATION` keeps the mark identical in both languages.
 *
 * An available sheet nobody has opened reads *Sin iniciar*, which is **not** a debt: three sheets
 * per parcel is three pieces of work somebody will do when they get there.
 */
export function ParcelWorkBoardSurface({
  tenant,
  project,
  board,
  technicians,
}: {
  tenant: string;
  project: string;
  board: ParcelWorkBoard;
  technicians: ReadonlyArray<EligibleTechnician>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Record<string, AssignTechnicianResult>>({});
  const [pending, startTransition] = useTransition();

  const assign = (card: ParcelWorkCard) => {
    const membershipId = chosen[card.parcelId] ?? card.assigneeMembershipId ?? "";
    if (membershipId === "") return;
    startTransition(async () => {
      const outcome = await assignTechnicianAction({
        tenant,
        project,
        parcelIds: [card.parcelId],
        assigneeMembershipId: membershipId,
      });
      setResult((current) => ({ ...current, [card.parcelId]: outcome }));
    });
  };

  return (
    <div className={styles.surface}>
      <Panel>
        <PanelHeader
          label={t("field.assignments.boardTitle")}
          note={board.alignmentLabel ?? t("field.assignments.boardLead")}
        />
        <PanelBody>
          {board.blocked.length > 0 ? (
            <p className={styles.error} role="alert">
              {t("field.assignments.notReadyTitle")}
            </p>
          ) : null}

          {board.cards.map((card) => {
            const unfolded = open[card.parcelId] === true;
            const outcome = result[card.parcelId];
            const selected = chosen[card.parcelId] ?? card.assigneeMembershipId ?? "";
            return (
              <div className={styles.card} data-testid="parcel-card" key={card.parcelId}>
                <div className={styles.cardHeader}>
                  <button
                    aria-expanded={unfolded}
                    className={styles.disclosure}
                    data-testid="parcel-card-toggle"
                    onClick={() =>
                      setOpen((current) => ({ ...current, [card.parcelId]: !unfolded }))
                    }
                    type="button"
                  >
                    <span className={styles.cardCode}>{card.parcelCode}</span>
                  </button>
                  {board.alignmentLabel !== null ? (
                    <span className={styles.cardMeta}>{board.alignmentLabel}</span>
                  ) : null}
                  {/* Absent when the parcel has none. Never 0+000 as a stand-in. */}
                  {card.chainageM !== null ? (
                    <span className={styles.cardMeta}>
                      {t("field.assignments.abscissa")} {formatChainage(Number(card.chainageM))}
                    </span>
                  ) : null}
                  {card.sectorLabel !== null ? (
                    <span className={styles.cardMeta}>{card.sectorLabel}</span>
                  ) : null}
                  <span className={styles.cardMeta}>
                    {card.assigneeName ?? t("field.assignments.noResponsible")}
                  </span>
                  <a
                    className={styles.link}
                    href={`/t/${tenant}/p/${project}/parcels/${encodeURIComponent(card.parcelCode)}`}
                  >
                    {t("field.assignments.openMap")}
                  </a>
                </div>

                {unfolded ? (
                  <>
                    {card.fichas.map((ficha) => (
                      <div
                        className={styles.fichaRow}
                        data-testid="parcel-ficha"
                        key={ficha.templateId}
                      >
                        <div>
                          {ficha.templateName}{" "}
                          <span className={styles.muted}>{ficha.surveyVersionLabel}</span>
                        </div>
                        <div>
                          <span aria-hidden="true" className={styles.glyph}>
                            {FICHA_STATE_PRESENTATION[ficha.state].glyph}
                          </span>
                          <span className={styles.muted}>
                            {fichaStateLabel(t, ficha.state)}
                          </span>
                        </div>
                      </div>
                    ))}

                    <div className={styles.controls}>
                      <label className={styles.help} htmlFor={`tech-${card.parcelId}`}>
                        {t("field.assignments.technician")}
                      </label>
                      <select
                        className={styles.select}
                        data-testid="parcel-card-technician"
                        disabled={pending}
                        id={`tech-${card.parcelId}`}
                        onChange={(event) =>
                          setChosen((current) => ({
                            ...current,
                            [card.parcelId]: event.target.value,
                          }))
                        }
                        value={selected}
                      >
                        <option value="">{t("field.assignments.choose")}</option>
                        {technicians.map((technician) => (
                          <option key={technician.membershipId} value={technician.membershipId}>
                            {technician.name ?? technician.email}
                          </option>
                        ))}
                      </select>
                      <button
                        className={styles.secondary}
                        data-testid="parcel-card-assign"
                        disabled={pending || selected === "" || board.instruments.length === 0}
                        onClick={() => assign(card)}
                        type="button"
                      >
                        {t("field.assignments.assignTechnician")}
                      </button>
                    </div>
                    <p className={styles.help}>
                      {t("field.assignments.willEnable", {
                        parcel: card.parcelCode,
                        count: String(board.instruments.length),
                      })}
                    </p>

                    {outcome !== undefined && outcome.ok ? (
                      <p className={styles.ok} role="status">
                        {outcome.message}
                      </p>
                    ) : null}
                    {outcome !== undefined && !outcome.ok ? (
                      <div role="alert">
                        <p className={styles.error}>{outcome.title}</p>
                        {outcome.reasons.map((reason) => (
                          <p className={styles.help} key={reason}>
                            {reason}
                          </p>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            );
          })}
        </PanelBody>
      </Panel>
    </div>
  );
}
