import { StyleSheet, View } from 'react-native';

import { Text } from './text';
import { colors } from './tokens';

type CardHeaderProps = {
  title: string;
  detail?: string;
  detailSize?: number;
};

/** Card title (16, semibold) with a small muted detail on the right. */
export function CardHeader({ title, detail, detailSize = 12 }: CardHeaderProps) {
  return (
    <View style={styles.row}>
      <Text size={16} weight={600}>
        {title}
      </Text>
      {detail ? (
        <Text size={detailSize} color={colors.muted}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
});
