import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getHabitsForDay } from '@/db/repos/day';
import { listHabits } from '@/db/repos/habits';
import {
  activeMs,
  discardSession,
  endSession,
  getOpenSession,
  pauseSession,
  resumeSession,
  type Session,
  setSessionActivity,
  setSessionGoal,
  setSessionTag,
  startSession,
} from '@/db/repos/sessions';
import { ActivitySheet } from '@/components/activity-sheet';
import { EndSessionSheet } from '@/components/end-session-sheet';
import { createTag, listTags } from '@/db/repos/tags';
import { useDbQuery } from '@/db/use-db-query';
import { useOptimisticHabits } from '@/habits/optimistic';
import type { Habit } from '@/habits/model';
import { targetOf } from '@/habits/progress';
import { useSessionClock } from '@/hooks/use-session-clock';
import { useToday } from '@/hooks/use-today';
import { goBack, push } from '@/navigation';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayOf } from '@/time';
import { appName, duration } from '@/components/day-report/format';
import { junkDuring } from '@/tracking/report';
import { useAppNames, useDayReport } from '@/tracking/use-day-report';
import {
  Button,
  Card,
  Chip,
  ChevronRightIcon,
  colors,
  fonts,
  motion,
  Label,
  ProgressBar,
  screenTop,
  TabularNumber,
  Text,
  PressableScale,
  Rolling,
  haptic,
} from '@/ui';

// Paused clock: dims, then breathes slowly between these. Reduce Motion gets a still dim.
const PAUSED_DIM = 0.45;
const BREATHE_LOW = 0.35;
const BREATHE_HIGH = 0.6;
const BREATHE = { duration: 1400, easing: Easing.inOut(Easing.sin) };
const RESUME = motion.timing(motion.durations.base);

/**
 * Live session (design/png/04-live-session.png). Opening it resumes the running session or
 * starts one for `habitId` (or the first timed habit). The session row is saved as it goes,
 * so leaving the screen or restarting the app keeps it running.
 */
