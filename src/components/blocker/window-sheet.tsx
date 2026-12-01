import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { type BlockWindow, isNarrower, windowMinutes } from '@/blocker/model';
import { TimeStepper } from '@/components/setting-editor';
import { formatMinutes } from '@/time';
import { BottomSheet, Button, colors, Label, SegmentedControl, Text } from '@/ui';

import { DayBar } from './day-bar';

const NEW_WINDOW: BlockWindow = { start: '22:00', end: '00:00' };

/**
 * Edits when the sites open: opens and closes, or never, with the day bar as a live preview.
 * Once the blocker has run, a window that opens time blocked now waits 24 hours; the sheet
 * says so before Save.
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
  // The times to come back to after switching to Never and back.
  const [last, setLast] = useState<BlockWindow>(current ?? NEW_WINDOW);
  const changed = JSON.stringify(draft) !== JSON.stringify(current);
  const valid = draft === null || draft.start !== draft.end;
  const waits = armed && changed && !isNarrower(draft, current);
  const edit = (next: BlockWindow) => {
    setDraft(next);
    setLast(next);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View style={styles.head}>
        <Text size={17} weight={600}>
          When sites open
        </Text>
        <Text size={13} color={colors.muted}>
          {draft ? `${formatMinutes(windowMinutes(draft))} a day` : 'Never: blocked all day'}
        </Text>
      </View>

      <DayBar window={draft} now={now} timeZone={timeZone} boundaryHour={boundaryHour} />

      <SegmentedControl
        options={[
          { value: 'window', label: 'Open window' },
          { value: 'never', label: 'Never open' },
        ]}
        value={draft ? 'window' : 'never'}
        onChange={(v) => setDraft(v === 'never' ? null : last)}
        accessibilityLabel="When sites open"
      />

      {draft ? (
        <View style={styles.times}>
          <Label>Opens</Label>
          <TimeStepper
            time={draft.start}
            onChange={(start) => edit({ ...draft, start })}
            label="Opens"
          />
          <Label>Closes</Label>
          <TimeStepper
            time={draft.end}
            onChange={(end) => edit({ ...draft, end })}
            label="Closes"
          />
        </View>
      ) : null}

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
  times: {
    gap: 8,
  },
  caps: {
    letterSpacing: 1.2,
  },
});
