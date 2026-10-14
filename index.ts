// App entry. Background tasks must be defined before anything renders, including when Android
// starts the app without UI just to run one, so the tracking task is defined first.
import './src/tracking/background';
import 'expo-router/entry';
