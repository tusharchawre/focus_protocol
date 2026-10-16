import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { loadPhoneOnChecks } from '@/db/repos/junk';
import {
  addEntry,
  deleteEntry,
  loadJournalRows,
  loadSessionDrops,
  reviseEntry,
} from '@/db/repos/journal';
import { useDbQuery } from '@/db/use-db-query';
import { useToday } from '@/hooks/use-today';
import { useVisited } from '@/hooks/use-visited';
import {
  checkDrops,
  countByType,
  ENTRY_TYPES,
  type EntryType,
  filterJournal,
  type JournalItem,
  sessionDrops,
  standingEntries,
} from '@/journal/model';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { useAppNames } from '@/tracking/use-day-report';
import { dayOf, formatClock } from '@/time';
import {
  BottomSheet,
  Button,
  Chip,
  colors,
  fontFamily,
  IconButton,
  layout,
  PlusIcon,
  PressableScale,
  radius,
  Text,
  UndoToast,
} from '@/ui';

const UNDO_MS = 4000;

const TYPE_LABEL: Record<EntryType, string> = {
  rule: 'RULE',
  learning: 'LEARNING',
  data_drop: 'DATA DROP',
  problem: 'PROBLEM',
  purpose: 'PURPOSE',
};

/**
 * Journal (design/screens/08, restyled): Rules, Learnings, Data drops, Problems, Purpose, newest
 * first. Typed entries are stored (append-only); data drops from phone-on checks and session
 * notes are derived. A virtualized list, since data drops pile up.
 */
export default function JournalScreen() {
  // Loads on the first visit, not at launch (see useVisited).
  return useVisited() ? (
    <JournalScreenContent />
  ) : (
    <View style={{ flex: 1, backgroundColor: colors.background }} />
  );
}

function JournalScreenContent() {
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const settings = useSettings();
  const config = dayConfig(settings);
  const today = useToday();
  const [filter, setFilter] = useState<EntryType | null>(null);
  const [editing, setEditing] = useState<{ item: JournalItem | null; key: number } | null>(null);
  // A deleted entry goes at once; its reversal row is written when the Undo toast times out.
  const [removed, setRemoved] = useState<JournalItem | null>(null);
  const pending = useRef<{ rootId: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const commitDelete = () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    void deleteEntry(db, p.rootId);
  };
  // Leaving the screen (or the app reloading it) still deletes what was deleted.
  useEffect(() => commitDelete, []); // eslint-disable-line react-hooks/exhaustive-deps
  const remove = (item: JournalItem) => {
    commitDelete();
    if (!item.rootId) return;
    const rootId = item.rootId;
    pending.current = {
      rootId,
      timer: setTimeout(() => {
        commitDelete();
        setRemoved(null);
      }, UNDO_MS),
    };
    setRemoved(item);
  };
  const undoRemove = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    setRemoved(null);
  };

  const rows = useDbQuery('journal-rows', loadJournalRows, ['journal']);
  const checks = useDbQuery(
    'journal-checks',
    (db) => loadPhoneOnChecks(db, '0000-01-01', '9999-12-31'),
    ['checks'],
  );
  const sessions = useDbQuery('journal-sessions', loadSessionDrops, ['sessions']);
  const names = useAppNames([...new Set((checks ?? []).map((c) => c.app))]);

  const items = [
    ...standingEntries(rows ?? []),
    ...checkDrops(
      checks ?? [],
      (app) => names.get(app) ?? app.split('.').at(-1) ?? app,
      (ts) => formatClock(ts, settings.timeZone),
    ),
    ...sessionDrops(sessions ?? [], (ts) => dayOf(ts, config)),
  ];
  const counts = countByType(items);
  const shown = filterJournal(removed ? items.filter((i) => i.key !== removed.key) : items, filter);
  const loading = rows === undefined || checks === undefined || sessions === undefined;

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text serif size={34} style={styles.title}>
          Journal
        </Text>
        <IconButton
          accessibilityLabel="New entry"
          onPress={() => setEditing((e) => ({ item: null, key: (e?.key ?? 0) + 1 }))}>
          <PlusIcon color={colors.onLight} />
        </IconButton>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}>
        <Chip
          label="All"
          variant={filter === null ? 'selected' : 'default'}
          onPress={() => setFilter(null)}
        />
        {ENTRY_TYPES.map(({ type, label }) => (
          <Chip
            key={type}
            label={counts[type] > 0 ? `${label} ${counts[type]}` : label}
            variant={filter === type ? 'selected' : 'default'}
            onPress={() => setFilter((f) => (f === type ? null : type))}
          />
        ))}
      </ScrollView>
      {/* v3: PATTERN SPOTTED · LOCAL MODEL goes here (Ollama on the Mac, not built yet). */}
    </View>
  );

  return (
    <View style={styles.root}>
      <FlatList
        data={shown}
        keyExtractor={(item) => item.key}
        renderItem={({ item }) => (
          <Entry
            item={item}
            timeZone={settings.timeZone}
            today={today}
            onPress={
              item.editable
                ? () => setEditing((e) => ({ item, key: (e?.key ?? 0) + 1 }))
                : undefined
            }
          />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          loading ? null : (
            <Text size={14} color={colors.muted} style={styles.empty}>
              {filter ? 'Nothing here yet' : 'No entries yet'}
            </Text>
          )
        }
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          Platform.OS !== 'ios' && { paddingTop: insets.top + layout.screenPaddingTop },
        ]}
        initialNumToRender={12}
        windowSize={7}
        removeClippedSubviews
      />
      {editing ? (
        <EntrySheet
          key={editing.key}
          item={editing.item}
          onDone={() => setEditing(null)}
          onSave={async (type, text) => {
            if (editing.item?.rootId) await reviseEntry(db, editing.item.rootId, { type, text });
            else await addEntry(db, { type, text, day: today });
          }}
          onDelete={
            editing.item?.rootId
              ? async () => {
                  remove(editing.item!);
                }
              : undefined
          }
        />
      ) : null}
      {removed ? (
        <UndoToast
          key={removed.key}
          durationMs={UNDO_MS}
          message={`Deleted · ${TYPE_LABEL[removed.type]}`}
          onUndo={undoRemove}
          onDismiss={() => {
            commitDelete();
            setRemoved(null);
          }}
        />
      ) : null}
    </View>
  );
}

