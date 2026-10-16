import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  type StyleProp,
  StyleSheet,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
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
  type EntryType,
  filterJournal,
  groupByDay,
  type JournalItem,
  PINNED_TYPES,
  problemCard,
  type ProblemCard,
  sessionDrops,
  standingEntries,
} from '@/journal/model';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { useAppNames } from '@/tracking/use-day-report';
import { addDays, dayOf, formatClock, formatDayLabel } from '@/time';
import {
  ArrowRightIcon,
  BottomSheet,
  Button,
  Chip,
  colors,
  fonts,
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
  const visible = removed ? items.filter((i) => i.key !== removed.key) : items;
  // All: Rules and Purpose pinned above, the rest by day. A type: just that type, by day.
  const rules = filterJournal(visible, 'rule');
  const purpose = filterJournal(visible, 'purpose')[0] ?? null;
  const feed =
    filter === null
      ? visible.filter((i) => !PINNED_TYPES.includes(i.type))
      : filterJournal(visible, filter);
  const days = groupByDay(feed);
  const loading = rows === undefined || checks === undefined || sessions === undefined;
  const total = items.length;
  const firstDay = items.reduce<string | null>(
    (min, i) => (min === null || i.day < min ? i.day : min),
    null,
  );
  const open = (item: JournalItem | null, type?: EntryType) =>
    setEditing((e) => ({ item, type, key: (e?.key ?? 0) + 1 }));
  const clock = (ts: number) => formatClock(ts, settings.timeZone);

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <View style={styles.titleText}>
          <Text serif size={34} style={styles.title}>
            Journal
          </Text>
          <Text size={13} color={colors.muted}>
            {loading
              ? ' '
              : total === 0
                ? 'No entries yet'
                : `${total} ${total === 1 ? 'entry' : 'entries'}${firstDay ? ` · since ${formatDayLabel(firstDay).split(', ')[1]}` : ''}`}
          </Text>
        </View>
        <IconButton accessibilityLabel="New entry" onPress={() => open(null, filter ?? undefined)}>
          <PlusIcon color={colors.onLight} />
        </IconButton>
      </View>
      <TypeRail
        counts={counts}
        filter={filter}
        onPick={(t) => setFilter((f) => (f === t ? null : t))}
      />
      {filter === null && !loading ? (
        <>
          <PurposeCard item={purpose} onPress={() => open(purpose, 'purpose')} />
          {rules.length > 0 ? <RulesCard rules={rules} onPress={(rule) => open(rule)} /> : null}
        </>
      ) : null}
      {/* v3: PATTERN SPOTTED · LOCAL MODEL goes here (Ollama on the Mac, not built yet). */}
    </View>
  );

  return (
    <View style={styles.root}>
      <FlatList
        data={days}
        keyExtractor={(group) => group.day}
        renderItem={({ item: group }) => (
          <DayGroup
            day={group.day}
            today={today}
            items={group.items}
            clock={clock}
            onPress={(item) => (item.rootId !== null ? open(item) : undefined)}
          />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          loading ? null : (
            <Text size={13} color={colors.muted} style={styles.empty}>
              {filter ? `NO ${RAIL.find((r) => r.type === filter)!.label} YET` : 'NOTHING ELSE YET'}
            </Text>
          )
        }
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          Platform.OS !== 'ios' && { paddingTop: insets.top + layout.screenPaddingTop },
        ]}
        initialNumToRender={6}
        windowSize={7}
        removeClippedSubviews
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

/** The five types: a count over a caps label, each with its colour dot; tap to filter. */
const RAIL: { type: EntryType; label: string; dot: string }[] = [
  { type: 'rule', label: 'RULES', dot: colors.action },
  { type: 'learning', label: 'LEARN', dot: colors.good },
  { type: 'data_drop', label: 'DROPS', dot: colors.muted },
  { type: 'problem', label: 'PROBLEMS', dot: colors.offTask },
  { type: 'purpose', label: 'PURPOSE', dot: colors.text },
];
const DOT = Object.fromEntries(RAIL.map((r) => [r.type, r.dot])) as Record<EntryType, string>;

