import { StyleSheet, View } from 'react-native';

import {
  Badge,
  BigNumber,
  Button,
  Card,
  Chip,
  colors,
  Label,
  Screen,
  SegmentedBar,
  Text,
} from '@/ui';

// Static sample data until the database lands.
const today = {
  dateLine: 'Mon, 12 Oct · Day 14',
  greeting: 'Afternoon, Tushar',
  anchor: 'I want to be incredibly powerful.',
  level: 6,
  firstChill: { time: '1:40', period: ' PM', earned: true, focusBlocksBefore: 2 },
  timeline: [
    { value: 30, color: colors.chipBorder },
    { value: 26, color: colors.good },
    { value: 8, color: colors.offTask },
    { value: 36, color: colors.chip },
  ],
  timelineLabels: ['Off overnight 7h 35m', 'Work', 'Phone', 'Rest of day'],
  chillCreditMinutes: 25,
  wakeUp: { done: 3, total: 4 },
  quotas: [
    { label: 'Reading', done: true },
    { label: 'Gym', done: true },
    { label: 'Multivitamin', done: true },
    { label: 'Focus 2/3', done: false },
    { label: 'AI course 30/60m', done: false },
    { label: 'Music 0/45m', done: false },
  ],
  next: { time: '2:00–4:00 PM', title: 'Focus · Finish UBA PR' },
};

export default function TodayScreen() {
  const { firstChill, wakeUp, quotas, next } = today;
  const quotasDone = quotas.filter((q) => q.done).length;

  return (
    <Screen>
      <View style={styles.header}>
        <View>
          <Text size={13} color={colors.muted}>
            {today.dateLine}
          </Text>
          <Text serif size={34} style={styles.greeting}>
            {today.greeting}
          </Text>
          <Text size={15} color={colors.action} style={styles.anchor}>
            {today.anchor}
          </Text>
        </View>
        <Chip label={`Lv ${today.level}`} size="sm" weight={600} />
      </View>

      <Card>
        <View style={styles.rowBetween}>
          <Label>First chill</Label>
          <Badge
            label={firstChill.earned ? 'Earned' : 'Slip'}
            tone={firstChill.earned ? 'good' : 'offTask'}
          />
        </View>
        <View style={styles.firstChillValue}>
          <BigNumber value={firstChill.time} unit={firstChill.period} size={50} unitSize={20} />
          <Text size={13} color={colors.muted}>
            after {firstChill.focusBlocksBefore} focus blocks
          </Text>
        </View>
        <SegmentedBar
          segments={today.timeline}
          accessibilityLabel="Day timeline: phone off overnight, work, phone, rest of day"
        />
        <View style={styles.rowBetween}>
          {today.timelineLabels.map((label) => (
            <Text key={label} size={12} color={colors.muted}>
              {label}
            </Text>
          ))}
        </View>
      </Card>

      <View style={styles.twoUp}>
        <Card style={styles.smallCard}>
          <Label>Chill credit</Label>
          <BigNumber value={today.chillCreditMinutes} unit="m" />
          <Text size={12} color={colors.muted}>
            +15m per focus hour
          </Text>
        </Card>
        <Card style={styles.smallCard}>
          <Label>Wake-up routine</Label>
          <BigNumber value={wakeUp.done} unit={`/${wakeUp.total}`} />
          <SegmentedBar
            height={6}
            gap={4}
            segmentRadius={3}
            segments={Array.from({ length: wakeUp.total }, (_, i) => ({
              value: 1,
              color: i < wakeUp.done ? colors.good : colors.chipBorder,
            }))}
          />
        </Card>
      </View>

      <Card style={styles.quotasCard}>
        <View style={styles.rowBaseline}>
          <Text size={16} weight={600}>
            {"Today's quotas"}
          </Text>
          <Text size={13} color={colors.muted}>
            {quotasDone} of {quotas.length}
          </Text>
        </View>
        <View style={styles.chips}>
          {quotas.map((q) => (
            <Chip
              key={q.label}
              label={q.done ? `${q.label} · done` : q.label}
              variant={q.done ? 'good' : 'default'}
            />
          ))}
        </View>
      </Card>

      <Card style={styles.nextCard}>
        <View style={styles.nextText}>
          <Label style={styles.nextLabel}>{`Next · ${next.time}`}</Label>
          <Text size={16} weight={500} style={styles.nextTitle}>
            {next.title}
          </Text>
        </View>
        <Button label="Start" />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 4,
  },
  greeting: {
    lineHeight: 37,
    marginTop: 2,
  },
  anchor: {
    marginTop: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowBaseline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  firstChillValue: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  twoUp: {
    flexDirection: 'row',
    gap: 12,
  },
  smallCard: {
    flex: 1,
    paddingVertical: 16,
    paddingHorizontal: 16,
    gap: 6,
  },
  quotasCard: {
    gap: 12,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  nextCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingLeft: 18,
    paddingRight: 14,
  },
  nextText: {
    flex: 1,
  },
  nextLabel: {
    letterSpacing: 1,
  },
  nextTitle: {
    marginTop: 2,
  },
});