function Entry({
  item,
  timeZone,
  today,
  onPress,
}: {
  item: JournalItem;
  timeZone: string;
  today: string;
  onPress?: () => void;
}) {
  const when = `${item.day === today ? 'TODAY' : shortDate(item.day)} · ${formatClock(item.ts, timeZone)}`;
  const meta = [when, TYPE_LABEL[item.type], item.origin].filter(Boolean).join(' · ');
  return (
    <PressableScale
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={styles.entry}>
      <Text size={12} color={colors.muted} style={styles.caps} tabular numberOfLines={1}>
        {meta}
      </Text>
      <Text size={15} style={styles.entryText}>
        {item.text}
      </Text>
    </PressableScale>
  );
}

/** "16 OCT". */
function shortDate(day: string) {
  const [, m, d] = day.split('-').map(Number);
  const months = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
  ];
  return `${d} ${months[m - 1]}`;
}

/** Add or edit an entry: type and text, saved in one tap. */
function EntrySheet({
  item,
  onSave,
  onDelete,
  onDone,
}: {
  item: JournalItem | null;
  onSave: (type: EntryType, text: string) => Promise<void>;
  onDelete?: () => Promise<void>;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [type, setType] = useState<EntryType>(item?.type ?? 'learning');
  const [text, setText] = useState(item?.text ?? '');
  const [after, setAfter] = useState<(() => Promise<void>) | null>(null);
  const close = (then?: () => Promise<void>) => {
    if (then) setAfter(() => then);
    setOpen(false);
  };
  return (
    <BottomSheet
      visible={open}
      onClose={() => close()}
      onClosed={() => {
        after?.();
        onDone();
      }}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {item ? 'EDIT ENTRY' : 'NEW ENTRY'}
      </Text>
      <View style={styles.typeChips}>
        {ENTRY_TYPES.map(({ type: t, label }) => (
          <Chip
            key={t}
            label={label}
            variant={type === t ? 'selected' : 'default'}
            onPress={() => setType(t)}
          />
        ))}
      </View>
      <TextInput
        value={text}
        onChangeText={setText}
        autoFocus={!item}
        multiline
        placeholder="One line"
        placeholderTextColor={colors.muted}
        selectionColor={colors.action}
        keyboardAppearance="dark"
        accessibilityLabel="Entry"
        style={styles.input}
      />
      <Button
        label={item ? 'Save' : 'Add'}
        size="xl"
        disabled={text.trim() === ''}
        onPress={() => close(() => onSave(type, text))}
      />
      {onDelete ? (
        <Button label="Delete" variant="ghost" size="lg" onPress={() => close(onDelete)} />
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingTop: layout.screenPaddingTop,
    paddingHorizontal: layout.screenPaddingX,
    paddingBottom: 120,
    gap: 10,
  },
  header: {
    gap: 14,
    paddingBottom: 4,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  title: {
    lineHeight: 37,
  },
  chips: {
    gap: 8,
    paddingHorizontal: 4,
  },
  caps: {
    letterSpacing: 1.2,
  },
  entry: {
    gap: 6,
    padding: 16,
    borderRadius: radius.card - 4,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  entryText: {
    lineHeight: 21,
  },
  empty: {
    paddingHorizontal: 4,
    paddingTop: 8,
  },
  typeChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  input: {
    minHeight: 96,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.background,
    color: colors.text,
    fontFamily: fontFamily(400),
    fontSize: 16,
    textAlignVertical: 'top',
  },
});