function TypeRail({
  counts,
  filter,
  onPick,
}: {
  counts: Record<EntryType, number>;
  filter: EntryType | null;
  onPick: (type: EntryType) => void;
}) {
  return (
    <View style={styles.rail}>
      {RAIL.map(({ type, label, dot }) => {
        const selected = filter === type;
        const count = counts[type];
        return (
          <PressableScale
            key={type}
            onPress={() => onPick(type)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${label.toLowerCase()}, ${count}`}
            style={[styles.railCell, selected && styles.railSelected]}>
            <Text
              serif
              size={26}
              color={count === 0 && !selected ? '#5A5A5E' : colors.text}
              style={styles.railCount}>
              {count}
            </Text>
            <View style={styles.railLabel}>
              <View style={[styles.dot6, { backgroundColor: dot }]} />
              <Text size={9} color={selected ? colors.text : colors.muted} style={styles.caps}>
                {label}
              </Text>
            </View>
          </PressableScale>
        );
      })}
    </View>
  );
}

function PurposeCard({ item, onPress }: { item: JournalItem | null; onPress: () => void }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item ? `Purpose: ${item.text}` : 'Write your purpose'}
      style={[styles.card, !item && styles.cardDashed]}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        PURPOSE
      </Text>
      <Text serif italic size={20} color={item ? colors.text : colors.muted} style={styles.purpose}>
        {item ? item.text : 'Not written yet · tap to write'}
      </Text>
    </PressableScale>
  );
}

function RulesCard({
  rules,
  onPress,
}: {
  rules: JournalItem[];
  onPress: (rule: JournalItem) => void;
}) {
  return (
    <View style={styles.card}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {`RULES · ${rules.length}`}
      </Text>
      {rules.map((rule, i) => (
        <PressableScale
          key={rule.key}
          onPress={() => onPress(rule)}
          accessibilityRole="button"
          style={styles.ruleRow}>
          <Text serif size={22} color={colors.action} style={styles.ruleNumber}>
            {i + 1}
          </Text>
          <View style={styles.flex}>
            <Text size={16} style={styles.ruleText}>
              {rule.text}
            </Text>
            {rule.origin ? (
              <Text size={11} color={colors.muted} style={styles.caps}>
                {`FROM ${rule.origin}`}
              </Text>
            ) : null}
          </View>
        </PressableScale>
      ))}
    </View>
  );
}

/** One day: a caps header with a hairline, then that day's entries in one card. */
function DayGroup({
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
    <View style={styles.day}>
      <View style={styles.dayHeader}>
        <Text size={12} color={colors.muted} style={styles.caps}>
          {dayLabel(day, today)}
        </Text>
        <View style={styles.hairline} />
      </View>
      <View style={styles.dayCard}>
        {items.map((item, i) => {
          const divider = i > 0 ? styles.divider : null;
          const card = item.type === 'problem' ? problemCard(item) : null;
          if (card)
            return (
              <ProblemBlock
                key={item.key}
                card={card}
                item={item}
                clock={clock}
                style={divider}
                onPress={onPress}
              />
            );
          if (item.rootId === null) {
            // Data drops (sessions, checks, a recovery's causes): one quiet line.
            return (
              <View key={item.key} style={[styles.dropRow, divider]}>
                <View style={[styles.dot8, { backgroundColor: DOT[item.type] }]} />
                <Text size={14} color="#C7C7CC" numberOfLines={2} style={styles.flex}>
                  {item.text}
                </Text>
                <Text size={11} color={colors.muted} style={styles.caps} tabular>
                  {[item.origin, clock(item.ts)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            );
          }
          return (
            <PressableScale
              key={item.key}
              onPress={() => onPress(item)}
              accessibilityRole="button"
              style={[styles.entryRow, divider]}>
              <View style={[styles.dot8, styles.dotTop, { backgroundColor: DOT[item.type] }]} />
              <View style={styles.entryBody}>
                <Text size={15} style={styles.entryText}>
                  {item.text}
                </Text>
                <Text size={11} color={colors.muted} style={styles.caps} tabular>
                  {[TYPE_LABEL[item.type], item.origin, clock(item.ts)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

/** A Problem from recovery: the protocol, what it cost, the causes and the fix. */
function ProblemBlock({
  card,
  item,
  clock,
  style,
  onPress,
}: {
  card: ProblemCard;
  item: JournalItem;
  clock: (ts: number) => string;
  style: StyleProp<ViewStyle>;
  onPress: (item: JournalItem) => void;
}) {
  return (
    <PressableScale
      onPress={() => onPress(item)}
      accessibilityRole="button"
      style={[styles.problem, style]}>
      <Text size={11} color={colors.offTask} weight={600} style={styles.caps} tabular>
        {`PROBLEM · MISSED ${shortDate(card.missedDay)} · ${clock(item.ts)}`}
      </Text>
      <Text serif size={22} style={styles.problemTitle}>
        {card.protocol}
      </Text>
      {card.damage ? (
        <Text size={13} color={colors.muted} tabular>
          {card.damage}
        </Text>
      ) : null}
      {card.causes.length > 0 ? (
        <View style={styles.chips}>
          {card.causes.map((cause) => (
            <Chip key={cause} label={cause} size="sm" />
          ))}
        </View>
      ) : null}
      <View style={styles.fix}>
        <ArrowRightIcon size={16} color={colors.goodSoftText} />
        <Text size={15} style={styles.flex}>
          {card.fix}
        </Text>
      </View>
    </PressableScale>
  );
}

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

const SHEET_TYPES: { type: EntryType; label: string }[] = [
  { type: 'rule', label: 'Rule' },
  { type: 'learning', label: 'Learning' },
  { type: 'data_drop', label: 'Drop' },
  { type: 'problem', label: 'Problem' },
  { type: 'purpose', label: 'Purpose' },
];

/** Add or edit an entry: pick a type, write it, one tap to save. */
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
  const label = SHEET_TYPES.find((t) => t.type === type)!.label;
  const readOnly = item !== null && !item.editable;
  return (
    <BottomSheet
      visible={open}
      onClose={() => close()}
      onClosed={() => {
        after?.();
        onDone();
      }}>
      <Text size={12} color={colors.muted} style={styles.caps}>
        {readOnly
          ? `${TYPE_LABEL[item.type]} · FROM ${item.origin}`
          : item
            ? 'EDIT ENTRY'
            : 'NEW ENTRY'}
      </Text>
      {readOnly ? (
        // A recovery Problem: its text mirrors the saved cause and fix, so it's shown, not edited.
        <Text size={16} style={styles.readOnly}>
          {item.text}
        </Text>
      ) : (
        <>
          <View style={styles.tiles}>
            {SHEET_TYPES.map(({ type: t, label: l }) => {
              const selected = type === t;
              return (
                <PressableScale
                  key={t}
                  onPress={() => setType(t)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.tile,
                    selected && { borderColor: DOT[t], backgroundColor: colors.chip },
                  ]}>
                  <View style={[styles.dot8, { backgroundColor: DOT[t] }]} />
                  <Text
                    size={12}
                    weight={selected ? 600 : 400}
                    color={selected ? colors.text : colors.muted}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}>
                    {l}
                  </Text>
                </PressableScale>
              );
            })}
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
            label={item ? 'Save' : `Add ${label.toLowerCase()}`}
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
    gap: 16,
  },
  header: {
    gap: 12,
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
  flex: {
    flex: 1,
  },
  rail: {
    flexDirection: 'row',
    gap: 4,
    padding: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  railCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  railSelected: {
    backgroundColor: colors.chip,
    borderColor: colors.chipBorder,
  },
  railCount: {
    lineHeight: 28,
  },
  railLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dot6: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dot8: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotTop: {
    marginTop: 7,
  },
  card: {
    gap: 10,
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  cardDashed: {
    borderStyle: 'dashed',
    borderColor: colors.chipBorder,
  },
  purpose: {
    lineHeight: 25,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 12,
    minHeight: 44,
  },
  ruleNumber: {
    lineHeight: 24,
  },
  ruleText: {
    lineHeight: 22,
  },
  day: {
    gap: 8,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 4,
  },
  hairline: {
    flex: 1,
    height: 1,
    backgroundColor: colors.cardBorder,
  },
  dayCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  entryRow: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  entryBody: {
    flex: 1,
    gap: 4,
  },
  entryText: {
    lineHeight: 21,
  },
  dropRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  problem: {
    gap: 8,
    padding: 16,
  },
  problemTitle: {
    lineHeight: 26,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  fix: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: colors.goodSoftBg,
  },
  empty: {
    paddingHorizontal: 4,
    letterSpacing: 1.2,
  },
  tiles: {
    flexDirection: 'row',
    gap: 6,
  },
  tile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 64,
    paddingVertical: 10,
    paddingHorizontal: 2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.background,
  },
  readOnly: {
    lineHeight: 23,
  },
  input: {
    minHeight: 110,
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.background,
    color: colors.text,
    fontFamily: fonts.serif,
    fontSize: 22,
    lineHeight: 28,
    textAlignVertical: 'top',
  },
});
