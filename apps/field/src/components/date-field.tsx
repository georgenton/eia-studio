import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { fieldToday } from "../core/field-day";
import { useT } from "../i18n";
import { theme } from "../theme";
import { Body, Button, Heading, Label } from "../ui";

/**
 * A calendar, because a date typed as `AAAA-MM-DD` on a phone is a date typed wrong.
 *
 * The November field test met a plain text line where the sheet prints *FECHA:*, and the product
 * then had to decide what *«asdasd»* meant. A month grid removes the question: what is stored is
 * what was tapped, and the only way to produce an impossible day is not to tap one.
 *
 * ## Why this is written here rather than installed
 *
 * The usual module is a native one, and a native module is a build that has to come out right for
 * every handset in the field before anybody can type a date again. This is ordinary React Native —
 * a grid of `Pressable`s — so it behaves the same in a development build, in the APK the
 * technicians install, and in the emulator this was proved on, and it adds nothing to the bundle
 * that a crash report would have to be traced through.
 *
 * ## What it does with a tap that is not a date
 *
 * *Cancelar* keeps whatever the answer was before the calendar opened, including nothing. A picker
 * that writes today's date the moment it opens — the default of several libraries — would fill a
 * sheet with the day it was *reviewed* rather than the day of the visit, and nobody would notice.
 */
const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function monthLabel(year: number, month: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" })
      .format(new Date(Date.UTC(year, month, 1)))
      .replace(/^./, (first) => first.toUpperCase());
  } catch {
    // A runtime without full locale data still has to show something a person can steer by.
    return `${String(month + 1).padStart(2, "0")}/${year}`;
  }
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** Monday-first, which is how a week is printed in Ecuador. */
function leadingBlanks(year: number, month: number): number {
  const sunday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return (sunday + 6) % 7;
}

const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