export default function SessionScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const today = useToday();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ habitId?: string }>();
  const requestedId = params.habitId ? Number(params.habitId) : null;

  // Every timed habit can be a session, even if it isn't scheduled today.
  const habits = useDbQuery('session-habits', (db) => listHabits(db, dayConfig(settings)), [
    'habits',
  ]);
  const todayStates = useOptimisticHabits(
    useDbQuery(`habits:${today}`, (db) => getHabitsForDay(db, today, settings), [
      'habits',
      'logs',
      'routines',
      'answers',
      'sessions',
      'settings',
    ]),
    today,
  );
  const loadedSession = useDbQuery('open-session', getOpenSession, ['sessions']);
  // Pause and Resume show at once; the saved session takes over when it agrees.
  const [expected, setExpected] = useState<{
    id: number;
    pausedAt: number | null;
    pausedMs: number;
  } | null>(null);
  if (
    expected &&
    loadedSession &&
    (loadedSession.id !== expected.id ||
      (loadedSession.pausedAt === null) === (expected.pausedAt === null))
  ) {
    setExpected(null);
  }
  const session =
    loadedSession && expected?.id === loadedSession.id
      ? { ...loadedSession, pausedAt: expected.pausedAt, pausedMs: expected.pausedMs }
      : loadedSession;
  const activities = (habits ?? []).filter((h) => h.type === 'timed');
  const activity = activities.find((h) => h.id === session?.habitId);
  const tags = useDbQuery(
    `tags:${activity?.id}`,
    (db) => (activity ? listTags(db, activity.id) : Promise.resolve([])),
    ['tags'],
  );

  // Start a session once we know there isn't one running.
  const starting = useRef(false);
  useEffect(() => {
    if (loadedSession !== null || habits === undefined || starting.current) return;
    const timed = habits.filter((h) => h.type === 'timed');
    const habitId = timed.find((h) => h.id === requestedId)?.id ?? timed[0]?.id;
    if (habitId === undefined) return;
    starting.current = true;
    startSession(db, habitId);
  }, [db, loadedSession, habits, requestedId]);

  // End + rate: the sheet closes first, then the save/discard runs (see onClosed), so the
  // session ending can't unmount the sheet while it's still on screen.
  const [rating, setRating] = useState<{ endAt: number } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const afterClose = useRef<(() => Promise<void>) | null>(null);

  if (habits !== undefined && activities.length === 0) {
    return (
      <View style={[styles.root, styles.content, { paddingTop: screenTop(insets.top, 22) }]}>
        <BackLink />
        <Text size={15} color={colors.muted}>
          Add a timed habit first (Habits → +, type Timed).
        </Text>
      </View>
    );
  }
  if (!session || !activity) return <View style={styles.root} />;

  const target = targetOf(activity);
  const loggedToday = todayStates?.find((h) => h.id === activity.id)?.value ?? 0;
  const paused = session.pausedAt !== null;

  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      style={styles.root}
      keyboardShouldPersistTaps="handled"
      // Android draws edge to edge; screenTop() adds the status bar inset there.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: screenTop(insets.top, 22),
          paddingBottom: 28 + insets.bottom,
        },
      ]}>
      <View style={styles.header}>
        <BackLink />
      </View>

      {/* The activity as a title; switching is one tap away instead of a row of pills. */}
      <PressableScale
        onPress={() => setPicking(true)}
        accessibilityRole="button"
        accessibilityLabel={`${activity.name}. Switch activity`}
        style={styles.activity}>
        <Text serif size={40} style={styles.activityName}>
          {activity.name}
        </Text>
        {activities.length > 1 ? (
          <View style={styles.switch}>
            <View style={styles.switchChevron}>
              <ChevronRightIcon size={16} color={colors.muted} />
            </View>
          </View>
        ) : null}
      </PressableScale>

      <TagCard session={session} activity={activity} />

      <Timer
        session={session}
        frozenAt={rating?.endAt ?? null}
        target={target}
        loggedToday={loggedToday}
        paused={paused}
      />
      {/* Keep the screen on while the clock runs; a paused session can let the phone sleep. */}
      {!paused && !rating ? <StayAwake /> : null}

      <ActivitySheet
        visible={picking}
        activities={activities}
        currentId={activity.id}
        today={todayStates}
        onClose={() => setPicking(false)}
        onPick={(id) => {
          setPicking(false);
          if (id !== activity.id) setSessionActivity(db, session.id, id);
        }}
      />

      {rating ? (
        <EndSessionSheet
          visible={sheetOpen}
          minutes={Math.round(activeMs(session, rating.endAt) / 60_000)}
          title={[activity.name, tags?.find((t) => t.id === session.tagId)?.name]
            .filter(Boolean)
            .join(' · ')}
          goal={session.goal}
          quota={target}
          loggedToday={loggedToday}
          onKeepGoing={() => setSheetOpen(false)}
          onDiscard={() => {
            afterClose.current = async () => {
              await discardSession(db, session.id);
              goBack();
            };
            setSheetOpen(false);
          }}
          onSave={({ energy, goalResult, note }) => {
            const day = dayOf(session.start, dayConfig(settings));
            afterClose.current = async () => {
              await endSession(db, session, day, {
                energy,
                goalResult,
                note,
                now: rating.endAt,
              });
              haptic.success();
              goBack();
            };
            setSheetOpen(false);
          }}
          onClosed={() => {
            const action = afterClose.current;
            afterClose.current = null;
            if (action) action();
            else setRating(null);
          }}
        />
      ) : null}

      <Card style={styles.stayingCard}>
        <Text size={16} weight={600}>
          Staying on it
        </Text>
        <PhoneJunk since={session.start} />
      </Card>

      <View style={styles.actions}>
        <Button
          label={paused ? 'Resume' : 'Pause'}
          variant="secondary"
          size="lg"
          style={styles.flex}
          onPress={() => {
            const now = Date.now();
            if (paused) {
              const pausedMs = session.pausedMs + (now - (session.pausedAt ?? now));
              setExpected({ id: session.id, pausedAt: null, pausedMs });
              resumeSession(db, session.id, now);
            } else {
              setExpected({ id: session.id, pausedAt: now, pausedMs: session.pausedMs });
              pauseSession(db, session.id, now);
            }
          }}
        />
        <Button
          label="End + rate"
          size="lg"
          style={styles.flex}
          onPress={() => {
            setRating({ endAt: Date.now() });
            setSheetOpen(true);
          }}
        />
      </View>

      <PressableScale
        onPress={() =>
          push({
            pathname: '/log-session',
            // So saving a past log can drop this timer if it was only just started.
            params: { habitId: activity.id, fromSession: session.id },
          })
        }
        accessibilityRole="link"
        style={styles.pastLink}>
        <Text size={13} color={colors.muted}>
          Forgot the timer?{' '}
          <Text size={13} color={colors.action}>
            Log a past session
          </Text>
        </Text>
      </PressableScale>
    </KeyboardAwareScrollView>
  );
}

