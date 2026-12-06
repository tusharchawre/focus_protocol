import { useSQLiteContext } from 'expo-sqlite';
import { Platform, StyleSheet, View } from 'react-native';

import { setSetting } from '@/db/repos/settings';
import { useDbQuery } from '@/db/use-db-query';
import { useSettings } from '@/settings/provider';
import { MAC_FIRST_ID } from '@/sync/tables';
import { Card, CheckIcon, colors, haptic, Label, PressableScale, Screen, Text } from '@/ui';

type CountHabit = { id: number; name: string };

/** The id as the Mac numbers it: settings sync as they are (src/sync/reading.ts). */
const canonical = (id: number) => (id < 0 ? MAC_FIRST_ID - id : id);

/**
 * Settings › PageOS: which count habit the pages read in PageOS are added to. Adding is all it
 * does; logging by hand (physical books) works the same either way.
 */
export default function PageosScreen() {
  const db = useSQLiteContext();
  const settings = useSettings();
  const habits = useDbQuery(
    'pageos-habits',
    (d) =>
      d.getAllAsync<CountHabit>(
        "SELECT id, name FROM habit WHERE type = 'count' AND archived = 0 ORDER BY sort_order, id",
      ),
    ['habits'],
  );
  const chosen = settings.pageosHabitId;
  const choose = (id: number | null) => {
    haptic.select();
    void setSetting(db, 'pageosHabitId', id);
  };

  return (
    <Screen underHeader>
      <Text serif size={34} style={styles.title}>
        PageOS
      </Text>
      <Text size={14} color={colors.muted} style={styles.note}>
        Pages you read in PageOS{Platform.OS === 'web' ? ' on this Mac or your phone' : ''} are
        added to this habit, about a paperback page each. Pages you log by hand still count.
      </Text>
      <Label style={styles.section}>Add pages to</Label>
      <Card style={styles.card}>
        <Choice title="Off" detail="PageOS adds nothing" on={chosen == null} onPress={() => choose(null)} />
        {(habits ?? []).map((h) => (
          <View key={h.id}>
            <View style={styles.divider} />
            <Choice
              title={h.name}
              on={chosen != null && canonical(h.id) === chosen}
              onPress={() => choose(canonical(h.id))}
            />
          </View>
        ))}
      </Card>
      {habits && habits.length === 0 ? (
        <Text size={13} color={colors.muted} style={styles.note}>
          No count habits yet. Add one (say “Read”, counted in pages) to collect PageOS pages.
        </Text>
      ) : null}
    </Screen>
  );
}

function Choice({
  title,
  detail,
  on,
  onPress,
}: {
  title: string;
  detail?: string;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={styles.row}>
      <View style={styles.rowText}>
        <Text size={16}>{title}</Text>
        {detail ? (
          <Text size={13} color={colors.muted}>
            {detail}
          </Text>
        ) : null}
      </View>
      {on ? <CheckIcon color={colors.text} size={18} /> : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  title: { paddingHorizontal: 4 },
  section: { paddingTop: 6, paddingHorizontal: 4 },
  note: { paddingHorizontal: 4 },
  card: {
    paddingVertical: 0,
    paddingHorizontal: 4,
    gap: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  rowText: { flex: 1, gap: 2 },
  divider: { height: 1, backgroundColor: colors.divider },
});
