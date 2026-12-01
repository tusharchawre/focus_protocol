import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { type BlockWindow, isNarrower, windowMinutes } from '@/blocker/model';
import { formatMinutes } from '@/time';
import { BottomSheet, Button, colors, PressableScale, Text, TimeRangeWheel } from '@/ui';

import { DayBar } from './day-bar';

const NEW_WINDOW: BlockWindow = { start: '22:00', end: '00:00' };

/**
 * Edits when the sites and apps open: one dial for opens and closes, with the day bar as a live
 * preview, or blocked all day. Once the blocker has run, a window that opens time blocked now
 * waits 24 hours; the sheet says so before Save.
 */
export function WindowSheet({
  current,
  armed,
  now,
  timeZone,
  boundaryHour,
  visible,
  onClose,
  onClosed,
  onSave,
}: {
  current: BlockWindow | null;
  armed: boolean;
  now: number;
  timeZone: string;
  boundaryHour: number;
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onSave: (window: BlockWindow | null) => void;
}) {
  const [draft, setDraft] = useState<BlockWindow | null>(current);
  // The times to come back to after "Block all day" and back.
  const [last, setLast] = useState<BlockWindow>(current ?? NEW_WINDOW);
  const changed = JSON.stringify(draft) !== JSON.stringify(current);
  const valid = draft === null || draft.start !== draft.end;
  const waits = armed && changed && !isNarrower(draft, current);

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View style={styles.head}>
        <Text size={17} weight={600}>
          When sites and apps open
        </Text>
        <Text size={13} color={colors.muted}>
          {draft ? `${formatMinutes(windowMinutes(draft))} a day` : 'Never: blocked all day'}
        </Text>
      </View>

      <DayBar window={draft} now={now} timeZone={timeZone} boundaryHour={boundaryHour} />

      {draft ? (
        <TimeRangeWheel
          start={draft.start}
          end={draft.end}
          labels={['Opens', 'Closes']}
          onChange={(next) => {
            setDraft(next);
            setLast(next);
          }}
        />
      ) : (
        <View style={styles.never}>
          <Text serif size={34}>
            Blocked all day
          </Text>
        </View>
      )}

      <PressableScale
        onPress={() => setDraft(draft ? null : last)}
        accessibilityRole="button"
        style={styles.link}>
        <Text size={14} color={colors.action}>
          {draft ? 'Block all day instead' : `Open ${last.start}–${last.end} instead`}
        </Text>
      </PressableScale>

      {!valid ? (
        <Text size={12} color={colors.offTask} style={styles.caps}>
          OPENS AND CLOSES CAN&apos;T BE THE SAME
        </Text>
      ) : waits ? (
        <Text size={12} color={colors.offTask} style={styles.caps}>
          OPENS TIME THAT&apos;S BLOCKED NOW, SO IT STARTS IN 24 HOURS
        </Text>
      ) : null}

      <Button
        label={waits ? 'Save · starts in 24 h' : 'Save'}
        size="lg"
        disabled={!changed || !valid}
        onPress={() => onSave(draft)}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: {
    gap: 4,
  },
  never: {
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  link: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  caps: {
    letterSpacing: 1.2,
  },
});
