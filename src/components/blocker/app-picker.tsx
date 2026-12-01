import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { listApps } from '@/blocker/store';
import { BottomSheet, colors, fonts, PlusIcon, PressableScale, Text } from '@/ui';

/** Picks an app to block: every app with a launcher icon, searchable, already-blocked left out. */
export function AppPicker({
  blocked,
  visible,
  onClose,
  onClosed,
  onPick,
}: {
  blocked: string[];
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onPick: (packageName: string) => void;
}) {
  const [apps, setApps] = useState<{ packageName: string; label: string }[] | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let live = true;
    void listApps().then((list) => live && setApps(list));
    return () => {
      live = false;
    };
  }, []);

  const needle = query.trim().toLowerCase();
  const shown = (apps ?? []).filter(
    (a) =>
      !blocked.includes(a.packageName) &&
      (!needle || a.label.toLowerCase().includes(needle) || a.packageName.includes(needle)),
  );

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View style={styles.head}>
        <Text size={17} weight={600}>
          Block an app
        </Text>
        <Text size={13} color={colors.muted}>
          Opening it sends you Home and shows the block page.
        </Text>
      </View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search apps"
        placeholderTextColor={colors.muted}
        selectionColor={colors.action}
        keyboardAppearance="dark"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Search apps"
        style={styles.input}
      />
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {apps === null ? (
          <Text size={14} color={colors.muted} style={styles.empty}>
            Loading apps…
          </Text>
        ) : shown.length === 0 ? (
          <Text size={14} color={colors.muted} style={styles.empty}>
            {apps.length === 0 ? 'App list is only on the phone' : 'No app matches'}
          </Text>
        ) : (
          shown.map((a) => (
            <PressableScale
              key={a.packageName}
              onPress={() => onPick(a.packageName)}
              accessibilityRole="button"
              accessibilityLabel={`Block ${a.label}`}
              style={styles.row}>
              <Text size={16} numberOfLines={1} style={styles.flex}>
                {a.label}
              </Text>
              <PlusIcon color={colors.action} size={16} />
            </PressableScale>
          ))
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: {
    gap: 4,
  },
  input: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 14,
    backgroundColor: colors.chip,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 15,
  },
  list: {
    maxHeight: 380,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  flex: {
    flex: 1,
  },
  empty: {
    paddingVertical: 16,
  },
});
