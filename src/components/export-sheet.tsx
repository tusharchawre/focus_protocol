import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { exportMarkdown } from '@/claude/load-export';
import { shareExport } from '@/claude/share-export';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { useSettings } from '@/settings/provider';
import { useTracking } from '@/tracking/provider';
import { addDays, type Day, formatDayLabel } from '@/time';
import {
  BottomSheet,
  Button,
  Chip,
  colors,
  MinusIcon,
  PlusIcon,
  PressableScale,
  showDialog,
  Text,
} from '@/ui';

type Range = '7d' | '30d' | 'week' | 'custom';

/**
 * Export for Claude: pick a range (last 7 days, last 30, the week shown in Review, or custom),
 * then the markdown file is made and the share sheet opens.
 */
export function ExportSheet({
  visible,
  today,
  week,
  weekLabel,
  firstDay,
  onClose,
  onClosed,
}: {
  visible: boolean;
  today: Day;
  /** The week Review shows (its Monday): one of the presets. */
  week: Day;
  weekLabel: string;
  /** The earliest day with data: custom ranges start no earlier. */
  firstDay: Day;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const db = useSQLiteContext();
  const settings = useSettings();
  const { source } = useTracking();
  const { run } = useSingleFlight();
  const [range, setRange] = useState<Range>('7d');
  const [custom, setCustom] = useState({ from: addDays(today, -13), to: today });
  const [busy, setBusy] = useState(false);

  const span = (r: Range): { from: Day; to: Day } => {
    if (r === '7d') return { from: addDays(today, -6), to: today };
    if (r === '30d') return { from: addDays(today, -29), to: today };
    if (r === 'week')
      return { from: week, to: addDays(week, 6) < today ? addDays(week, 6) : today };
    return custom;
  };
  const chosen = span(range);
  const clamp = (day: Day) => (day < firstDay ? firstDay : day > today ? today : day);

  const make = () =>
    run(async () => {
      setBusy(true);
      try {
        const markdown = await exportMarkdown(db, source, settings, chosen);
        await shareExport(markdown, chosen);
        onClose();
      } catch (error) {
        showDialog('Export failed', String(error));
      } finally {
        setBusy(false);
      }
    });

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View style={styles.head}>
        <Text size={17} weight={600}>
          Export for Claude
        </Text>
        <Text size={13} color={colors.muted}>
          A markdown file: Rules, habits, each day and the journal, with the reply format.
        </Text>
      </View>
      <View style={styles.chips}>
        {(
          [
            ['7d', 'Last 7 days'],
            ['30d', 'Last 30 days'],
            ['week', weekLabel],
            ['custom', 'Custom'],
          ] as [Range, string][]
        ).map(([value, label]) => (
          <Chip
            key={value}
            size="lg"
            label={label}
            variant={range === value ? 'action' : 'default'}
            onPress={() => setRange(value)}
          />
        ))}
      </View>
      {range === 'custom' ? (
        <View style={styles.custom}>
          <DayStepper
            label="FROM"
            day={custom.from}
            onLess={() => setCustom((c) => ({ ...c, from: clamp(addDays(c.from, -1)) }))}
            onMore={() =>
              setCustom((c) => ({
                ...c,
                from: addDays(c.from, 1) > c.to ? c.from : addDays(c.from, 1),
              }))
            }
          />
          <DayStepper
            label="TO"
            day={custom.to}
            onLess={() =>
              setCustom((c) => ({
                ...c,
                to: addDays(c.to, -1) < c.from ? c.to : addDays(c.to, -1),
              }))
            }
            onMore={() => setCustom((c) => ({ ...c, to: clamp(addDays(c.to, 1)) }))}
          />
        </View>
      ) : (
        <Text size={13} color={colors.muted} tabular>
          {`${formatDayLabel(chosen.from)} → ${formatDayLabel(chosen.to)}`}
        </Text>
      )}
      <Button
        label={busy ? 'Making the file…' : 'Export and share'}
        size="lg"
        disabled={busy}
        onPress={make}
      />
    </BottomSheet>
  );
}

function DayStepper({
  label,
  day,
  onLess,
  onMore,
}: {
  label: string;
  day: Day;
  onLess: () => void;
  onMore: () => void;
}) {
  return (
    <View style={styles.row}>
      <Text size={12} color={colors.muted} style={styles.label}>
        {label}
      </Text>
      <Step label={`${label} a day earlier`} onPress={onLess}>
        <MinusIcon color={colors.text} size={16} />
      </Step>
      <Text size={16} tabular style={styles.day}>
        {formatDayLabel(day)}
      </Text>
      <Step label={`${label} a day later`} onPress={onMore}>
        <PlusIcon color={colors.text} size={16} />
      </Step>
    </View>
  );
}

function Step({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.step}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  head: {
    gap: 4,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  custom: {
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  label: {
    width: 44,
    letterSpacing: 1.2,
  },
  day: {
    flex: 1,
    textAlign: 'center',
  },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
});