export function DateField({
  value,
  editable,
  accessibilityLabel,
  minDate,
  maxDate,
  onChange,
  locale,
}: {
  /** `YYYY-MM-DD`, or empty when unanswered. */
  value: string;
  editable: boolean;
  accessibilityLabel: string;
  minDate: string | null;
  maxDate: string | null;
  onChange: (value: string | null) => void;
  locale: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pickingYear, setPickingYear] = useState(false);

  /*
   * Built once: a fresh Date on every render changes the identity of everything below it.
   *
   * And read in the **field's** calendar rather than the device's or UTC's (`core/field-day.ts`):
   * the grid that opens on «hoy» has to open on the day the technician is having.
   */
  const today = useMemo(() => {
    const day = fieldToday();
    return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) - 1 };
  }, []);
  const initial = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? {
        year: Number(value.slice(0, 4)),
        month: Number(value.slice(5, 7)) - 1,
      }
    : { year: today.year, month: today.month };
  const [cursor, setCursor] = useState(initial);

  const years = useMemo(() => {
    // A birth date is the reason this list is long and starts far back: reaching 1940 by tapping
    // «mes anterior» nine hundred times is not a control, it is an obstacle.
    const latest = maxDate ? Number(maxDate.slice(0, 4)) : today.year + 5;
    const earliest = minDate ? Number(minDate.slice(0, 4)) : today.year - 110;
    const out: number[] = [];
    for (let year = latest; year >= earliest; year -= 1) out.push(year);
    return out;
  }, [minDate, maxDate, today]);

  const blocked = (day: string) =>
    (minDate !== null && day < minDate) || (maxDate !== null && day > maxDate);

  const shown = value === "" ? t("mobile.date.choose") : formatForReading(value, locale);

  return (
    <View>
      <Pressable
        accessibilityHint={t("mobile.date.hint")}
        accessibilityLabel={`${accessibilityLabel}: ${shown}`}
        accessibilityRole="button"
        disabled={!editable}
        onPress={() => {
          setCursor(initial);
          setPickingYear(false);
          setOpen(true);
        }}
        style={[styles.field, !editable ? styles.fieldDisabled : null]}
      >
        <Body>{shown}</Body>
      </Pressable>

      <Modal animationType="slide" onRequestClose={() => setOpen(false)} transparent visible={open}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Heading>{accessibilityLabel}</Heading>

            <View style={styles.header}>
              <Pressable
                accessibilityLabel={t("mobile.date.previousMonth")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() =>
                  setCursor((current) =>
                    current.month === 0
                      ? { year: current.year - 1, month: 11 }
                      : { ...current, month: current.month - 1 },
                  )
                }
                style={styles.step}
              >
                <Body>‹</Body>
              </Pressable>
              <Pressable
                accessibilityHint={t("mobile.date.chooseYear")}
                accessibilityRole="button"
                onPress={() => setPickingYear((current) => !current)}
                style={styles.monthButton}
              >
                <Body>{monthLabel(cursor.year, cursor.month, locale)}</Body>
              </Pressable>
              <Pressable
                accessibilityLabel={t("mobile.date.nextMonth")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() =>
                  setCursor((current) =>
                    current.month === 11
                      ? { year: current.year + 1, month: 0 }
                      : { ...current, month: current.month + 1 },
                  )
                }
                style={styles.step}
              >
                <Body>›</Body>
              </Pressable>
            </View>

            {pickingYear ? (
              <ScrollView style={styles.years}>
                {years.map((year) => (
                  <Pressable
                    accessibilityRole="button"
                    key={year}
                    onPress={() => {
                      setCursor((current) => ({ ...current, year }));
                      setPickingYear(false);
                    }}
                    style={[styles.year, year === cursor.year ? styles.yearSelected : null]}
                  >
                    <Body>{String(year)}</Body>
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <>
                <View style={styles.weekdays}>
                  {WEEKDAY_KEYS.map((key) => (
                    <Label key={key}>{t(`mobile.date.weekday.${key}` as never)}</Label>
                  ))}
                </View>
                <View style={styles.grid}>
                  {Array.from({ length: leadingBlanks(cursor.year, cursor.month) }).map(
                    (_, index) => (
                      <View key={`blank-${index}`} style={styles.day} />
                    ),
                  )}
                  {Array.from({ length: daysInMonth(cursor.year, cursor.month) }).map(
                    (_, index) => {
                      const day = index + 1;
                      const code = iso(cursor.year, cursor.month, day);
                      const unavailable = blocked(code);
                      const selected = code === value;
                      return (
                        <Pressable
                          accessibilityLabel={formatForReading(code, locale)}
                          accessibilityRole="button"
                          accessibilityState={{ selected, disabled: unavailable }}
                          disabled={unavailable}
                          key={code}
                          onPress={() => {
                            onChange(code);
                            setOpen(false);
                          }}
                          style={[
                            styles.day,
                            selected ? styles.daySelected : null,
                            unavailable ? styles.dayBlocked : null,
                          ]}
                        >
                          <Body>{String(day)}</Body>
                        </Pressable>
                      );
                    },
                  )}
                </View>
              </>
            )}

            <View style={styles.actions}>
              {value === "" ? null : (
                <Button
                  label={t("mobile.date.clear")}
                  onPress={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                  tone="secondary"
                />
              )}
              {/* Cancel keeps the previous answer, including none. */}
              <Button label={t("common.cancel")} onPress={() => setOpen(false)} tone="secondary" />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/** `2026-12-09` read as a person writes it, with the month in words where the runtime can. */
export function formatForReading(value: string, locale: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${value}T00:00:00.000Z`));
  } catch {
    return `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
  }
}

const styles = StyleSheet.create({
  field: {
    minHeight: theme.touch,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
    backgroundColor: theme.surface,
    paddingHorizontal: theme.space.md,
  },
  fieldDisabled: { opacity: 0.6 },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: {
    backgroundColor: theme.surface,
    borderTopLeftRadius: theme.radius * 2,
    borderTopRightRadius: theme.radius * 2,
    padding: theme.space.lg,
    gap: theme.space.md,
    maxHeight: "86%",
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  step: {
    minWidth: theme.touch,
    minHeight: theme.touch,
    alignItems: "center",
    justifyContent: "center",
  },
  monthButton: {
    flex: 1,
    minHeight: theme.touch,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
  },
  weekdays: { flexDirection: "row" },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  day: {
    width: `${100 / 7}%`,
    height: theme.touch,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius,
  },
  daySelected: { backgroundColor: theme.accentSoft, borderWidth: 2, borderColor: theme.accent },
  dayBlocked: { opacity: 0.3 },
  years: { maxHeight: 260 },
  year: {
    minHeight: theme.touch,
    justifyContent: "center",
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius,
  },
  yearSelected: { backgroundColor: theme.accentSoft },
  actions: { gap: theme.space.sm },
});