/** The big clock, the quota line and the bar. Paused, the digits dim and breathe. */
function Timer({
  session,
  frozenAt,
  target,
  loggedToday,
  paused,
}: {
  session: Session;
  /** The end sheet is open: stop the clock here. */
  frozenAt: number | null;
  target: number;
  loggedToday: number;
  paused: boolean;
}) {
  // The clock lives here, so only the timer re-renders every second, not the whole screen.
  const elapsedMs = useSessionClock(session, frozenAt) * 1000;
  const minutes = loggedToday + elapsedMs / 60_000;
  const remaining = Math.max(0, target - loggedToday - Math.floor(elapsedMs / 60_000));
  const met = minutes >= target;
  const reduceMotion = useReducedMotion();

  // Crossing the quota mid-session is worth a buzz (not opening an already-met session).
  const wasMet = useRef(met);
  useEffect(() => {
    if (met && !wasMet.current) haptic.success();
    wasMet.current = met;
  }, [met]);

  const dim = useSharedValue(1);
  useEffect(() => {
    if (!paused) dim.set(withTiming(1, RESUME));
    else if (reduceMotion) dim.set(PAUSED_DIM);
    else
      dim.set(
        withSequence(
          withTiming(BREATHE_LOW, RESUME),
          withRepeat(withTiming(BREATHE_HIGH, BREATHE), -1, true),
        ),
      );
  }, [paused, reduceMotion, dim]);
  const digitsStyle = useAnimatedStyle(() => ({ opacity: dim.get() }));

  const quotaLine = `${paused ? 'paused · ' : ''}quota ${target}m · ${remaining > 0 ? `${remaining}m to go` : 'quota met'}`;
  return (
    <View style={styles.timer}>
      <Animated.View style={digitsStyle}>
        <TabularNumber value={formatElapsed(elapsedMs)} size={100} roll={!paused} />
      </Animated.View>
      <View style={styles.quota}>
        <Rolling value={quotaLine} distance={6}>
          <Text
            size={13}
            tabular
            color={paused ? colors.offTask : met ? colors.good : colors.muted}>
            {quotaLine}
          </Text>
        </Rolling>
      </View>
      <View style={styles.progress}>
        <ProgressBar progress={minutes / target} pulse={met} />
      </View>
    </View>
  );
}

function StayAwake() {
  useKeepAwake();
  return null;
}

function BackLink() {
  return (
    <PressableScale onPress={() => goBack()} accessibilityRole="button" style={styles.back}>
      <Text size={16} color={colors.action}>
        Back
      </Text>
    </PressableScale>
  );
}

