import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { loadPhoneOnChecks } from '@/db/repos/junk';
import { loadJunkReasons } from '@/db/repos/reasons';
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
  reasonDrops,
  type EntryType,
  filterJournal,
  groupByDay,
  type JournalItem,
  PINNED_TYPES,
  problemCard,
  sessionDrops,
  standingEntries,
} from '@/journal/model';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayWindow } from '@/tracking/derive';
import { useAppNames } from '@/tracking/use-day-report';
import { addDays, dayOf, formatClock, formatDayLabel } from '@/time';
import {
  BottomSheet,
  Button,
  colors,
  fonts,
  IconButton,
  layout,
  motion,
  PlusIcon,
  PressableScale,
  radius,
  Text,
  UnderlineTabs,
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

type Filter = EntryType | 'all';
const TABS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'rule', label: 'Rules' },
  { value: 'learning', label: 'Learnings' },
  { value: 'data_drop', label: 'Drops' },
  { value: 'problem', label: 'Problems' },
  { value: 'purpose', label: 'Purpose' },
];

/** The list's rows: the pinned bits (on All), then one card per day. */
type Row =
  | { kind: 'purpose'; key: string; item: JournalItem | null }
  | { kind: 'rules'; key: string; rules: JournalItem[] }
  | { kind: 'day'; key: string; day: string; items: JournalItem[] };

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
  const [tab, setTab] = useState<Filter>('all');
  const filter = tab === 'all' ? null : tab;
  const [editing, setEditing] = useState<{
    item: JournalItem | null;
    type?: EntryType;
    key: number;
  } | null>(null);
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
    [],
  );
  const reasons = useDbQuery(
    'journal-reasons',
    (db) => loadJunkReasons(db, '0000-01-01', '9999-12-31'),
    ['reasons'],
  );
  const sessions = useDbQuery('journal-sessions', loadSessionDrops, ['sessions']);
  const names = useAppNames([
    ...new Set([...(checks ?? []), ...(reasons ?? [])].map((c) => c.app)),
  ]);
  const appLabel = (app: string) => names.get(app) ?? app.split('.').at(-1) ?? app;

  const items = [
    ...standingEntries(rows ?? []),
    ...reasonDrops(
      reasons ?? [],
      (day) => dayWindow(day, config).end,
      appLabel,
      (ts) => formatClock(ts, settings.timeZone),
    ),
    ...checkDrops(checks ?? [], appLabel, (ts) => formatClock(ts, settings.timeZone)),
    ...sessionDrops(sessions ?? [], (ts) => dayOf(ts, config)),
  ];
  const visible = removed ? items.filter((i) => i.key !== removed.key) : items;
  // All: Purpose and Rules on top (they stand), then the rest by day. A type: that type, by day.
  const rules = filterJournal(visible, 'rule');
  const purpose = filterJournal(visible, 'purpose')[0] ?? null;
  const feed =
    filter === null
      ? visible.filter((i) => !PINNED_TYPES.includes(i.type))
      : filterJournal(visible, filter);
  const loading =
    rows === undefined || checks === undefined || reasons === undefined || sessions === undefined;
  const list: Row[] = loading
    ? []
    : [
        ...(filter === null
          ? [
              { kind: 'purpose' as const, key: 'purpose', item: purpose },
              ...(rules.length > 0 ? [{ kind: 'rules' as const, key: 'rules', rules }] : []),
            ]
          : []),
        ...groupByDay(feed).map((g) => ({
          kind: 'day' as const,
          key: `day:${g.day}`,
          day: g.day,
          items: g.items,
        })),
      ];
  const total = items.length;
  const open = (item: JournalItem | null, type?: EntryType) =>
    setEditing((e) => ({ item, type, key: (e?.key ?? 0) + 1 }));
  const openItem = (item: JournalItem) => (item.rootId !== null ? open(item) : undefined);
  const clock = (ts: number) => formatClock(ts, settings.timeZone);

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <Text serif size={34} style={styles.title}>
            Journal
          </Text>
          <Text size={13} color={colors.muted} tabular>
            {loading
              ? ' '
              : total === 0
                ? 'Nothing yet'
                : `${total} ${total === 1 ? 'entry' : 'entries'}`}
          </Text>
        </View>
        <IconButton accessibilityLabel="New entry" onPress={() => open(null, filter ?? undefined)}>
          <PlusIcon color={colors.onLight} />
        </IconButton>
      </View>
      <UnderlineTabs tabs={TABS} value={tab} onChange={setTab} accessibilityLabel="Show" />
    </View>
  );

  return (
    <View style={styles.root}>
      <Animated.FlatList
        data={list}
        // Rows are new per tab, so a tab's list fades in rather than reshuffling under the
        // finger. Not a new list (key={tab}): that remounted the header and its tabs, which
        // lost their scroll and underline and jumped.
        keyExtractor={(row) => `${tab}:${row.key}`}
        itemLayoutAnimation={motion.layout}
        renderItem={({ item: row, index }) => (
          <Animated.View entering={motion.enterItem(Math.min(index, 6))}>
            {row.kind === 'purpose' ? (
              <Purpose item={row.item} onPress={() => open(row.item, 'purpose')} />
            ) : row.kind === 'rules' ? (
              <Rules rules={row.rules} onPress={openItem} />
            ) : (
              <Day day={row.day} today={today} items={row.items} clock={clock} onPress={openItem} />
            )}
          </Animated.View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          loading ? null : (
            <Animated.View entering={FadeIn.duration(motion.durations.slow)}>
              <Text size={13} color={colors.muted} style={styles.empty}>
                Nothing here yet
              </Text>
            </Animated.View>
          )
        }
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          Platform.OS !== 'ios' && { paddingTop: insets.top + layout.screenPaddingTop },
        ]}
        initialNumToRender={6}
        windowSize={7}
      />
      {editing ? (
        <EntrySheet
          key={editing.key}
          item={editing.item}
          initialType={editing.type}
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
          message={`Deleted · ${TYPE_LABEL[removed.type].toLowerCase()}`}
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

/** Purpose: one serif italic line, the way the anchor sits on Today. */
function Purpose({ item, onPress }: { item: JournalItem | null; onPress: () => void }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item ? `Purpose: ${item.text}` : 'Write your purpose'}
      style={styles.purpose}>
      <Text size={11} color={colors.muted} style={styles.caps}>
        PURPOSE
      </Text>
      <Text
        serif
        italic
        size={24}
        color={item ? colors.text : '#5A5A5E'}
        style={styles.purposeText}>
        {item ? item.text : 'Unwritten'}
      </Text>
    </PressableScale>
  );
}

