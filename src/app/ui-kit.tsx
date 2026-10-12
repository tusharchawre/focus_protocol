import { Redirect } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Badge,
  BigNumber,
  Button,
  Card,
  Checkbox,
  Chip,
  colors,
  Label,
  ProgressBar,
  Screen,
  SegmentedBar,
  Text,
} from '@/ui';

// Dev-only catalogue of every UI kit component. Open with:
// xcrun simctl openurl booted focusprotocol://ui-kit
export default function UiKitScreen() {
  if (!__DEV__) {
    return <Redirect href="/" />;
  }
  return <UiKit />;
}

function UiKit() {
  const [checked, setChecked] = useState(true);
  const [unchecked, setUnchecked] = useState(false);

  return (
    <Screen>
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
        <BigNumber value="1:40" unit=" PM" size={50} unitSize={20} />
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
          <Chip label="Lv 6" size="sm" weight={600} />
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
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
  checkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
