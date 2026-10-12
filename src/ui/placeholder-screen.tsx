import { StyleSheet, View } from 'react-native';

import { Screen } from './screen';
import { Text } from './text';
import { colors } from './tokens';

type PlaceholderScreenProps = {
  title: string;
  message: string;
};

export function PlaceholderScreen({ title, message }: PlaceholderScreenProps) {
  return (
    <Screen>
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