/** Rules in force, numbered; one card, hairlines between. */
function Rules({ rules, onPress }: { rules: JournalItem[]; onPress: (rule: JournalItem) => void }) {
  return (
    <View style={styles.section}>
      <Text size={11} color={colors.muted} style={[styles.caps, styles.sectionLabel]}>
        RULES
      </Text>
      <View style={styles.card}>
        {rules.map((rule, i) => (
          <PressableScale
            key={rule.key}
            onPress={() => onPress(rule)}
            accessibilityRole="button"
            style={[styles.ruleRow, i > 0 && styles.divider]}>
            <Text serif size={20} color={colors.muted} style={styles.ruleNumber} tabular>
              {String(i + 1).padStart(2, '0')}
            </Text>
            <Text size={16} style={styles.ruleText}>
              {rule.text}
            </Text>
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

/** One day: a quiet label, then its entries in one card. */
function Day({
  day,
  today,
  items,
  clock,
  onPress,
}: {
  day: string;
  today: string;
  items: JournalItem[];
  clock: (ts: number) => string;
  onPress: (item: JournalItem) => void;
}) {
  return (
    <View style={styles.section}>
      <Text size={11} color={colors.muted} style={[styles.caps, styles.sectionLabel]}>
        {dayLabel(day, today)}
      </Text>
      <View>
        {items.map((item, i) => (
          <Animated.View
            key={item.key}
            layout={motion.layout}
            exiting={motion.fadeOut}
            style={i > 0 && styles.rowDivider}>
            <EntryRow item={item} clock={clock} onPress={onPress} />
          </Animated.View>
        ))}
      </View>
    </View>
  );
}

function EntryRow({
  item,
  clock,
  onPress,
}: {
  item: JournalItem;
  clock: (ts: number) => string;
  onPress: (item: JournalItem) => void;
}) {
  const card = item.type === 'problem' ? problemCard(item) : null;
  const stored = item.rootId !== null;
  // A data drop says where it came from (SESSION, PHONE-ON CHECK); a typed entry, its type.
  const meta = [card || !stored ? null : TYPE_LABEL[item.type], item.origin, clock(item.ts)]
    .filter(Boolean)
    .join(' · ');
  const edge = card ? colors.offTask : stored ? EDGE[item.type] : colors.chipBorder;
  return (
    <PressableScale
      onPress={() => onPress(item)}
      disabled={!stored}
      accessibilityRole={stored ? 'button' : undefined}
      style={styles.row}>
      <View style={[styles.edge, { backgroundColor: edge }]} />
      <View style={styles.rowBody}>
        {card ? (
          <>
            <Text size={11} color={colors.offTask} style={styles.caps} tabular>
              {`MISSED ${shortDate(card.missedDay)} · ${clock(item.ts)}`}
            </Text>
            <Text serif size={21} style={styles.problemTitle}>
              {card.protocol}
            </Text>
            <Text size={13} color={colors.muted} tabular>
              {[card.damage, card.causes.join(', ')].filter(Boolean).join(' · ')}
            </Text>
            <Text size={15} color={colors.good} style={styles.fix}>
              {`→ ${card.fix}`}
            </Text>
          </>
        ) : (
          <>
            <Text
              size={stored ? 16 : 14}
              color={stored ? colors.text : colors.muted}
              style={stored ? styles.text : undefined}>
              {item.text}
            </Text>
            <Text size={11} color={stored ? colors.muted : '#5A5A5E'} style={styles.caps} tabular>
              {meta}
            </Text>
          </>
        )}
      </View>
    </PressableScale>
  );
}

/** The thin edge beside an entry says its kind at a glance. */
const EDGE: Record<EntryType, string> = {
  learning: colors.good,
  rule: colors.action,
  problem: colors.offTask,
  purpose: colors.text,
  data_drop: colors.chipBorder,
};

/** "TODAY", "YESTERDAY", "WED 14 OCT". */
function dayLabel(day: string, today: string) {
  if (day === today) return 'TODAY';
  if (day === addDays(today, -1)) return 'YESTERDAY';
  return formatDayLabel(day).replace(',', '').toUpperCase();
}

/** "16 OCT". */
function shortDate(day: string) {
  return formatDayLabel(day).split(', ')[1].toUpperCase();
}

const SHEET_TABS: { value: EntryType; label: string }[] = [
  { value: 'learning', label: 'Learning' },
  { value: 'rule', label: 'Rule' },
  { value: 'problem', label: 'Problem' },
  { value: 'data_drop', label: 'Drop' },
  { value: 'purpose', label: 'Purpose' },
];

/** Add or edit an entry: what kind, the words, save. */
function EntrySheet({
  item,
  initialType,
  onSave,
  onDelete,
  onDone,
}: {
  item: JournalItem | null;
  initialType?: EntryType;
  onSave: (type: EntryType, text: string) => Promise<void>;
  onDelete?: () => Promise<void>;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [type, setType] = useState<EntryType>(item?.type ?? initialType ?? 'learning');
  const [text, setText] = useState(item?.text ?? '');
  const [after, setAfter] = useState<(() => Promise<void>) | null>(null);
  const close = (then?: () => Promise<void>) => {
    if (then) setAfter(() => then);
    setOpen(false);
  };
  const label = SHEET_TABS.find((t) => t.value === type)!.label;
  // A recovery Problem's text mirrors its saved cause and fix: shown, deleted, not edited.
  const readOnly = item !== null && !item.editable;
  return (
    <BottomSheet
      visible={open}
      onClose={() => close()}
      onClosed={() => {
        after?.();
        onDone();
      }}>
      {readOnly ? (
        <>
          <Text size={11} color={colors.muted} style={styles.caps}>
            {`${TYPE_LABEL[item.type]} · FROM ${item.origin}`}
          </Text>
          <Text size={16} style={styles.text}>
            {item.text}
          </Text>
        </>
      ) : (
        <>
          <UnderlineTabs
            tabs={SHEET_TABS}
            value={type}
            onChange={setType}
            size={14}
            fadeColor={colors.card}
          />
          <TextInput
            value={text}
            onChangeText={setText}
            autoFocus={!item}
            multiline
            placeholder={label}
            placeholderTextColor="#5A5A5E"
            selectionColor={colors.action}
            keyboardAppearance="dark"
            accessibilityLabel={label}
            style={styles.input}
          />
          <Button
            label={item ? 'Save' : 'Add'}
            size="xl"
            disabled={text.trim() === ''}
            onPress={() => close(() => onSave(type, text))}
          />
        </>
      )}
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
    gap: 22,
  },
  header: {
    gap: 6,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  titleText: {
    gap: 2,
  },
  title: {
    lineHeight: 37,
  },
  caps: {
    letterSpacing: 1.2,
  },
  purpose: {
    gap: 6,
    paddingHorizontal: 4,
    paddingTop: 6,
  },
  purposeText: {
    lineHeight: 30,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    paddingHorizontal: 4,
  },
  card: {
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.chipBorder,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 14,
    minHeight: 56,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  ruleNumber: {
    lineHeight: 22,
  },
  ruleText: {
    flex: 1,
    lineHeight: 22,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
    minHeight: 56,
    paddingVertical: 14,
  },
  rowBody: {
    flex: 1,
    gap: 6,
  },
  edge: {
    width: 3,
    borderRadius: 2,
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  text: {
    lineHeight: 22,
  },
  problemTitle: {
    lineHeight: 25,
  },
  fix: {
    lineHeight: 21,
    paddingTop: 2,
  },
  empty: {
    paddingHorizontal: 4,
  },
  input: {
    minHeight: 120,
    paddingVertical: 4,
    paddingHorizontal: 4,
    color: colors.text,
    fontFamily: fonts.serif,
    fontSize: 26,
    lineHeight: 32,
    textAlignVertical: 'top',
  },
});
