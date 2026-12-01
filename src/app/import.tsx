import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';

import { applyImport, resolveImport } from '@/claude/apply-import';
import { describeItem, type ImportItem, parseImport } from '@/claude/import-format';
import { listHabits } from '@/db/repos/habits';
import type { Habit } from '@/habits/model';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { useToday } from '@/hooks/use-today';
import { goBack } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import {
  Button,
  Card,
  Checkbox,
  colors,
  fonts,
  haptic,
  PressableScale,
  Screen,
  showDialog,
  Text,
} from '@/ui';

type Loaded =
  | { state: 'empty' }
  | { state: 'errors'; errors: string[] }
  | {
      state: 'ready';
      items: ImportItem[];
      note: string | null;
      picked: boolean[];
      habits: Habit[];
    };

/**
 * Import from Claude: paste the reply (or pick a saved file), read its `focus-import v1` block,
 * then a preview with a checkbox per item. Nothing is written until Apply, and then all at once.
 */
export default function ImportScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const today = useToday();
  const { run } = useSingleFlight();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'empty' });

  const read = async (text: string) => {
    const parsed = parseImport(text);
    if (!parsed.ok) {
      setLoaded({ state: 'errors', errors: parsed.errors });
      return;
    }
    // Checked against the habits as they are now, before the preview is shown.
    const habits = await listHabits(db, dayConfig(settings), { includeArchived: true });
    const resolved = resolveImport(parsed.items, habits);
    if (!resolved.ok) {
      setLoaded({ state: 'errors', errors: resolved.errors });
      return;
    }
    setLoaded({
      state: 'ready',
      items: parsed.items,
      note: parsed.note,
      picked: parsed.items.map(() => true),
      habits,
    });
  };

  const paste = () =>
    run(async () => {
      let text = '';
      try {
        text = await Clipboard.getStringAsync();
      } catch {
        // WebKit may refuse to read the clipboard: the box below takes ⌘V instead.
        setLoaded({
          state: 'errors',
          errors: ['The Mac didn’t allow reading the clipboard. Click the box below and press ⌘V.'],
        });
        return;
      }
      if (!text.trim()) {
        setLoaded({
          state: 'errors',
          errors: ['The clipboard is empty. Copy Claude’s whole reply first.'],
        });
        return;
      }
      await read(text);
    });

  const pick = () =>
    run(async () => {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['text/markdown', 'text/plain', 'text/*', 'application/octet-stream'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      // The Mac window: the picked file is a browser file, not one expo-file-system can open.
      const text =
        Platform.OS === 'web'
          ? await (await fetch(asset.uri)).text()
          : await new File(asset.uri).text();
      await read(text);
    });

  const apply = () =>
    run(async () => {
      if (loaded.state !== 'ready') return;
      const chosen = loaded.items.filter((_, i) => loaded.picked[i]);
      // The habits may have changed since the preview: check again right before writing.
      const resolved = resolveImport(
        chosen,
        await listHabits(db, dayConfig(settings), { includeArchived: true }),
      );
      if (!resolved.ok) {
        setLoaded({ state: 'errors', errors: resolved.errors });
        return;
      }
      try {
        await applyImport(db, chosen, resolved.habitIds, { today, note: loaded.note });
        haptic.success();
        showDialog(
          'Imported',
          `${chosen.length} ${chosen.length === 1 ? 'change' : 'changes'} applied.`,
        );
        goBack();
      } catch (error) {
        showDialog('Nothing was changed', String(error));
      }
    });

  const count = loaded.state === 'ready' ? loaded.picked.filter(Boolean).length : 0;

  return (
    <Screen underHeader>
      <Text serif size={34} style={styles.title}>
        Import from Claude
      </Text>
      <Text size={14} color={colors.muted} style={styles.note}>
        Copy Claude’s whole reply, or save it as a file. Only its focus-import v1 block is read;
        nothing changes until you Apply.
      </Text>
      <View style={styles.sources}>
        <Button label="Paste reply" size="lg" style={styles.flex} onPress={paste} />
        <Button
          label="Pick a file"
          variant="secondary"
          size="lg"
          style={styles.flex}
          onPress={pick}
        />
      </View>
      {Platform.OS === 'web' ? (
        <TextInput
          value=""
          onChangeText={(text) => {
            if (text.trim()) void run(() => read(text));
          }}
          placeholder="Or click here and press ⌘V to paste Claude’s reply"
          placeholderTextColor={colors.muted}
          multiline
          style={styles.pasteBox}
          accessibilityLabel="Paste Claude’s reply"
        />
      ) : null}

      {loaded.state === 'errors' ? (
        <Card style={styles.card}>
          <Text size={12} color={colors.offTask} weight={600} style={styles.caps}>
            CAN&apos;T IMPORT · NOTHING CHANGED
          </Text>
          {loaded.errors.map((e) => (
            <Text key={e} size={14}>
              {e}
            </Text>
          ))}
        </Card>
      ) : null}

      {loaded.state === 'ready' ? (
        <>
          {loaded.note ? (
            <Text size={14} color={colors.muted} style={styles.note}>
              {loaded.note}
            </Text>
          ) : null}
          <Card style={styles.card}>
            {loaded.items.map((item, i) => {
              const { kind, text } = describeItem(item, loaded.habits);
              const toggle = () =>
                setLoaded((l) =>
                  l.state === 'ready'
                    ? { ...l, picked: l.picked.map((p, j) => (j === i ? !p : p)) }
                    : l,
                );
              return (
                <PressableScale
                  key={i}
                  onPress={toggle}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: loaded.picked[i] }}
                  style={[styles.item, i > 0 && styles.divider]}>
                  <View style={styles.flex}>
                    <Text size={12} color={colors.muted} style={styles.caps}>
                      {kind}
                    </Text>
                    <Text size={15}>{text}</Text>
                  </View>
                  <Checkbox
                    checked={loaded.picked[i]}
                    onChange={toggle}
                    accessibilityLabel={text}
                  />
                </PressableScale>
              );
            })}
          </Card>
          <Button
            label={
              count === 0
                ? 'Nothing picked'
                : `Apply ${count} ${count === 1 ? 'change' : 'changes'}`
            }
            size="xl"
            disabled={count === 0}
            onPress={apply}
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pasteBox: {
    minHeight: 64,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.chipBorder,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 14,
  },
  title: {
    paddingHorizontal: 4,
  },
  note: {
    paddingHorizontal: 4,
    lineHeight: 20,
  },
  sources: {
    flexDirection: 'row',
    gap: 8,
  },
  flex: {
    flex: 1,
  },
  card: {
    gap: 0,
    paddingVertical: 6,
  },
  caps: {
    letterSpacing: 1.2,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
});
