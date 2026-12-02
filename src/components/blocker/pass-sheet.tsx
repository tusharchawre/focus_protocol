// Passes: the blocker's way out, made deliberate rather than impossible.
//
// Quick pass, for the moment (someone wants YouTube on your phone, a work video): a 60-second
// wait first with "Never mind" as the big button (one sec, PNAS 2023: a short delay plus an easy
// way to back out cut app openings 57%, the back-out option mattering most), then a reason and
// 5, 15 or 30 minutes. 3 in any 7 days, so it can't become the new habit (a commitment that's too
// cheap to break stops working).
//
// Planned pass, for travel: set ahead, it can start 24 hours from now at the earliest once the
// blocker has run, like any loosening (the UK Gambling Commission's 24-hour cooling-off for
// raising a limit is the same idea); up to 7 days. Planning a break ahead is a planned
// deviation, which helps a long goal rather than breaking it.
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  type BlockerState,
  nextQuickPassAt,
  PASS_WAIT_SECONDS,
  QUICK_PASS_MINUTES,
  QUICK_PASSES,
  quickPassesLeft,
} from '@/blocker/model';
import { formatClock } from '@/time';
import {
  BottomSheet,
  Button,
  Chip,
  colors,
  NumberWheel,
  SegmentedControl,
  Text,
  TimeWheel,
} from '@/ui';

const REASONS = ['Someone else', 'Work or study', 'Travel', 'Just want to'] as const;

/** Read in effects and handlers only. */
const currentTime = () => Date.now();

export function QuickPassSheet({
  state,
  now,
  visible,
  onClose,
  onClosed,
  onTake,
  onPlan,
}: {
  state: BlockerState;
  now: number;
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onTake: (minutes: number, reason: string) => void;
  /** Switch to planning a pass (travel). */
  onPlan: () => void;
}) {
  const left = quickPassesLeft(state, now);
  const [wait, setWait] = useState(PASS_WAIT_SECONDS);
  const [minutes, setMinutes] = useState<string>('15');
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || left === 0) return;
    const timer = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(timer);
  }, [visible, left]);

  if (left === 0) {
    const next = nextQuickPassAt(state, now);
    return (
      <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
        <Text serif size={30}>
          No passes left
        </Text>
        <Text size={15} color={colors.muted}>
          {`You've used all ${QUICK_PASSES} for these 7 days.${next ? ` The next one frees up ${formatClock(next, state.tz)} on ${new Date(next).toLocaleDateString(undefined, { weekday: 'long' })}.` : ''}`}
        </Text>
        <Text size={15} color={colors.muted}>
          Travelling? A planned pass covers whole days, set a day ahead.
        </Text>
        <Button label="Plan a pass" variant="secondary" onPress={onPlan} />
        <Button label="Close" onPress={onClose} />
      </BottomSheet>
    );
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      {wait > 0 ? (
        <>
          <Text size={12} color={colors.muted} style={styles.caps}>
            {`PASS · ${left} OF ${QUICK_PASSES} LEFT THIS WEEK`}
          </Text>
          <Text serif size={30}>
            Take a breath
          </Text>
          <Text size={15} color={colors.muted}>
            A pass opens every site and app for a while. If it can wait, it can wait.
          </Text>
          <View style={styles.countdown}>
            <Text serif size={72} tabular>
              {`0:${String(wait).padStart(2, '0')}`}
            </Text>
          </View>
          <Button label="Never mind" size="lg" onPress={onClose} />
        </>
      ) : (
        <>
          <Text size={12} color={colors.muted} style={styles.caps}>
            {`PASS · ${left} OF ${QUICK_PASSES} LEFT THIS WEEK`}
          </Text>
          <Text serif size={30}>
            What&apos;s it for?
          </Text>
          <View style={styles.reasons}>
            {REASONS.map((r) => (
              <Chip
                key={r}
                label={r}
                variant={reason === r ? 'selected' : 'default'}
                size="lg"
                onPress={() => setReason(r)}
              />
            ))}
          </View>
          <SegmentedControl
            accessibilityLabel="How long"
            value={minutes}
            onChange={setMinutes}
            options={QUICK_PASS_MINUTES.map((m) => ({ value: String(m), label: `${m} min` }))}
          />
          <Button
            label={`Open for ${minutes} min`}
            size="lg"
            disabled={!reason}
            onPress={() => reason && onTake(Number(minutes), reason)}
          />
          <Button label="Never mind" variant="ghost" onPress={onClose} />
          <Button label="Travelling? Plan a pass instead" variant="ghost" onPress={onPlan} />
        </>
      )}
    </BottomSheet>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A pass for travel: starts on a day at a time, for some days. */
export function PlanPassSheet({
  armed,
  tz,
  visible,
  onClose,
  onClosed,
  onPlan,
}: {
  armed: boolean;
  tz: string;
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onPlan: (from: number, to: number, reason: string) => void;
}) {
  const [daysAhead, setDaysAhead] = useState(1);
  const [time, setTime] = useState('09:00');
  const [days, setDays] = useState(2);
  const [today] = useState(() => {
    const d = new Date(currentTime());
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  });
  const [h, m] = time.split(':').map(Number);
  const from = today + daysAhead * DAY_MS + (h * 60 + m) * 60_000;
  const to = from + days * DAY_MS;
  const day = (ts: number) =>
    new Date(ts).toLocaleDateString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <Text serif size={30}>
        Plan a pass
      </Text>
      <Text size={15} color={colors.muted}>
        {armed
          ? 'For travel and days you know about. It can start 24 hours from now at the earliest, like any loosening.'
          : 'For travel and days you know about.'}
      </Text>
      <View style={styles.planRow}>
        <View style={styles.flex}>
          <Text size={12} color={colors.muted} style={styles.caps}>
            STARTS IN
          </Text>
          <NumberWheel
            value={daysAhead}
            values={[1, 2, 3, 4, 5, 6, 7, 10, 14]}
            onChange={setDaysAhead}
            format={(n) => (n === 1 ? '1 day' : `${n} days`)}
            label="Starts in"
          />
        </View>
        <View style={styles.flex}>
          <Text size={12} color={colors.muted} style={styles.caps}>
            FOR
          </Text>
          <NumberWheel
            value={days}
            values={[1, 2, 3, 4, 5, 6, 7]}
            onChange={setDays}
            format={(n) => (n === 1 ? '1 day' : `${n} days`)}
            label="For how many days"
          />
        </View>
      </View>
      <Text size={12} color={colors.muted} style={styles.caps}>
        AT
      </Text>
      <TimeWheel value={time} onChange={setTime} label="Starts at" minuteStep={15} />
      <Text size={14} color={colors.muted}>
        {`${day(from)} ${formatClock(from, tz)} → ${day(to)} ${formatClock(to, tz)}`}
      </Text>
      <Button label="Plan pass" size="lg" onPress={() => onPlan(from, to, 'Travel')} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  caps: { letterSpacing: 1.2 },
  countdown: { alignItems: 'center', paddingVertical: 12 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  planRow: { flexDirection: 'row', gap: 12 },
  flex: { flex: 1, gap: 6 },
});
