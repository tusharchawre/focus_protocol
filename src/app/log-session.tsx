import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getDayValue } from '@/db/repos/day';
import { listHabits } from '@/db/repos/habits';
import { activeMs, discardSession, getOpenSession, logPastSession } from '@/db/repos/sessions';
import { listTags } from '@/db/repos/tags';
import { useDbQuery } from '@/db/use-db-query';
import { dayName, PAST_DAYS } from '@/habits/past-days';
import { targetOf } from '@/habits/progress';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { useSingleFlight } from '@/hooks/use-single-flight';
import { goBack } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import {
  addDays,
  formatDayLabel,
  formatTimeOfDay,
  minuteOfDay,
  parseTimeOfDay,
  timestampAt,
} from '@/time';
import {
  BigNumber,
  Button,
  Card,
  CheckIcon,
  Chip,
  CircleToggle,
  colors,
  screenTop,
  Label,
  radius,
  Text,
  TextField,
  PressableScale,
} from '@/ui';

/** A live timer younger than this was only opened, not used: a past log replaces it. */
const ABANDON_MS = 2 * 60_000;

type Part = 'activity' | 'tag' | 'minutes' | 'day' | 'time';

const MINUTE_CHOICES = [15, 30, 45, 60, 90];
const TIME_CHOICES = ['09:00', '13:00', '18:00', '22:00'];
const STEP_MINUTES = 15;
const STEP_TIME = 30;

/**
 * For a forgotten timer (design/screens/15-log-past-session.html): a sentence where each part is
 * tappable — "I did [Music] [write raps] for [45 min] [today] around [10 PM]".
 */
