import { StyleSheet, TextInput, type TextInputProps, View } from 'react-native';

import { Label } from './label';
import { fontFamily } from './text';
import { colors } from './tokens';

type TextFieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  /** Large serif input, used for a habit's name. */
  display?: boolean;
};

export function TextField({ label, display = false, ...props }: TextFieldProps) {
  return (
    <View style={styles.field}>
      <Label>{label}</Label>
      <TextInput
        placeholderTextColor={colors.muted}
        selectionColor={colors.action}
        keyboardAppearance="dark"
        accessibilityLabel={label}
        {...props}
        style={[styles.input, display ? styles.display : styles.regular]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: 6,
  },
  input: {
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: 12,
    backgroundColor: colors.card,
    color: colors.text,
  },
  display: {
    minHeight: 56,
    fontFamily: fontFamily(400, true),
    fontSize: 26,
  },
  regular: {
    minHeight: 50,
    fontFamily: fontFamily(400),
    fontSize: 15,
  },
});
