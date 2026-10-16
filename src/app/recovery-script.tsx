import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import { setSetting } from '@/db/repos/settings';
import { goBack } from '@/navigation';
import { useSettings } from '@/settings/provider';
import { Button, colors, fontFamily, Screen, Text } from '@/ui';

/** The recovery script: my own lines, written once, shown on every mess-up recovery. */
export default function RecoveryScriptScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const [text, setText] = useState(settings.recoveryScript);
  const changed = text.trim() !== settings.recoveryScript;

  return (
    <Screen underHeader contentStyle={styles.content}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        RECOVERY SCRIPT
      </Text>
      <TextInput
        value={text}
        onChangeText={setText}
        autoFocus={settings.recoveryScript === ''}
        multiline
        placeholder="One slip is data. Two is a pattern. Back on the next block."
        placeholderTextColor={colors.muted}
        selectionColor={colors.action}
        keyboardAppearance="dark"
        accessibilityLabel="Recovery script"
        style={styles.input}
      />
      <Button
        label="Save"
        size="xl"
        disabled={!changed}
        onPress={async () => {
          await setSetting(db, 'recoveryScript', text.trim());
          goBack('/settings');
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 14,
  },
  caps: {
    letterSpacing: 1.2,
    paddingHorizontal: 4,
  },
  input: {
    minHeight: 160,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
    color: colors.text,
    fontFamily: fontFamily(400),
    fontSize: 17,
    lineHeight: 24,
    textAlignVertical: 'top',
  },
});
