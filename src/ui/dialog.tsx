// Alert.alert that also works in the Mac window: react-native-web's Alert does nothing, and
// WebKit's confirm() answers "no" without asking. Same call as Alert.alert; on the phone it is
// Alert.alert, on the Mac an in-app dialog (DialogHost, mounted once in the root layout).
import { useEffect, useSyncExternalStore } from 'react';
import {
  Alert,
  type AlertButton,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';

import { Text } from './text';
import { colors, fonts } from './tokens';

type Dialog = { title: string; message?: string; buttons: AlertButton[] };

let current: Dialog | null = null;
const listeners = new Set<() => void>();
const set = (dialog: Dialog | null) => {
  current = dialog;
  for (const listener of listeners) listener();
};

export function showDialog(title: string, message?: string, buttons?: AlertButton[]) {
  if (Platform.OS !== 'web') {
    Alert.alert(title, message, buttons);
    return;
  }
  set({ title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] });
}

function choose(button: AlertButton | undefined) {
  set(null);
  button?.onPress?.();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => current;

/** The Mac window's dialogs. Esc picks Cancel; Enter picks the main button. */
export function DialogHost() {
  const dialog = useSyncExternalStore(subscribe, snapshot, snapshot);
  const cancel = dialog?.buttons.find((b) => b.style === 'cancel');
  const main = dialog ? [...dialog.buttons].reverse().find((b) => b.style !== 'cancel') : undefined;

  useEffect(() => {
    if (!dialog || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        choose(cancel ?? (dialog.buttons.length === 1 ? dialog.buttons[0] : undefined));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(main ?? dialog.buttons[0]);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog, cancel, main]);

  if (!dialog || Platform.OS !== 'web') return null;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => choose(cancel)}>
      <Pressable style={styles.backdrop} onPress={() => cancel && choose(cancel)}>
        <Pressable style={styles.card} accessibilityRole="alert" onPress={() => {}}>
          <Text serif size={24}>
            {dialog.title}
          </Text>
          {dialog.message ? (
            <Text size={14} color={colors.muted}>
              {dialog.message}
            </Text>
          ) : null}
          <View style={styles.buttons}>
            {dialog.buttons.map((button, i) => {
              const isMain = button === main;
              const danger = button.style === 'destructive';
              return (
                <Pressable
                  key={`${button.text}-${i}`}
                  accessibilityRole="button"
                  onPress={() => choose(button)}
                  style={({ hovered }) => [
                    styles.button,
                    isMain && !danger && styles.mainButton,
                    danger && styles.dangerButton,
                    hovered && styles.hovered,
                  ]}>
                  <Text
                    style={styles.buttonText}
                    color={
                      isMain && !danger ? colors.onLight : danger ? colors.offTask : colors.text
                    }>
                    {button.text ?? 'OK'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  card: {
    width: '100%',
    maxWidth: 400,
    gap: 12,
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingTop: 8 },
  button: {
    minHeight: 40,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  mainButton: { backgroundColor: colors.text, borderColor: colors.text },
  dangerButton: { borderColor: colors.offTask },
  hovered: { opacity: 0.85 },
  buttonText: { fontFamily: fonts.sans600, fontSize: 14 },
});
