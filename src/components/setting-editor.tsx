import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  BOUNDARY_HOURS,
  clampNumber,
  cleanText,
  type Field,
  shiftTime,
  validRange,
} from '@/settings/fields';
import { defaultSettings, type Settings, type TimeRange } from '@/settings/model';
import { deviceTimeZone, formatMinutes, formatTimeOfDay, type WeekStartsOn } from '@/time';
import {
  BottomSheet,
  Button,
  Chip,
  colors,
  MinusIcon,
  PlusIcon,
  PressableScale,
  Text,
  TextField,
} from '@/ui';

type Value = Settings[Field['key']];

/**
 * Edits one setting in a sheet: the right control for its kind, Save, and a way back to the
 * default. The caller saves in `onSave` and closes; nothing is written until Save.
 */
export function SettingEditor({
  field,
  settings,
  visible,
  onClose,
  onClosed,
  onSave,
}: {
  field: Field;
  settings: Settings;
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onSave: (value: Value) => void;
}) {
  const [draft, setDraft] = useState<Value>(settings[field.key]);
  const fallback = defaultSettings()[field.key];
  const valid = field.kind !== 'range' || validRange(draft as TimeRange);
  const changed = JSON.stringify(draft) !== JSON.stringify(settings[field.key]);
  const save = () => {
    if (field.kind === 'text') onSave(cleanText(draft as string, field.maxLength));
    else onSave(draft);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View style={styles.head}>
        <Text size={17} weight={600}>
          {field.label}
        </Text>
        {field.help ? (
          <Text size={13} color={colors.muted}>
            {field.help}
          </Text>
        ) : null}
      </View>

      <Control field={field} draft={draft} setDraft={setDraft} />

      {field.kind === 'boundary' || field.kind === 'timeZone' ? (
        <Text size={12} color={colors.muted} style={styles.caps}>
          CHANGES WHICH DAY PAST EVENTS COUNT TOWARD
        </Text>
      ) : null}
      {!valid ? (
        <Text size={12} color={colors.offTask} style={styles.caps}>
          START AND END CAN&apos;T BE THE SAME
        </Text>
      ) : null}

      <View style={styles.buttons}>
        {field.kind !== 'timeZone' &&
        JSON.stringify(draft) !== JSON.stringify(fallback) &&
        field.kind !== 'text' ? (
          <Button
            label="Default"
            variant="secondary"
            size="lg"
            style={styles.flex}
            onPress={() => setDraft(fallback)}
          />
        ) : null}
        <Button
          label="Save"
          size="lg"
          style={styles.flex}
          disabled={!changed || !valid}
          onPress={save}
        />
      </View>
    </BottomSheet>
  );
}

