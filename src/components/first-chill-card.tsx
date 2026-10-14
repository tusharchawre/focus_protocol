import { StyleSheet, View } from 'react-native';

import { useSettings } from '@/settings/provider';
import type { ChillRule, Segment, SegmentKind } from '@/tracking/derive';
import type { TrackingDay } from '@/tracking/use-tracking-day';
import { clockParts, formatClock, formatMinutes, formatTimeOfDay } from '@/time';
import { Badge, BigNumber, Card, colors, Label, SegmentedBar, Text } from '@/ui';

/** One clearly different colour per state, each named in the legend under the bar. */
const SEGMENTS: Record<SegmentKind, { color: string; label: string }> = {
  off: { color: '#3A3A3C', label: 'Off' },
  work: { color: colors.good, label: 'Work' },
  junk: { color: colors.offTask, label: 'Junk' },
  other: { color: '#7C7C80', label: 'Other apps' },
  later: { color: colors.chip, label: 'Rest of day' },
};
const LEGEND_ORDER: SegmentKind[] = ['off', 'work', 'junk', 'other', 'later'];

/**
 * Today's top card (design/screens/01-today.html, labelled FIRST CHILL): when entertainment
 * first came out, whether work came first, and the day so far as a bar.
 */
export function FirstChillCard({
  tracking,
  focused,
}: {
  tracking: TrackingDay;
  /** The timeline draws itself each time this turns true (Today coming into view). */
  focused: boolean;
}) {
  const { timeZone } = useSettings();

  if (tracking.status === 'unavailable') {
    return (
      <Card>
        <Label>First chill</Label>
        <View style={styles.value}>
          <BigNumber value="Not tracked" size={40} color={colors.muted} />
        </View>
        <Text size={13} color={colors.muted}>
          Phone tracking comes with the Android module. Until then, First chill, the day timeline
          and chill credit stay empty.
        </Text>
      </Card>
    );
  }

  if (tracking.status !== 'ready') {
    return (
      <Card>
        <Label>First chill</Label>
        <BigNumber value="–" size={50} color={colors.muted} />
        <SegmentedBar segments={[{ value: 1, color: colors.chip }]} />
        <Text size={12} color={colors.muted}>
          Loading today…
        </Text>
      </Card>
    );
  }

  const { chill, segments } = tracking;
  const judged = chill.status === 'earned' || chill.status === 'slip';
  const utilityAt = chill.status === 'noData' ? null : chill.utilityAt;

  return (
    <Card>
      <View style={styles.rowBetween}>
        <Label>First chill</Label>
        {judged ? (
          <Badge
            label={chill.status === 'earned' ? 'Earned' : 'Slip'}
            tone={chill.status === 'earned' ? 'good' : 'offTask'}
          />
        ) : chill.status === 'notYet' ? (
          <Badge label="Not yet" tone="muted" />
        ) : null}
      </View>

      {judged ? (
        <View style={styles.value}>
          <BigNumber
            value={clockParts(chill.at, timeZone).time}
            unit={` ${clockParts(chill.at, timeZone).period}`}
            size={50}
            unitSize={20}
          />
          <Text size={13} color={colors.muted} style={styles.flex} numberOfLines={2}>
            {ruleLabel(chill.rule, chill.status === 'earned')}
          </Text>
        </View>
      ) : (
        <View style={styles.value}>
          <BigNumber
            value={chill.status === 'notYet' ? 'Not yet' : 'No data'}
            size={40}
            color={colors.muted}
          />
          <Text size={13} color={colors.muted} style={styles.flex} numberOfLines={2}>
            {chill.status === 'notYet'
              ? 'no entertainment apps today'
              : 'nothing tracked yet today'}
          </Text>
        </View>
      )}

      <Timeline segments={segments} focused={focused} />

      {utilityAt ? (
        <Text size={12} color={colors.muted}>
          Phone on at {formatClock(utilityAt, timeZone)} for a call or hotspot · not judged
        </Text>
      ) : null}
    </Card>
  );
}

/** Which rule decided: "after 75m focus (timer)", "after 1.5h focus (logged)", "after 1 PM". */
function ruleLabel(rule: ChillRule, earned: boolean) {
  if (rule.kind === 'time') {
    return `${earned ? 'after' : 'before'} ${formatTimeOfDay(rule.time)}`;
  }
  const amount =
    rule.minutes >= 60 && rule.minutes % 30 === 0 ? `${rule.minutes / 60}h` : `${rule.minutes}m`;
  if (rule.minutes === 0) return 'before any focus';
  return `${earned ? 'after' : 'only'} ${amount} focus (${rule.source})`;
}

function Timeline({ segments, focused }: { segments: Segment[]; focused: boolean }) {
  const total = (kind: SegmentKind) =>
    segments.filter((s) => s.kind === kind).reduce((sum, s) => sum + (s.end - s.start), 0) / 60_000;
  // Only states that appear today, each with its time (the rest of the day has none yet).
  const legend = LEGEND_ORDER.filter((kind) => total(kind) >= 1).map((kind) => ({
    kind,
    text:
      kind === 'later'
        ? SEGMENTS.later.label
        : `${SEGMENTS[kind].label} ${formatMinutes(total(kind))}`,
  }));

  return (
    <>
      {/* No gaps: a busy day has many short segments, and gaps would eat the whole bar. */}
      <SegmentedBar
        gap={0}
        reveal={focused}
        segments={segments.map((s) => ({
          value: (s.end - s.start) / 60_000,
          color: SEGMENTS[s.kind].color,
        }))}
        accessibilityLabel={`Day so far: ${legend.map((l) => l.text).join(', ')}`}
      />
      <View style={styles.legend}>
        {legend.map(({ kind, text }) => (
          <View key={kind} style={styles.legendItem}>
            <View
              style={[
                styles.dot,
                { backgroundColor: SEGMENTS[kind].color },
                kind === 'later' && styles.dotLater,
              ]}
            />
            <Text size={12} color={colors.muted} tabular>
              {text}
            </Text>
          </View>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  value: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  flex: {
    flex: 1,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 14,
    rowGap: 6,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  // The rest of the day is empty track, so its dot is an outline.
  dotLater: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
});
