import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { duration, shortDay } from '@/components/day-report/format';
import { notifyDbChanged } from '@/db/events';
import { confirmWindow, undoConfirmation } from '@/db/repos/answers';
import { useSettings } from '@/settings/provider';
import type { Interval } from '@/tracking/derive';
import { type Decision, sameWindow } from '@/tracking/focus';
import { type Day, formatClock } from '@/time';
import {
  BigNumber,
  BottomSheet,
  Button,
  CheckIcon,
  Chip,
  Collapse,
  COLLAPSE_MS,
  colors,
  haptic,
  Keypad,
  MinusIcon,
  motion,
  PressableScale,
  Text,
  UndoToast,
} from '@/ui';

/** An Unconfirmed window and the day it belongs to. */
export type WindowItem = { day: Day; window: Interval };

const TOAST_MS = 4000;
const PRESETS = [30, 60, 120];
const MAX_DIGITS = 3;
/** The answered row shows its stamp this long before it folds away. */
const STAMP_MS = 520;
/** Screens reload this long after the last answer, so a run of quick answers is one reload. */
const REFRESH_MS = 900;
/** Rows bleed this far past their container, so the stamp's fill has room around the text. */
const BLEED = 10;
const ROW_GAP = 4;

// Plain configs: worklets can only capture serializable values.
const SWEEP = {
  duration: 260,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
const POP = { damping: 13, stiffness: 280, mass: 0.6, reduceMotion: ReduceMotion.System };

const minutesOf = (w: Interval) => Math.round((w.end - w.start) / 60_000);
const keyOf = (i: WindowItem) => `${i.day}:${i.window.start}`;

/** "12:20–18:40 · 6h 20m". */
function useWindowLabel() {
  const { timeZone } = useSettings();
  return (w: Interval) =>
    `${formatClock(w.start, timeZone)}–${formatClock(w.end, timeZone)} · ${duration(minutesOf(w))}`;
}

// ─── Answers in flight ───────────────────────────────────────────────────────
// Shared by Today and the Activity sheet. An answer shows at once: the row stamps, folds away,
// and stays hidden, while the database write goes on behind it and the screens reload once the
// answering stops. Undo puts the row straight back the same way.

type Stamp = { decision: Decision; minutes: number | null };
type AnswerState = {
  /** Rows answering right now: their stamp plays. */
  stamps: ReadonlyMap<string, Stamp>;
  /** Answered: hidden even before the reload says so. */
  hidden: ReadonlySet<string>;
  /** Undone: shown even before the reload says so. */
  restored: ReadonlyMap<string, WindowItem>;
};

let answerState: AnswerState = { stamps: new Map(), hidden: new Set(), restored: new Map() };
const listeners = new Set<() => void>();

function update(change: (s: AnswerState) => Partial<AnswerState>) {
  answerState = { ...answerState, ...change(answerState) };
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const useAnswerState = () => useSyncExternalStore(subscribe, () => answerState);

const withKey = <V,>(map: ReadonlyMap<string, V>, key: string, value: V) =>
  new Map(map).set(key, value);
const withoutKey = <V,>(map: ReadonlyMap<string, V>, key: string) => {
  const next = new Map(map);
  next.delete(key);
  return next;
};

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => notifyDbChanged('answers'), REFRESH_MS);
}

/**
 * The windows to show: the loaded ones minus those just answered, plus those just undone
 * (`scope` picks which undone ones belong in this list). Today first, then newest day first.
 */
export function useVisibleWindows(
  items: WindowItem[],
  scope: (item: WindowItem) => boolean = () => true,
): WindowItem[] {
  const { hidden, restored } = useAnswerState();
  const visible = items.filter((i) => !hidden.has(keyOf(i)));
  for (const item of restored.values()) {
    if (!scope(item) || hidden.has(keyOf(item))) continue;
    if (visible.some((i) => i.day === item.day && sameWindow(i.window, item.window))) continue;
    visible.push(item);
  }
  return visible.sort((a, b) =>
    a.day === b.day ? a.window.start - b.window.start : a.day < b.day ? 1 : -1,
  );
}

type Sheet = { item: WindowItem; mode: 'choose' | 'partial'; open: boolean; key: number };

/**
 * Answers Unconfirmed windows: the rows' Focus / Partial / Not focus, the Partial keypad sheet,
 * the choice sheet a tap on the Timeline opens, and the Undo toast. Render `sheet` anywhere and
 * `toast` at the screen's root (it floats at the bottom).
 */
