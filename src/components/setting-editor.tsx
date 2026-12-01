import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BOUNDARY_HOURS, clampNumber, cleanText, type Field, validRange } from '@/settings/fields';
import { defaultSettings, type Settings, type TimeRange } from '@/settings/model';
import { deviceTimeZone, formatMinutes, type WeekStartsOn } from '@/time';
import {
  BottomSheet,
  Button,
  Chip,
  colors,
  NumberWheel,
  Text,
  TextField,
  TimeRangeWheel,
  TimeWheel,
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
      const values: number[] = [];
      for (let v = field.min; v <= field.max; v += field.step) values.push(v);
      if (!values.includes(n)) values.push(n);
      values.sort((a, b) => a - b);
      return (
        <NumberWheel
          value={n}
          values={values}
          onChange={(next) => setDraft(clampNumber(next, field))}
          format={(v) =>
            field.kind === 'minutes'
              ? formatMinutes(v)
              : field.kind === 'hours'
                ? `${v}h`
                : String(v)
          }
          label={field.label}
        />
      );
    }
    case 'time':
      return <TimeWheel value={draft as string} onChange={setDraft} label={field.label} />;
    case 'range': {
      const r = draft as TimeRange;
      return (
        <TimeRangeWheel
          start={r.start}
          end={r.end}
          onChange={(next) => setDraft(next)}
          labels={['Start', 'End']}
        />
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
});
