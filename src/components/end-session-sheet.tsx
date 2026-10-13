import { useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import type { GoalResult } from '@/db/repos/sessions';
import {
  BigNumber,
  BottomSheet,
  Button,
  CheckIcon,
  Chip,
  colors,
  fonts,
  Label,
  radius,
  Text,
} from '@/ui';

const ENERGY = [
  { value: 1, label: 'Drained', height: 40 },
  { value: 2, label: 'Low', height: 53 },
  { value: 3, label: 'Okay', height: 66 },
  { value: 4, label: 'Good', height: 79 },
  { value: 5, label: 'Charged', height: 92 },
];

const GOAL_RESULTS: { value: GoalResult; label: string }[] = [
  { value: 'done', label: 'Done' },
  { value: 'partly', label: 'Partly' },
  { value: 'not_yet', label: 'Not yet' },
];

type EndSessionSheetProps = {
  minutes: number;
  /** "Music · Write raps" */
  title: string;
  goal: string | null;
  quota: number;
  /** Minutes already logged today before this session. */
  loggedToday: number;
  onSave: (result: { energy: number | null; goalResult: GoalResult | null; note: string }) => void;
  onKeepGoing: () => void;
  onDiscard: () => void;
};

/** End + rate (design/screens/14-end-session.html), over the dimmed timer. */
export function EndSessionSheet({
  minutes,
  title,
  goal,
  quota,
  loggedToday,
  onSave,
  onKeepGoing,
  onDiscard,
}: EndSessionSheetProps) {
  const [energy, setEnergy] = useState<number | null>(null);
  const [goalResult, setGoalResult] = useState<GoalResult | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const quotaHit = loggedToday + minutes >= quota;
  const toGo = Math.max(0, quota - loggedToday - minutes);

  const confirmDiscard = () =>
    Alert.alert('Discard this session?', `${minutes} min won't be logged.`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onDiscard },
    ]);

  return (
    <BottomSheet visible onClose={onKeepGoing} gap={18}>
      <View style={styles.summary}>
        <View style={styles.flex}>
          <Label>Session done</Label>
          <View style={styles.minutes}>
            <BigNumber value={minutes} unit=" min" size={48} unitSize={22} />
          </View>
          <Text size={14} color={colors.muted} style={styles.title}>
            {title}
          </Text>
        </View>
        <View style={[styles.badge, quotaHit ? styles.badgeHit : styles.badgeOpen]}>
          {quotaHit ? <CheckIcon size={14} color={colors.goodSoftText} strokeWidth={2.8} /> : null}
          <Text
            size={13}
            weight={quotaHit ? 600 : 400}
            color={quotaHit ? colors.goodSoftText : colors.muted}>
            {quotaHit ? `${quota}m quota hit` : `${toGo}m to quota`}
          </Text>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.energyHeader}>
          <Label>Energy after</Label>
          {energy ? (
            <Text size={14} weight={600}>
              {energy} ·{' '}
              <Text size={14} color={colors.muted}>
                {ENERGY[energy - 1].label}
              </Text>
            </Text>
          ) : null}
        </View>
        <View
          style={styles.bars}
          accessibilityRole="radiogroup"
          accessibilityLabel="Energy, 1 to 5">
          {ENERGY.map((level) => {
            const filled = energy !== null && level.value <= energy;
            const selected = level.value === energy;
            return (
              <Pressable
                key={level.value}
                onPress={() => setEnergy(selected ? null : level.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${level.value}, ${level.label}`}
                style={[
                  styles.bar,
                  { height: level.height },
                  filled ? styles.barFilled : styles.barEmpty,
                  selected && styles.barSelected,
                ]}>
                <Text
                  size={13}
                  weight={selected ? 700 : filled ? 600 : 400}
                  color={filled ? colors.onLight : colors.muted}>
                  {level.value}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.energyEnds}>
          <Text size={12} color={colors.muted}>
            Drained
          </Text>
          <Text size={12} color={colors.muted}>
            Charged
          </Text>
        </View>
      </View>

      <View style={styles.goalSection}>
        {goal ? (
          <>
            <Label>{`Goal · ${goal}`}</Label>
            <View style={styles.goalChips}>
              {GOAL_RESULTS.map(({ value, label }) => (
                <Chip
                  key={value}
                  label={label}
                  size="lg"
                  variant={
                    goalResult !== value
                      ? 'default'
                      : value === 'done'
                        ? 'goodSelected'
                        : 'selected'
                  }
                  onPress={() => setGoalResult(goalResult === value ? null : value)}
                />
              ))}
            </View>
          </>
        ) : (
          <Label>What got done?</Label>
        )}
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="One line"
          placeholderTextColor={colors.muted}
          keyboardAppearance="dark"
          selectionColor={colors.action}
          returnKeyType="done"
          accessibilityLabel="What got done"
          style={styles.note}
        />
      </View>

      <View style={styles.actions}>
        <Button
          label="Save session"
          size="xl"
          disabled={saving}
          onPress={() => {
            setSaving(true);
            onSave({ energy, goalResult, note });
          }}
        />
        <View style={styles.row}>
          <Button
            label="Keep going"
            variant="tonal"
            size="tall"
            style={styles.flex}
            onPress={onKeepGoing}
          />
          <Button
            label="Discard…"
            variant="ghost"
            size="tall"
            style={styles.flex}
            onPress={confirmDiscard}
          />
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  summary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    gap: 12,
  },
  minutes: {
    marginTop: 4,
  },
  title: {
    marginTop: 2,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
  },
  badgeHit: {
    backgroundColor: colors.goodSoftBg,
  },
  badgeOpen: {
    backgroundColor: colors.chip,
  },
  section: {
    gap: 10,
  },
  energyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  bars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    height: 92,
  },
  bar: {
    flex: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barFilled: {
    backgroundColor: colors.action,
  },
  barEmpty: {
    backgroundColor: colors.chip,
    borderWidth: 1,
    borderColor: colors.chipBorder,
  },
  barSelected: {
    outlineWidth: 1.5,
    outlineColor: colors.text,
    outlineOffset: 2,
    outlineStyle: 'solid',
  },
  energyEnds: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  goalSection: {
    gap: 8,
  },
  goalChips: {
    flexDirection: 'row',
    gap: 8,
  },
  note: {
    minHeight: 50,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    borderRadius: 16,
    backgroundColor: colors.background,
    color: colors.text,
    fontFamily: fonts.sans400,
    fontSize: 15,
  },
  actions: {
    gap: 10,
    marginTop: 6,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
  },
});