export function useWindowAnswers() {
  const db = useSQLiteContext();
  const label = useWindowLabel();
  const [last, setLast] = useState<{ id: number; item: WindowItem; message: string } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // The sheet closes first; its answer is written after (onClosed), so the row it answers
  // can't disappear under an open sheet.
  const pending = useRef<{ decision: Decision; minutes: number | null } | null>(null);

  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [last]);

  const answer = (item: WindowItem, decision: Decision, minutes: number | null = null) => {
    const key = keyOf(item);
    // A second tap while the stamp plays changes nothing.
    if (answerState.stamps.has(key) || answerState.hidden.has(key)) return;
    update((s) => ({ stamps: withKey(s.stamps, key, { decision, minutes }) }));
    haptic.select();
    const saved = confirmWindow(db, {
      day: item.day,
      window: item.window,
      decision,
      minutes,
      notify: false,
    });
    // Stamp, then fold the row away, then offer Undo.
    setTimeout(() => {
      update((s) => ({
        stamps: withoutKey(s.stamps, key),
        hidden: new Set(s.hidden).add(key),
        restored: withoutKey(s.restored, key),
      }));
    }, STAMP_MS);
    setTimeout(async () => {
      const id = await saved;
      const message =
        decision === 'focus'
          ? `Focus · ${label(item.window)}`
          : decision === 'partial'
            ? `Focus ${duration(minutes ?? 0)} of ${duration(minutesOf(item.window))}`
            : `Not focus · ${label(item.window)}`;
      setLast({ id, item, message });
      refreshSoon();
    }, STAMP_MS + COLLAPSE_MS);
  };

  const undo = () => {
    if (!last) return;
    const key = keyOf(last.item);
    undoConfirmation(db, last.id, { notify: false }).then(refreshSoon);
    update((s) => {
      const hidden = new Set(s.hidden);
      hidden.delete(key);
      return { hidden, restored: withKey(s.restored, key, last.item) };
    });
    setLast(null);
  };

  const open = (item: WindowItem, mode: Sheet['mode']) =>
    setSheet((s) => ({ item, mode, open: true, key: (s?.key ?? 0) + 1 }));
  const close = (choice?: { decision: Decision; minutes: number | null }) => {
    pending.current = choice ?? null;
    setSheet((s) => (s ? { ...s, open: false } : s));
  };

  const sheetView = sheet ? (
    <AnswerSheet
      key={sheet.key}
      item={sheet.item}
      startMode={sheet.mode}
      visible={sheet.open}
      onClose={() => close()}
      onAnswer={(decision, minutes) => close({ decision, minutes })}
      onClosed={() => {
        const choice = pending.current;
        pending.current = null;
        const item = sheet.item;
        setSheet(null);
        if (choice) answer(item, choice.decision, choice.minutes);
      }}
    />
  ) : null;

  const toast = last ? (
    <Animated.View entering={motion.toastIn} exiting={motion.toastOut}>
      <UndoToast
        key={last.id}
        durationMs={TOAST_MS}
        onDismiss={() => setLast(null)}
        message={last.message}
        onUndo={undo}
      />
    </Animated.View>
  ) : null;

  return {
    /** Focus or Not focus straight from a row. */
    answer,
    /** The toast's Undo. */
    undo,
    /** Partial from a row: the keypad sheet. */
    askPartial: (item: WindowItem) => open(item, 'partial'),
    /** A tap on hatched Timeline bars: the three choices in a sheet. */
    ask: (item: WindowItem) => open(item, 'choose'),
    sheet: sheetView,
    toast,
  };
}

type Answers = ReturnType<typeof useWindowAnswers>;

/** `gen` changes when a folding row is opened again, so it starts fresh. */
type Entry = { item: WindowItem; key: string; open: boolean; appear: boolean; gen: number };

/**
 * Keeps rows that left the list on screen while they fold away, at their place; rows that join
 * open in at theirs.
 */
function useEntries(shown: WindowItem[]) {
  const [entries, setEntries] = useState<Entry[]>(() =>
    shown.map((item) => ({ item, key: keyOf(item), open: true, appear: false, gen: 0 })),
  );
  const shownKeys = shown.map(keyOf).join('|');
  const [lastKeys, setLastKeys] = useState(shownKeys);
  if (shownKeys !== lastKeys) {
    setLastKeys(shownKeys);
    setEntries((current) => {
      const next: Entry[] = shown.map((item) => {
        const key = keyOf(item);
        const had = current.find((e) => e.key === key);
        if (!had) return { item, key, open: true, appear: true, gen: 0 };
        return { ...had, item, open: true, gen: had.open ? had.gen : had.gen + 1 };
      });
      current.forEach((entry, index) => {
        if (shown.some((i) => keyOf(i) === entry.key)) return;
        next.splice(Math.min(index, next.length), 0, { ...entry, open: false });
      });
      return next;
    });
  }
  const remove = (key: string) =>
    setEntries((current) => current.filter((e) => e.key !== key || e.open));
  return { entries, remove };
}

