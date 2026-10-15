import { Redirect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { resetDatabase } from '@/db/migrate';
import { seedDemoData } from '@/db/seed';
import { useMockMode } from '@/tracking/mock-mode';
import type { MockScenario } from '@/tracking/mode';

import {
  Badge,
  BigNumber,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Chip,
  ChoiceCard,
  CircleToggle,
  colors,
  IconButton,
  Label,
  PlusIcon,
  ProgressBar,
  Screen,
  SegmentedBar,
  SegmentedControl,
  Text,
  TextField,
} from '@/ui';

// Dev-only catalogue of every UI kit component. Open with:
// xcrun simctl openurl booted focusprotocol://ui-kit
export default function UiKitScreen() {
  if (!__DEV__) {
    return <Redirect href="/" />;
  }
  return <UiKit />;
}

const SCENARIOS: [MockScenario, string][] = [
  ['good', 'Good day'],
  ['slip', 'Slip day'],
  ['sick', 'Sick, idle afternoon'],
  ['heavyJunk', 'Heavy Junk'],
  ['noData', 'No data yet'],
  ['noPermission', 'Permission missing'],
];

function UiKit() {
  const db = useSQLiteContext();
  const { mode, switchTo } = useMockMode();
  const [checked, setChecked] = useState(true);
  const [unchecked, setUnchecked] = useState(false);
  const [segment, setSegment] = useState<'check' | 'timed' | 'count'>('check');
  const [choice, setChoice] = useState<'growth' | 'maintenance'>('maintenance');
  const [day, setDay] = useState(true);
  const [text, setText] = useState('Multivitamin');

  const confirm = (title: string, message: string, action: () => Promise<void>) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Do it',
        style: 'destructive',
        onPress: () => action().then(() => Alert.alert('Done')),
      },
    ]);

  return (
    <Screen underHeader>
      <Section title="Dev data">
        <Text size={13} color={colors.muted}>
          Seeding wipes the database first, then adds demo habits with two weeks of history.
        </Text>
        <Row>
          <Button
            label="Seed demo data"
            onPress={() =>
              confirm('Seed demo data?', 'This wipes all data first.', () => seedDemoData(db))
            }
          />
          <Button
            label="Reset DB"
            variant="secondary"
            onPress={() =>
              confirm('Reset database?', 'All habits and logs are deleted.', () =>
                resetDatabase(db),
              )
            }
          />
        </Row>
      </Section>

      <Section title="Mock tracking">
        <Text size={13} color={colors.muted}>
          A scenario runs on a fresh copy of your data, so nothing done in it (auto-marks, taps,
          logs) reaches your real habits. Off returns to the real data and deletes the copy.
        </Text>
        <View style={styles.wrap}>
          <Chip
            label="Off · real data"
            size="lg"
            variant={mode === null ? 'selected' : 'default'}
            onPress={() => switchTo(null)}
          />
          {SCENARIOS.map(([value, label]) => (
            <Chip
              key={value}
              label={label}
              size="lg"
              variant={mode?.scenario === value ? 'selected' : 'default'}
              onPress={() => switchTo(value)}
            />
          ))}
        </View>
      </Section>

      <Section title="Text">
        <Text serif size={34}>
          Instrument Serif 34
        </Text>
        <Text size={16} weight={600}>
          Instrument Sans 600 · 16
        </Text>
        <Text size={15} weight={500}>
          Instrument Sans 500 · 15
        </Text>
        <Text size={15}>Instrument Sans 400 · 15</Text>
        <Text size={13} color={colors.muted}>
          Muted · 13
        </Text>
        <Text size={15} color={colors.action}>
          Action · 15
        </Text>
      </Section>

      <Section title="Label">
        <Label>Wake-up routine</Label>
      </Section>

      <Section title="BigNumber">
        <BigNumber value="13:40" size={50} />
        <BigNumber value={25} unit="m" />
        <BigNumber value={3} unit="/4" />
      </Section>

      <Section title="Chip variants">
        <Row>
          <Chip label="Default" />
          <Chip label="Selected" variant="selected" />
          <Chip label="Good · done" variant="good" />
          <Chip label="Action" variant="action" />
          <Chip label="Add tag" variant="dashed" />
        </Row>
      </Section>

      <Section title="Chip sizes">
        <Row>
          <Chip label="Small" size="sm" weight={600} />
          <Chip label="Medium" size="md" />
          <Chip label="Large" size="lg" />
        </Row>
      </Section>

      <Section title="Badge">
        <Row>
          <Badge label="Earned" tone="good" />
          <Badge label="Slip" tone="offTask" />
        </Row>
      </Section>

      <Section title="Button">
        <Row>
          <Button label="Start" />
          <Button label="Pause" variant="secondary" />
        </Row>
        <Row>
          <Button label="End + rate" size="lg" style={styles.flex} />
          <Button label="Pause" variant="secondary" size="lg" style={styles.flex} />
        </Row>
      </Section>

      <Section title="ProgressBar">
        <ProgressBar progress={0.72} />
        <ProgressBar progress={0.3} color={colors.offTask} height={6} />
      </Section>

      <Section title="SegmentedBar">
        <SegmentedBar
          segments={[
            { value: 30, color: colors.chipBorder },
            { value: 26, color: colors.good },
            { value: 8, color: colors.offTask },
            { value: 36, color: colors.chip },
          ]}
        />
        <SegmentedBar
          height={6}
          gap={4}
          segmentRadius={3}
          segments={[colors.good, colors.good, colors.good, colors.chipBorder].map((color) => ({
            value: 1,
            color,
          }))}
        />
      </Section>

      <Section title="CardHeader">
        <CardHeader title="Wake-up routine" detail="after waking · 3/4" />
      </Section>

      <Section title="IconButton">
        <IconButton accessibilityLabel="Add">
          <PlusIcon color={colors.onLight} />
        </IconButton>
      </Section>

      <Section title="TextField">
        <TextField label="What's the habit?" display value={text} onChangeText={setText} />
        <TextField label="When / then" placeholder="After my glass of water…" />
      </Section>

      <Section title="SegmentedControl">
        <SegmentedControl
          options={[
            { value: 'check', label: 'Check' },
            { value: 'timed', label: 'Timed' },
            { value: 'count', label: 'Count' },
          ]}
          value={segment}
          onChange={setSegment}
        />
      </Section>

      <Section title="ChoiceCard">
        <View style={styles.choices}>
          <ChoiceCard
            title="Growth"
            subtitle="adds to score + pillar"
            selected={choice === 'growth'}
            onPress={() => setChoice('growth')}
          />
          <ChoiceCard
            title="Maintenance"
            subtitle="streak only, light"
            selected={choice === 'maintenance'}
            onPress={() => setChoice('maintenance')}
          />
        </View>
      </Section>

      <Section title="CircleToggle">
        <View style={styles.choices}>
          <CircleToggle label="M" selected={day} onPress={() => setDay((d) => !d)} />
          <CircleToggle label="T" selected={!day} onPress={() => setDay((d) => !d)} />
        </View>
      </Section>

      <Section title="Checkbox">
        <View style={styles.checkRow}>
          <Text>Glass of water</Text>
          <Checkbox checked={checked} onChange={setChecked} accessibilityLabel="Glass of water" />
        </View>
        <View style={styles.checkRow}>
          <Text>10-min walk, no phone</Text>
          <Checkbox
            checked={unchecked}
            onChange={setUnchecked}
            accessibilityLabel="10-min walk, no phone"
          />
        </View>
      </Section>
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <Label>{title}</Label>
      {children}
    </Card>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
  choices: {
    flexDirection: 'row',
    gap: 8,
  },
  checkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
