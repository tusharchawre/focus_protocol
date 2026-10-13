import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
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
import { EndSessionSheet } from '@/components/end-session-sheet';
import { createTag, listTags } from '@/db/repos/tags';
import { useDbQuery } from '@/db/use-db-query';
import type { Habit } from '@/habits/model';
import { targetOf } from '@/habits/progress';
import { useToday } from '@/hooks/use-today';
import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { dayOf } from '@/time';
import { BigNumber, Button, Card, Chip, colors, fonts, Label, ProgressBar, Text } from '@/ui';

const TICK_MS = 1000;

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
  const habits = useDbQuery('session-habits', (db) => listHabits(db, dayConfig(settings)));
  const todayStates = useDbQuery(`habits:${today}`, (db) => getHabitsForDay(db, today, settings));
  const session = useDbQuery('open-session', getOpenSession);
  const activities = (habits ?? []).filter((h) => h.type === 'timed');
  const activity = activities.find((h) => h.id === session?.habitId);
  const tags = useDbQuery(`tags:${activity?.id}`, (db) =>
    activity ? listTags(db, activity.id) : Promise.resolve([]),
  );

  // Start a session once we know there isn't one running.
  const starting = useRef(false);
  useEffect(() => {
    if (session !== null || habits === undefined || starting.current) return;
    const timed = habits.filter((h) => h.type === 'timed');
    const habitId = timed.find((h) => h.id === requestedId)?.id ?? timed[0]?.id;
    if (habitId === undefined) return;
    starting.current = true;
    startSession(db, habitId);
  }, [db, session, habits, requestedId]);

  const [rating, setRating] = useState<{ endAt: number } | null>(null);
  const now = useTicker(session ? session.pausedAt === null && !rating : false);

  if (habits !== undefined && activities.length === 0) {
    return (
      <View style={[styles.root, styles.content, { paddingTop: insets.top + 22 }]}>
        <BackLink />
        <Text size={15} color={colors.muted}>
          Add a timed habit first (Habits → +, type Timed).
        </Text>
      </View>
    );
  }
  if (!session || !activity) return <View style={styles.root} />;

  const elapsedMs = activeMs(session, rating?.endAt ?? now);
  const target = targetOf(activity);
  const loggedToday = todayStates?.find((h) => h.id === activity.id)?.value ?? 0;
  const remaining = Math.max(0, target - loggedToday - Math.floor(elapsedMs / 60_000));
  const progress = (loggedToday + elapsedMs / 60_000) / target;
  const paused = session.pausedAt !== null;

  return (
    <ScrollView
      style={styles.root}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 22, paddingBottom: 28 + insets.bottom },
      ]}>
      <View style={styles.header}>
        <BackLink />
        {activity.pillar ? (
          <Chip label={`${activity.pillar} pillar`} size="sm" weight={600} caps />
        ) : null}
      </View>

      <View style={styles.activities}>
        {activities.map((h) => (
          <Chip
            key={h.id}
            label={h.name}
            size="lg"
            variant={h.id === activity.id ? 'selected' : 'default'}
            onPress={() => h.id !== activity.id && setSessionActivity(db, session.id, h.id)}
          />
        ))}
      </View>

      <TagCard session={session} activity={activity} />

      <View style={styles.timer}>
        <BigNumber value={formatElapsed(elapsedMs)} size={100} letterSpacing={-2} />
        <Text size={13} color={paused ? colors.offTask : colors.muted} style={styles.quota}>
          {paused ? 'paused · ' : ''}quota {target}m ·{' '}
          {remaining > 0 ? `${remaining}m to go` : 'quota met'}
        </Text>
        <View style={styles.progress}>
          <ProgressBar progress={progress} />
        </View>
      </View>

      {rating ? (
        <EndSessionSheet
          minutes={Math.round(elapsedMs / 60_000)}
          title={[activity.name, tags?.find((t) => t.id === session.tagId)?.name]
            .filter(Boolean)
            .join(' · ')}
          goal={session.goal}
          quota={target}
          loggedToday={loggedToday}
          onKeepGoing={() => setRating(null)}
          onDiscard={async () => {
            await discardSession(db, session.id);
            router.back();
          }}
          onSave={async ({ energy, goalResult, note }) => {
            const day = dayOf(session.start, dayConfig(settings));
            await endSession(db, session, day, { energy, goalResult, note, now: rating.endAt });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            router.back();
          }}
        />
      ) : null}

      <Card style={styles.stayingCard}>
        <Text size={16} weight={600}>
          Staying on it
        </Text>
        <StatusRow label="Phone" value="not tracked yet" />
        <StatusRow label="Mac" value="not connected" />
      </Card>

      <View style={styles.actions}>
        <Button
          label={paused ? 'Resume' : 'Pause'}
          variant="secondary"
          size="lg"
          style={styles.flex}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            (paused ? resumeSession : pauseSession)(db, session.id);
          }}
        />
        <Button
          label="End + rate"
          size="lg"
          style={styles.flex}
          onPress={() => setRating({ endAt: Date.now() })}
        />
      </View>

      <Pressable
        onPress={() => router.push({ pathname: '/log-session', params: { habitId: activity.id } })}
        accessibilityRole="link"
        style={styles.pastLink}>
        <Text size={13} color={colors.muted}>
          Forgot the timer?{' '}
          <Text size={13} color={colors.action}>
            Log a past session
          </Text>
        </Text>
      </Pressable>
    </ScrollView>
  );
}

function BackLink() {
  return (
    <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.back}>
      <Text size={16} color={colors.action}>
        Back
      </Text>
    </Pressable>
  );
}

/** "What kind of music session?": the activity's tags, Add tag, and the one-line goal. */
function TagCard({ session, activity }: { session: Session; activity: Habit }) {
  const db = useSQLiteContext();
  const tags = useDbQuery(`tags:${activity.id}`, (db) => listTags(db, activity.id));
  const [adding, setAdding] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [goal, setGoal] = useState(session.goal ?? '');

  const addTag = async () => {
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
            onSubmitEditing={addTag}
            onBlur={addTag}
            autoFocus
            placeholder="New tag"
            placeholderTextColor={colors.muted}
            keyboardAppearance="dark"
            selectionColor={colors.action}
            accessibilityLabel="New tag"
            style={styles.tagInput}
          />
        ) : (
          <Chip label="Add tag" size="lg" variant="dashed" onPress={() => setAdding(true)} />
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

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statusRow}>
      <Text size={15} color={colors.muted}>
        {label}
      </Text>
      <Text size={15} color={colors.muted}>
        {value}
      </Text>
    </View>
  );
}

/**
 * Current time, re-rendering every second while `running`. A paused timer doesn't need it:
 * activeMs() subtracts the running pause, so the shown time stays put.
 */
function useTicker(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(interval);
  }, [running]);
  return now;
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
  activities: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 4,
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