/**
 * One row per Unconfirmed window (12:20–18:40 · 6h 20m, then Focus / Partial / Not focus), at
 * most `max`, then "+N more". Answering stamps the row, folds it away and lets the next one in;
 * Undo opens it again. With `title`, a header that folds away with the last row. `gap` is the
 * parent's gap, so the whole block can fold away cleanly too.
 */
export function UnconfirmedRows({
  items,
  answers,
  max = Infinity,
  onMore,
  showDay = false,
  title,
  gap = 0,
}: {
  /** From useVisibleWindows. */
  items: WindowItem[];
  answers: Answers;
  max?: number;
  onMore?: () => void;
  /** Label each row with its day (the Activity sheet lists earlier days too). */
  showDay?: boolean;
  /** "UNCONFIRMED · 7"; without it each row says UNCONFIRMED itself. */
  title?: (count: number) => string;
  gap?: number;
}) {
  const label = useWindowLabel();
  const { stamps } = useAnswerState();
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  const { entries, remove } = useEntries(shown);

  // The block stays while its last row folds away, then goes.
  const visible = items.length > 0;
  const [present, setPresent] = useState(visible);
  const [appear, setAppear] = useState(false);
  if (visible && !present) {
    setPresent(true);
    setAppear(true);
  }
  if (!present) return null;

  return (
    <Collapse
      open={visible}
      appear={appear}
      gap={gap}
      onClosed={() => setPresent(false)}
      style={styles.bleed}>
      {title ? (
        <Text size={12} color={colors.muted} style={[styles.caps, styles.title]} tabular>
          {title(items.length)}
        </Text>
      ) : null}
      <View style={styles.rows}>
        {entries.map((entry) => (
          <Collapse
            key={entry.key}
            open={entry.open}
            appear={entry.appear}
            gap={ROW_GAP}
            onClosed={() => remove(entry.key)}>
            <Row
              key={entry.gen}
              item={entry.item}
              label={[
                title ? null : 'UNCONFIRMED',
                showDay ? shortDay(entry.item.day).toUpperCase() : null,
                label(entry.item.window),
              ]
                .filter(Boolean)
                .join(' · ')}
              stamp={stamps.get(entry.key) ?? null}
              answers={answers}
            />
          </Collapse>
        ))}
        <Collapse open={more > 0} gap={ROW_GAP}>
          <PressableScale onPress={onMore} accessibilityRole="button" style={styles.more}>
            <Text size={13} color={colors.action} tabular>
              +{Math.max(more, 1)} more
            </Text>
          </PressableScale>
        </Collapse>
      </View>
    </Collapse>
  );
}

/**
 * One window and its three answers. Answered, a fill sweeps across it and the choices give way
 * to the answer ("FOCUS · 6h" with a check), before the list folds it away.
 */
