import { dayConfig } from '@/settings/model';
import { useSettings } from '@/settings/provider';
import { type Day, dayOf } from '@/time';

import { useNow } from './use-now';

/** The current logical day from the user's boundary hour and timezone. Rolls over live. */
export function useToday(): Day {
  const settings = useSettings();
  return dayOf(useNow(), dayConfig(settings));
}
