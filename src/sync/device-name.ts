// This phone's name for the Mac's linked devices: brand and model from React Native.
import { Platform } from 'react-native';

import { setDeviceName } from './engine';

export function rememberDeviceName() {
  const c = (Platform.constants ?? {}) as { Brand?: string; Model?: string };
  const name = [c.Brand, c.Model].filter(Boolean).join(' ');
  setDeviceName(
    name
      ? `${name.charAt(0).toUpperCase()}${name.slice(1)}`
      : Platform.OS === 'ios'
        ? 'iPhone'
        : 'Phone',
  );
}
