import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { markDay } from '@/db/repos/answers';
import type { DayType } from '@/tracking/focus';
import type { Day } from '@/time';
import { colors, haptic, SegmentedControl, Text } from '@/ui';

import { DAY_TYPES } from '../day-type';

// A day that isn't judged wears the quiet card of a Clean day: no tint, nothing to celebrate
// or regret.
const OFF_BG = colors.chip;
const OFF_BORDER = colors.chipBorder;
/** Glyph strokes: softer than the text, brighter than the ring. */
const GLYPH = '#C7C7CC';

/** Line glyphs on a 24-unit grid (thermometer, sun), and what the day means. */
const PAGES: Record<Exclude<DayType, 'normal'>, { detail: string; glyph: string }> = {
  sick: {
    detail: 'Not judged · streaks kept',
    glyph: 'M14 14.76V4.5a2.5 2.5 0 0 0-5 0v10.26a4.5 4.5 0 1 0 5 0zM11.5 11v6',
  },
  off: {
    detail: 'Work not judged · habits still count',
    glyph:
      'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  },
};

/**
 * The top card of the Activity page: the day's verdict, or Sick day / Day off, with a switch
 * under it to set which (Judged undoes a mark). Its colours follow: the verdict's own, or the
 * quiet card of a day that isn't judged. A switch, not a swipe: the redesign, and it works with
 * a mouse on the Mac.
 */
export function DayCarousel({
  day,
  type,
  judged,
}: {
  day: Day;
  type: DayType;
  /** The verdict: its card colours and its content. */
  judged: { bg: string; border: string; content: ReactNode };
}) {
  const db = useSQLiteContext();
  // What was just picked, until the database's answer catches up.
  const [picked, setPicked] = useState<DayType | null>(null);
  const shown = picked ?? type;
  const off = shown !== 'normal';
  const page = off ? PAGES[shown as Exclude<DayType, 'normal'>] : null;
  const name = DAY_TYPES.find((t) => t.type === shown)?.name ?? '';
  return (
    <View
      style={[
        styles.card,
        off ? styles.off : { backgroundColor: judged.bg, borderColor: judged.border },
      ]}>
      {page ? <Content title={name} detail={page.detail} glyph={page.glyph} /> : judged.content}
      <SegmentedControl
        size="sm"
        accessibilityLabel="Day type"
        value={shown}
        options={DAY_TYPES.map((t) => ({
          value: t.type,
          label: t.type === 'normal' ? 'Judged' : t.name,
        }))}
        onChange={(next) => {
          setPicked(next);
          haptic.select();
          void markDay(db, day, next);
        }}
      />
    </View>
  );
}

function Content({ title, detail, glyph }: { title: string; detail: string; glyph: string }) {
  return (
    <View style={styles.content}>
      <Svg width={44} height={44} viewBox="0 0 44 44">
        <Circle cx={22} cy={22} r={20} fill="none" stroke={colors.chipBorder} strokeWidth={3} />
        <Path
          d={glyph}
          transform="translate(13 13) scale(0.75)"
          fill="none"
          stroke={GLYPH}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <View style={styles.flex}>
        <Text serif size={24} style={styles.title}>
          {title}
        </Text>
        <Text size={13} color="#C7C7CC" style={styles.detail}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 14,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
  },
  off: {
    backgroundColor: OFF_BG,
    borderColor: OFF_BORDER,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  flex: {
    flex: 1,
  },
  title: {
    lineHeight: 28,
  },
  detail: {
    marginTop: 4,
  },
});
