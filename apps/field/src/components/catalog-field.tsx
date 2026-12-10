import { territoryOptionLabel, type CatalogKind, type TerritoryIndex } from "@eia/domain/mobile";
import { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";

import { useT } from "../i18n";
import { theme } from "../theme";
import { Body, Button, Heading, Notice } from "../ui";

/**
 * One level of an official cascade, on a phone and with no signal.
 *
 * The list comes from the catalogue the Field Pack brought down (ADR-042), so this works in
 * airplane mode exactly as it works in the office; what it cannot do is invent an entry that
 * edition does not hold.
 *
 * ## Three states, each of which says something different
 *
 * *Waiting for its parent* — the canton list before a province is chosen — says which question to
 * answer first rather than showing a thousand cantons or an empty box. *Not downloaded* says the
 * catalogue is missing and what to do about it, and keeps whatever the technician already wrote.
 * *Ready* opens a searchable list, folded for accents, because somebody wearing gloves types
 * `canar` and means CAÑAR.
 */
export function CatalogField({
  index,
  kind,
  parentCode,
  parentPrompt,
  value,
  editable,
  accessibilityLabel,
  onChange,
}: {
  index: TerritoryIndex | null;
  kind: CatalogKind;
  parentCode: string | null;
  parentPrompt: string | null;
  value: string;
  editable: boolean;
  accessibilityLabel: string;
  onChange: (code: string | null) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const options = useMemo(
    () => (index === null ? [] : index.search(kind, parentCode, query, 200)),
    [index, kind, parentCode, query],
  );

  if (index === null) {
    // The catalogue never arrived. Saying so beats a control that silently has no entries.
    return <Notice text={t("field.territory.missingCatalog")} tone="warn" />;
  }
  if (parentPrompt !== null && parentCode === null) {
    return <Notice text={t("field.territory.chooseFirst", { parent: parentPrompt })} tone="warn" />;
  }

  const label = value === "" ? t("mobile.pick.choose") : (index.readingOf(kind, value) ?? value);

  return (
    <View>
      <Pressable
        accessibilityLabel={`${accessibilityLabel}: ${label}`}
        accessibilityRole="button"
        disabled={!editable}
        onPress={() => {
          setQuery("");
          setOpen(true);
        }}
        style={[styles.field, !editable ? styles.fieldDisabled : null]}
      >
        <Body>{label}</Body>
      </Pressable>

      <Modal animationType="slide" onRequestClose={() => setOpen(false)} transparent visible={open}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Heading>{accessibilityLabel}</Heading>
            <TextInput
              accessibilityLabel={t("field.territory.search")}
              autoCorrect={false}
              onChangeText={setQuery}
              placeholder={t("field.territory.search")}
              style={styles.search}
              value={query}
            />
            <ScrollView style={styles.list}>
              {options.length === 0 ? (
                <Body muted>{t("field.territory.noMatches")}</Body>
              ) : (
                options.map((option) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: option.code === value }}
                    key={option.code}
                    onPress={() => {
                      onChange(option.code);
                      setOpen(false);
                    }}
                    style={[styles.option, option.code === value ? styles.optionSelected : null]}
                  >
                    <Body>{territoryOptionLabel(option)}</Body>
                  </Pressable>
                ))
              )}
            </ScrollView>
            <View style={styles.actions}>
              {value === "" ? null : (
                <Button
                  label={t("mobile.pick.clear")}
                  onPress={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                  tone="secondary"
                />
              )}
              <Button label={t("common.cancel")} onPress={() => setOpen(false)} tone="secondary" />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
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
  search: {
    minHeight: theme.touch,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
    paddingHorizontal: theme.space.md,
    fontSize: theme.font.body,
    color: theme.ink,
  },
  list: { maxHeight: 360 },
  option: {
    minHeight: theme.touch,
    justifyContent: "center",
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius,
  },
  optionSelected: { backgroundColor: theme.accentSoft },
  actions: { gap: theme.space.sm },
});