export default function LogSessionScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const today = useToday();
  const now = useNow();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ habitId?: string; fromSession?: string }>();

  const habits = useDbQuery(
    'timed-habits',
    async (db) => (await listHabits(db, dayConfig(settings))).filter((h) => h.type === 'timed'),
    ['habits'],
  );
  const [picked, setPicked] = useState<number | null>(
    params.habitId ? Number(params.habitId) : null,
  );
  const habit = habits?.find((h) => h.id === picked) ?? habits?.[0];
  const tags = useDbQuery(
    `tags:${habit?.id}`,
    (db) => (habit ? listTags(db, habit.id) : Promise.resolve([])),
    ['tags'],
  );

  const [part, setPart] = useState<Part>('minutes');
  const [tagId, setTagId] = useState<number | null>(null);
  const [minutes, setMinutes] = useState(45);
  /** 0 today, 1 yesterday, … up to PAST_DAYS back. */
  const [daysAgo, setDaysAgo] = useState(0);
  const [time, setTime] = useState(() => defaultStartTime(settings.timeZone, 45));
  const [note, setNote] = useState('');
  const { run, busy: saving } = useSingleFlight();

  const day = addDays(today, -daysAgo);
  const dayValue = useDbQuery(
    `day-value:${habit?.id}:${day}`,
    (db) => (habit ? getDayValue(db, habit.id, day) : Promise.resolve(0)),
    ['logs'],
  );
  const start = timestampAt(day, time, dayConfig(settings));
  const inFuture = start + minutes * 60_000 > now;
  const tag = tags?.find((t) => t.id === tagId);

  const save = () =>
    run(async () => {
      if (!habit || inFuture) return;
      await logPastSession(db, {
        habitId: habit.id,
        tagId,
        note,
        minutes,
        day,
        start,
      });
      // Opened from a live timer that was only just started (by opening the screen): the past
      // log replaces it, so drop the timer and close both screens. A timer with real time on it
      // keeps running.
      if (params.fromSession) {
        const open = await getOpenSession(db);
        if (
          open &&
          open.id === Number(params.fromSession) &&
          activeMs(open, Date.now()) < ABANDON_MS
        ) {
          await discardSession(db, open.id);
          if (router.canDismiss()) {
            router.dismiss(2);
            return;
          }
        }
      }
      goBack();
    });

  if (habits !== undefined && !habit) {
    return (
      <View style={[styles.root, styles.content, { paddingTop: screenTop(insets.top, 18) }]}>
        <Header />
        <Text size={15} color={colors.muted}>
          Add a timed habit first (Habits → +, type Timed).
        </Text>
      </View>
    );
  }
  if (!habit) return <View style={styles.root} />;

  const token = (key: Part, label: string) => (
    <PressableScale
      key={key}
      onPress={() => setPart(key)}
      accessibilityRole="button"
      accessibilityState={{ selected: part === key }}
      accessibilityHint="Change this part"
      style={[styles.token, part === key && styles.tokenActive]}>
      <Text serif size={30} color={part === key ? colors.actionSoftText : colors.text}>
        {label}
      </Text>
    </PressableScale>
  );
  const word = (text: string) => (
    <Text key={text} serif size={30}>
      {text}
    </Text>
  );

  return (
    <KeyboardAwareScrollView
      style={styles.root}
      // Scrolls the focused input above the keyboard on iOS and Android (edge-to-edge).
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: screenTop(insets.top, 18),
          paddingBottom: 26 + insets.bottom,
        },
      ]}>
      <Header />

      <View>
        <View style={styles.sentence}>
          {word('I did')}
          {token('activity', habit.name)}
          {tags && tags.length > 0 ? token('tag', tag ? lowerFirst(tag.name) : 'any tag') : null}
          {word('for')}
          {token('minutes', `${minutes} min`)}
          {token(
            'day',
            daysAgo < 2 ? dayName(day, today).toLowerCase() : `on ${formatDayLabel(day)}`,
          )}
          {word('around')}
          {token('time', formatTimeOfDay(time))}
        </View>
        <Text size={12} color={colors.muted} style={styles.hint}>
          Tap any part to change it.
        </Text>
      </View>

      <Card style={styles.editor}>
        {part === 'minutes' ? (
          <>
            <Label>Minutes</Label>
            <Stepper
              onMinus={() => setMinutes((m) => Math.max(STEP_MINUTES, m - STEP_MINUTES))}
              onPlus={() => setMinutes((m) => m + STEP_MINUTES)}
              minusLabel={`−${STEP_MINUTES}`}
              plusLabel={`+${STEP_MINUTES}`}>
              <BigNumber value={minutes} unit=" min" size={72} unitSize={22} />
            </Stepper>
            <View style={styles.choices}>
              {MINUTE_CHOICES.map((m) => (
                <CircleToggle
                  key={m}
                  label={String(m)}
                  accessibilityLabel={`${m} minutes`}
                  selected={minutes === m}
                  onPress={() => setMinutes(m)}
                />
              ))}
            </View>
          </>
        ) : part === 'activity' ? (
          <>
            <Label>Activity</Label>
            <View style={styles.wrap}>
              {habits?.map((h) => (
                <Chip
                  key={h.id}
                  label={h.name}
                  size="xl"
                  variant={h.id === habit.id ? 'selected' : 'default'}
                  onPress={() => {
                    setPicked(h.id);
                    setTagId(null);
                  }}
                />
              ))}
            </View>
          </>
        ) : part === 'tag' ? (
          <>
            <Label>Tag</Label>
            <View style={styles.wrap}>
              <Chip
                label="Any tag"
                size="xl"
                variant={tagId === null ? 'selected' : 'default'}
                onPress={() => setTagId(null)}
              />
              {tags?.map((t) => (
                <Chip
                  key={t.id}
                  label={t.name}
                  size="xl"
                  variant={t.id === tagId ? 'selected' : 'default'}
                  onPress={() => setTagId(t.id)}
                />
              ))}
            </View>
          </>
        ) : part === 'day' ? (
          <>
            <Label>Day</Label>
            <View style={styles.wrap}>
              {Array.from({ length: PAST_DAYS + 1 }, (_, i) => (
                <Chip
                  key={i}
                  label={dayName(addDays(today, -i), today)}
                  size="xl"
                  variant={daysAgo === i ? 'selected' : 'default'}
                  onPress={() => setDaysAgo(i)}
                />
              ))}
            </View>
          </>
        ) : (
          <>
            <Label>Around</Label>
            <Stepper
              onMinus={() => setTime((t) => shiftTime(t, -STEP_TIME))}
              onPlus={() => setTime((t) => shiftTime(t, STEP_TIME))}
              minusLabel={`−${STEP_TIME}m`}
              plusLabel={`+${STEP_TIME}m`}>
              <BigNumber value={formatTimeOfDay(time)} size={56} />
            </Stepper>
            <View style={styles.choices}>
              {TIME_CHOICES.map((t) => (
                <CircleToggle
                  key={t}
                  label={formatTimeOfDay(t)}
                  selected={time === t}
                  onPress={() => setTime(t)}
                />
              ))}
            </View>
          </>
        )}
      </Card>

      <TextField
        label="What did you work on? · optional"
        value={note}
        onChangeText={setNote}
        placeholder="One line"
        returnKeyType="done"
      />

      <QuotaPreview
        name={habit.name}
        dayWord={
          daysAgo < 2 ? `${dayName(day, today).toLowerCase()}'s` : `${formatDayLabel(day)}'s`
        }
        before={dayValue ?? 0}
        minutes={minutes}
        target={targetOf(habit)}
        inFuture={inFuture}
      />

      <Button
        label={`Log ${minutes} min`}
        size="xl"
        disabled={saving || inFuture}
        onPress={save}
        style={styles.submit}
      />
    </KeyboardAwareScrollView>
  );
}

