import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { confirmWindow, undoConfirmation } from '@/db/repos/answers';
import { useSettings } from '@/settings/provider';
import { duration, shortDay } from '@/components/day-report/format';
import type { Interval } from '@/tracking/derive';
import type { Decision } from '@/tracking/focus';
import { type Day, formatClock } from '@/time';
import {
  BigNumber,
  BottomSheet,
  Button,
  Chip,
  colors,
  haptic,
  Keypad,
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

const minutesOf = (w: Interval) => Math.round((w.end - w.start) / 60_000);

/** "12:20–18:40 · 6h 20m". */
function useWindowLabel() {
  const { timeZone } = useSettings();
  return (w: Interval) =>
    `${formatClock(w.start, timeZone)}–${formatClock(w.end, timeZone)} · ${duration(minutesOf(w))}`;
}

type Sheet = { item: WindowItem; mode: 'choose' | 'partial'; open: boolean; key: number };

/**
 * Answers Unconfirmed windows: the Focus / Partial / Not focus row, the Partial keypad sheet,
 * the choice sheet a tap on the Timeline opens, and the Undo toast. Render `sheet` anywhere and
 * `toast` at the screen's root (it floats at the bottom).
 */
export function useWindowAnswers() {
  const db = useSQLiteContext();
  const label = useWindowLabel();
  const [last, setLast] = useState<{ id: number; message: string } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // The sheet closes first; its answer is written after (onClosed), so the row it answers
  // can't disappear under an open sheet.
  const pending = useRef<{ decision: Decision; minutes: number | null } | null>(null);

  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [last]);

  const answer = async (item: WindowItem, decision: Decision, minutes: number | null = null) => {
    const id = await confirmWindow(db, { day: item.day, window: item.window, decision, minutes });
    if (decision !== 'not') haptic.success();
    const what =
      decision === 'focus'
        ? `Focus · ${label(item.window)}`
        : decision === 'partial'
          ? `Focus ${duration(minutes ?? 0)} of ${duration(minutesOf(item.window))}`
          : `Not focus · ${label(item.window)}`;
    setLast({ id, message: what });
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
        onUndo={() => {
          undoConfirmation(db, last.id);
          setLast(null);
        }}
      />
    </Animated.View>
  ) : null;

  return {
    /** Focus or Not focus straight from a row. */
    answer,
    /** Partial from a row: the keypad sheet. */
    askPartial: (item: WindowItem) => open(item, 'partial'),
    /** A tap on hatched Timeline bars: the three choices in a sheet. */
    ask: (item: WindowItem) => open(item, 'choose'),
    sheet: sheetView,
    toast,
  };
}

type Answers = ReturnType<typeof useWindowAnswers>;

/**
 * One row per Unconfirmed window (UNCONFIRMED · 12:20–18:40 · 6h 20m, then Focus / Partial /
 * Not focus), at most `max`, then "+N more". A row collapses once answered.
 */
export function UnconfirmedRows({
  items,
  answers,
  max = Infinity,
  onMore,
  showDay = false,
  titled = true,
}: {
  items: WindowItem[];
  answers: Answers;
  max?: number;
  onMore?: () => void;
  /** Label each row with its day (the Activity sheet lists earlier days too). */
  showDay?: boolean;
  /** Start each row with UNCONFIRMED; off under a section already titled so. */
  titled?: boolean;
}) {
  const label = useWindowLabel();
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  return (
    <View style={styles.rows}>
      {shown.map((item) => (
        <Animated.View
          key={`${item.day}:${item.window.start}`}
          entering={motion.enterItem(0)}
          exiting={motion.fadeOut}
          layout={motion.layout}
          style={styles.row}>
          <Text size={12} color={colors.muted} style={styles.caps} tabular numberOfLines={1}>
            {[
              titled ? 'UNCONFIRMED' : null,
              showDay ? shortDay(item.day).toUpperCase() : null,
              label(item.window),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <View style={styles.choices}>
            <Chip label="Focus" variant="good" onPress={() => answers.answer(item, 'focus')} />
            <Chip label="Partial" onPress={() => answers.askPartial(item)} />
            <Chip label="Not focus" variant="dashed" onPress={() => answers.answer(item, 'not')} />
          </View>
        </Animated.View>
      ))}
      {more > 0 ? (
        <PressableScale onPress={onMore} accessibilityRole="button" style={styles.more}>
          <Text size={13} color={colors.action}>
            +{more} more
          </Text>
        </PressableScale>
      ) : null}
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
  rows: {
    gap: 12,
  },
  row: {
    gap: 8,
  },
  choices: {
    flexDirection: 'row',
    gap: 8,
  },
  more: {
    alignSelf: 'flex-start',
    minHeight: 32,
    justifyContent: 'center',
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