function Control({
  field,
  draft,
  setDraft,
}: {
  field: Field;
  draft: Value;
  setDraft: (value: Value) => void;
}) {
  switch (field.kind) {
    case 'text':
      return (
        <TextField
          label={field.label}
          value={draft as string}
          onChangeText={setDraft}
          maxLength={field.maxLength}
          autoFocus
          returnKeyType="done"
        />
      );
    case 'minutes':
    case 'hours':
    case 'count': {
      const n = draft as number;
      const set = (next: number) => setDraft(clampNumber(next, field));
      const shown =
        field.kind === 'minutes' ? formatMinutes(n) : field.kind === 'hours' ? `${n}h` : String(n);
      return (
        <Stepper
          value={shown}
          onLess={n > field.min ? () => set(n - field.step) : undefined}
          onMore={n < field.max ? () => set(n + field.step) : undefined}
          less={`Less ${field.label}`}
          more={`More ${field.label}`}
        />
      );
    }
    case 'time':
      return <TimeStepper time={draft as string} onChange={setDraft} label={field.label} />;
    case 'range': {
      const r = draft as TimeRange;
      return (
        <View style={styles.range}>
          <Text size={12} color={colors.muted} style={styles.caps}>
            START
          </Text>
          <TimeStepper
            time={r.start}
            onChange={(start) => setDraft({ ...r, start })}
            label={`${field.label} start`}
          />
          <Text size={12} color={colors.muted} style={styles.caps}>
            END
          </Text>
          <TimeStepper
            time={r.end}
            onChange={(end) => setDraft({ ...r, end })}
            label={`${field.label} end`}
          />
        </View>
      );
    }
    case 'boundary':
      return (
        <View style={styles.chips}>
          {BOUNDARY_HOURS.map((h) => (
            <Chip
              key={h}
              size="lg"
              label={`${String(h).padStart(2, '0')}:00`}
              variant={draft === h ? 'action' : 'default'}
              onPress={() => setDraft(h)}
            />
          ))}
        </View>
      );
    case 'weekStart':
      return (
        <View style={styles.chips}>
          {(
            [
              [1, 'Monday'],
              [0, 'Sunday'],
              [6, 'Saturday'],
            ] as [WeekStartsOn, string][]
          ).map(([day, label]) => (
            <Chip
              key={day}
              size="lg"
              label={label}
              variant={draft === day ? 'action' : 'default'}
              onPress={() => setDraft(day)}
            />
          ))}
        </View>
      );
    case 'timeZone': {
      const device = deviceTimeZone();
      return (
        <View style={styles.range}>
          <Text serif size={30}>
            {draft as string}
          </Text>
          {device !== draft ? (
            <Chip
              size="lg"
              label={`Use this phone's · ${device}`}
              variant="action"
              onPress={() => setDraft(device)}
            />
          ) : (
            <Text size={13} color={colors.muted}>
              Same as this phone
            </Text>
          )}
        </View>
      );
    }
  }
}

/** HH:MM with hour and 5-minute steps, wrapping round midnight. */
export function TimeStepper({
  time,
  onChange,
  label,
}: {
  time: string;
  onChange: (time: string) => void;
  label: string;
}) {
  return (
    <View style={styles.timeRow}>
      <StepButton label={`${label} an hour earlier`} onPress={() => onChange(shiftTime(time, -60))}>
        <Text size={13} color={colors.text}>
          −1h
        </Text>
      </StepButton>
      <StepButton
        label={`${label} 5 minutes earlier`}
        onPress={() => onChange(shiftTime(time, -5))}>
        <MinusIcon color={colors.text} size={16} />
      </StepButton>
      <Text serif size={40} tabular style={styles.value}>
        {formatTimeOfDay(time)}
      </Text>
      <StepButton label={`${label} 5 minutes later`} onPress={() => onChange(shiftTime(time, 5))}>
        <PlusIcon color={colors.text} size={16} />
      </StepButton>
      <StepButton label={`${label} an hour later`} onPress={() => onChange(shiftTime(time, 60))}>
        <Text size={13} color={colors.text}>
          +1h
        </Text>
      </StepButton>
    </View>
  );
}

function Stepper({
  value,
  onLess,
  onMore,
  less,
  more,
}: {
  value: string;
  onLess?: () => void;
  onMore?: () => void;
  less: string;
  more: string;
}) {
  return (
    <View style={styles.timeRow}>
      <StepButton label={less} onPress={onLess}>
        <MinusIcon color={colors.text} size={16} />
      </StepButton>
      <Text serif size={44} tabular style={styles.value}>
        {value}
      </Text>
      <StepButton label={more} onPress={onMore}>
        <PlusIcon color={colors.text} size={16} />
      </StepButton>
    </View>
  );
}

function StepButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress?: () => void;
  children: ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      style={[styles.step, !onPress && styles.disabled]}>
      {children}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  head: {
    gap: 4,
  },
  caps: {
    letterSpacing: 1.2,
  },
  flex: {
    flex: 1,
  },
  buttons: {
    flexDirection: 'row',
    gap: 8,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  range: {
    gap: 8,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  value: {
    flex: 1,
    textAlign: 'center',
    lineHeight: 50,
  },
  step: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  disabled: {
    opacity: 0.35,
  },
});