/** "What kind of music session?": the activity's tags, Add tag, and the one-line goal. */
function TagCard({ session, activity }: { session: Session; activity: Habit }) {
  const db = useSQLiteContext();
  const tags = useDbQuery(`tags:${activity.id}`, (db) => listTags(db, activity.id), ['tags']);
  const [adding, setAdding] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [goal, setGoal] = useState(session.goal ?? '');

  // Return and losing focus both end editing; save the tag once per edit, not once per event.
  const saved = useRef(false);
  const startAdding = () => {
    saved.current = false;
    setAdding(true);
  };
  const addTag = async () => {
    if (saved.current) return;
    saved.current = true;
    const name = newTag.trim();
    setAdding(false);
    setNewTag('');
    if (!name) return;
    const tagId = await createTag(db, activity.id, name);
    await setSessionTag(db, session.id, tagId);
  };

  return (
    <Card style={styles.tagCard}>
      <Label>{`What kind of ${activity.name.toLowerCase()} session?`}</Label>
      <View style={styles.wrap}>
        {tags?.map((tag) => (
          <Chip
            key={tag.id}
            label={tag.name}
            size="lg"
            variant={tag.id === session.tagId ? 'action' : 'default'}
            onPress={() => setSessionTag(db, session.id, tag.id === session.tagId ? null : tag.id)}
          />
        ))}
        {adding ? (
          <TextInput
            value={newTag}
            onChangeText={setNewTag}
            onEndEditing={addTag}
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            autoFocus
            placeholder="New tag"
            placeholderTextColor={colors.muted}
            keyboardAppearance="dark"
            selectionColor={colors.action}
            accessibilityLabel="New tag"
            style={styles.tagInput}
          />
        ) : (
          <Chip label="Add tag" size="lg" variant="dashed" onPress={startAdding} />
        )}
      </View>
      <View style={styles.goalRow}>
        <Text size={15}>Goal: </Text>
        <TextInput
          value={goal}
          onChangeText={setGoal}
          onEndEditing={() => setSessionGoal(db, session.id, goal)}
          placeholder="one line, optional"
          placeholderTextColor={colors.muted}
          keyboardAppearance="dark"
          selectionColor={colors.action}
          returnKeyType="done"
          accessibilityLabel="Session goal"
          style={styles.goalInput}
        />
      </View>
    </Card>
  );
}

function StatusRow({
  label,
  value,
  color = colors.muted,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <View style={styles.statusRow}>
      <Text size={15} color={colors.muted}>
        {label}
      </Text>
      <Text size={15} color={color} tabular>
        {value}
      </Text>
    </View>
  );
}

/**
 * Junk on the phone since the session started ("Brave 2m"), from the same tracking as Today:
 * it fills in when the app syncs, i.e. on coming back to it.
 */
function PhoneJunk({ since }: { since: number }) {
  const report = useDayReport();
  const ready = report.status === 'ready' ? report : null;
  const junk = ready ? junkDuring(ready.today, since, ready.today.now) : null;
  const names = useAppNames(junk?.top ? [junk.top.app] : []);
  if (!ready || !junk) {
    const value =
      report.status === 'unavailable'
        ? 'not tracked here'
        : report.status === 'permission'
          ? 'needs usage access'
          : '–';
    return <StatusRow label="Phone" value={value} />;
  }
  if (junk.minutes === 0 || !junk.top) {
    return <StatusRow label="Phone" value="no Junk" color={colors.good} />;
  }
  const more = junk.minutes - junk.top.minutes;
  return (
    <StatusRow
      label="Phone"
      value={`${appName(names, junk.top.app)} ${duration(junk.top.minutes)}${more > 0 ? ` · +${duration(more)}` : ''}`}
      color={colors.offTask}
    />
  );
}

/** 32:14, or 1:02:05 past an hour. */
function formatElapsed(ms: number) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 16,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  back: {
    minHeight: 44,
    justifyContent: 'center',
  },
  activity: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
    paddingHorizontal: 4,
  },
  activityName: {
    flexShrink: 1,
  },
  switch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  switchChevron: {
    transform: [{ rotate: '90deg' }],
  },
  tagCard: {
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tagInput: {
    minWidth: 120,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.checkboxBorder,
    borderRadius: 999,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 14,
  },
  goalRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  goalInput: {
    flex: 1,
    padding: 0,
    color: colors.muted,
    fontFamily: fonts.sans400,
    fontSize: 15,
  },
  timer: {
    alignItems: 'center',
    paddingTop: 24,
    paddingBottom: 8,
  },
  quota: {
    marginTop: 10,
  },
  progress: {
    width: '70%',
    marginTop: 14,
  },
  stayingCard: {
    paddingVertical: 14,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 'auto',
  },
  flex: {
    flex: 1,
  },
  pastLink: {
    alignSelf: 'center',
    paddingVertical: 8,
  },
});
