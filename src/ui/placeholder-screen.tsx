import { StyleSheet, View } from 'react-native';

import { Screen } from './screen';
import { Text } from './text';
import { colors } from './tokens';

type PlaceholderScreenProps = {
  title: string;
  message: string;
  underHeader?: boolean;
};

export function PlaceholderScreen({ title, message, underHeader }: PlaceholderScreenProps) {
  return (
    <Screen underHeader={underHeader}>
      <View style={styles.header}>
        <Text serif size={34}>
          {title}
        </Text>
        <Text size={15} color={colors.muted}>
          {message}
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 4,
    gap: 4,
  },
});