function Header() {
  return (
    <View style={styles.header}>
      <PressableScale onPress={() => goBack()} accessibilityRole="button" style={styles.cancel}>
        <Text size={16} color={colors.action}>
          Cancel
        </Text>
      </PressableScale>
      <Text size={16} weight={600}>
        Forgot the timer?
      </Text>
      <View style={styles.headerSpacer} />
    </View>
  );
}

function Stepper({
  onMinus,
  onPlus,
  minusLabel,
  plusLabel,
  children,
}: {
  onMinus: () => void;
  onPlus: () => void;
  minusLabel: string;
  plusLabel: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.stepper}>
      <StepButton label={minusLabel} onPress={onMinus} />
      {children}
      <StepButton label={plusLabel} onPress={onPlus} />
    </View>
  );
}

function StepButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.step]}>
      <Text size={15}>{label}</Text>
    </PressableScale>
  );
}

/** Which quota this closes, before saving. */
function QuotaPreview({
  name,
  dayWord,
  before,
  minutes,
  target,
  inFuture,
}: {
  name: string;
  dayWord: string;
  before: number;
  minutes: number;
  target: number;
  inFuture: boolean;
}) {
  if (inFuture) {
    return (
      <View style={[styles.preview, styles.previewNeutral]}>
        <Text size={14} color={colors.offTask}>
          That ends later than now. Pick an earlier time.
        </Text>
      </View>
    );
  }
  const after = before + minutes;
  const closes = before < target && after >= target;
  return (
    <View style={[styles.preview, closes ? styles.previewGood : styles.previewNeutral]}>
      {closes ? <CheckIcon color={colors.goodSoftText} /> : null}
      <Text size={14} color={closes ? colors.goodSoftText : colors.muted} style={styles.flex}>
        {before >= target
          ? `${capitalize(dayWord)} ${name} quota is already met · ${after}m`
          : closes
            ? `Closes ${dayWord} ${name} quota · ${after} of ${target}m`
            : `Adds to ${dayWord} ${name} · ${after} of ${target}m`}
      </Text>
    </View>
  );
}

/** Start time that would have ended about now, rounded down to the half hour. */
function defaultStartTime(timeZone: string, minutes: number) {
  const m = minuteOfDay(Date.now(), timeZone) - minutes;
  const rounded = Math.floor((((m % 1440) + 1440) % 1440) / 30) * 30;
  return toTime(rounded);
}

function shiftTime(time: string, by: number) {
  return toTime((((parseTimeOfDay(time) + by) % 1440) + 1440) % 1440);
}

function toTime(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

const lowerFirst = (s: string) =>
  s[1] === s[1]?.toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s;
const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 18,
    gap: 18,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cancel: {
    minHeight: 44,
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 52,
  },
  sentence: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 6,
  },
  token: {
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  tokenActive: {
    backgroundColor: colors.actionSoftBg,
    borderWidth: 1.5,
    borderColor: colors.action,
  },
  hint: {
    marginTop: 10,
  },
  editor: {
    gap: 14,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  step: {
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choices: {
    flexDirection: 'row',
    gap: 6,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 16,
  },
  previewGood: {
    backgroundColor: colors.goodSoftBg,
  },
  previewNeutral: {
    backgroundColor: colors.card,
  },
  flex: {
    flex: 1,
  },
  submit: {
    marginTop: 'auto',
  },
});