function Row({
  item,
  label,
  stamp,
  answers,
}: {
  item: WindowItem;
  label: string;
  stamp: Stamp | null;
  answers: Answers;
}) {
  const fill = useSharedValue(0);
  const pop = useSharedValue(0);
  // The last stamp stays drawn while the row folds away, after the stamp itself has ended.
  const [shownStamp, setShownStamp] = useState(stamp);
  if (stamp && stamp !== shownStamp) setShownStamp(stamp);

  useEffect(() => {
    if (stamp) {
      fill.set(withTiming(1, SWEEP));
      pop.set(withDelay(90, withSpring(1, POP)));
    }
  }, [stamp, fill, pop]);

  const fillStyle = useAnimatedStyle(() => ({
    opacity: fill.get() > 0 ? 1 : 0,
    transform: [{ scaleX: fill.get() }],
  }));
  const choicesStyle = useAnimatedStyle(() => ({
    opacity: 1 - pop.get(),
    transform: [{ translateY: -6 * pop.get() }],
  }));
  const resultStyle = useAnimatedStyle(() => ({
    opacity: pop.get(),
    transform: [{ translateY: 8 * (1 - pop.get()) }, { scale: 0.9 + 0.1 * pop.get() }],
  }));

  const answered = shownStamp;
  const good = answered?.decision !== 'not';
  const total = minutesOf(item.window);
  const result = !answered
    ? ''
    : answered.decision === 'focus'
      ? `FOCUS · ${duration(total)}`
      : answered.decision === 'partial'
        ? `FOCUS · ${duration(answered.minutes ?? 0)} OF ${duration(total)}`
        : 'NOT FOCUS · OFF';

  return (
    <View style={styles.row}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.fill,
          { backgroundColor: good ? colors.goodSoftBg : colors.chip },
          fillStyle,
        ]}
      />
      <Text size={12} color={colors.muted} style={styles.caps} tabular numberOfLines={1}>
        {label}
      </Text>
      <View>
        <Animated.View
          style={[styles.choices, choicesStyle]}
          pointerEvents={answered ? 'none' : 'auto'}>
          <Chip label="Focus" variant="good" onPress={() => answers.answer(item, 'focus')} />
          <Chip label="Partial" onPress={() => answers.askPartial(item)} />
          <Chip label="Not focus" variant="dashed" onPress={() => answers.answer(item, 'not')} />
        </Animated.View>
        {answered ? (
          <Animated.View pointerEvents="none" style={[styles.result, resultStyle]}>
            {good ? (
              <CheckIcon size={18} color={colors.goodSoftText} />
            ) : (
              <MinusIcon size={18} color={colors.muted} />
            )}
            <Text
              size={13}
              weight={600}
              color={good ? colors.goodSoftText : colors.muted}
              style={styles.caps}
              tabular>
              {result}
            </Text>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

/** The window under a tap on the Timeline (minutes after the day's start), if any. */
export function windowAt(items: WindowItem[], dayStart: number, minute: number) {
  const at = dayStart + minute * 60_000;
  // A bar is an hour wide: a tap anywhere in the hour finds a window that touches it.
  const hourStart = dayStart + Math.floor(minute / 60) * 3_600_000;
  return (
    items.find((i) => i.window.start <= at && i.window.end > at) ??
    items.find((i) => i.window.start < hourStart + 3_600_000 && i.window.end > hourStart) ??
    null
  );
}

/** The choice for one window (from the Timeline), or straight to Partial's keypad. */
function AnswerSheet({
  item,
  startMode,
  visible,
  onClose,
  onAnswer,
  onClosed,
}: {
  item: WindowItem;
  startMode: Sheet['mode'];
  visible: boolean;
  onClose: () => void;
  onAnswer: (decision: Decision, minutes: number | null) => void;
  onClosed: () => void;
}) {
  const label = useWindowLabel();
  const [mode, setMode] = useState(startMode);
  const [entry, setEntry] = useState('');
  const max = minutesOf(item.window);
  const minutes = entry === '' ? 0 : Math.min(Number(entry), max);

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <Text size={12} color={colors.muted} style={styles.caps} tabular>
        {`${mode === 'partial' ? 'PARTIAL' : 'UNCONFIRMED'} · ${label(item.window)}`}
      </Text>
      {mode === 'choose' ? (
        <View style={styles.sheetChoices}>
          <Button label="Focus" variant="good" size="lg" onPress={() => onAnswer('focus', null)} />
          <Button label="Partial" variant="tonal" size="lg" onPress={() => setMode('partial')} />
          <Button
            label="Not focus"
            variant="ghost"
            size="lg"
            onPress={() => onAnswer('not', null)}
          />
        </View>
      ) : (
        <>
          <View style={styles.presets}>
            {PRESETS.filter((p) => p < max).map((p) => (
              <Chip
                key={p}
                label={duration(p)}
                size="lg"
                variant={minutes === p ? 'action' : 'default'}
                onPress={() => setEntry(String(p))}
              />
            ))}
            <Chip
              label="All"
              size="lg"
              variant={minutes === max ? 'action' : 'default'}
              onPress={() => setEntry(String(max))}
            />
          </View>
          <View style={styles.entry}>
            <BigNumber
              value={entry === '' ? '0' : String(minutes)}
              unit="m"
              size={72}
              color={entry === '' ? colors.muted : undefined}
            />
          </View>
          <Keypad
            onDigit={(d) =>
              setEntry((e) => (e.length >= MAX_DIGITS ? e : e === '0' ? d : `${e}${d}`))
            }
            onBackspace={() => setEntry((e) => e.slice(0, -1))}
          />
          <Button
            label={`${duration(minutes)} focus`}
            size="xl"
            disabled={minutes === 0}
            onPress={() => onAnswer(minutes >= max ? 'focus' : 'partial', minutes)}
          />
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  caps: {
    letterSpacing: 1.2,
  },
  bleed: {
    marginHorizontal: -BLEED,
  },
  title: {
    paddingHorizontal: BLEED,
    paddingBottom: 6,
  },
  rows: {
    gap: ROW_GAP,
  },
  row: {
    gap: 8,
    paddingHorizontal: BLEED,
    paddingVertical: 8,
    borderRadius: 16,
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 16,
    transformOrigin: 'left',
  },
  choices: {
    flexDirection: 'row',
    gap: 8,
  },
  result: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  more: {
    alignSelf: 'flex-start',
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: BLEED,
  },
  sheetChoices: {
    gap: 10,
  },
  presets: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  entry: {
    alignItems: 'center',
    paddingVertical: 8,
  },
});
