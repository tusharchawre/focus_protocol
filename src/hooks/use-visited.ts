import { useIsFocused } from 'expo-router';
import { useState } from 'react';

/**
 * True from the first time this screen is focused. Native tabs mount every tab at launch, so a
 * tab that's rarely opened (Journal, Review) waits for its first visit before it loads
 * anything, instead of queueing its queries in front of Today's.
 */
export function useVisited() {
  const focused = useIsFocused();
  const [visited, setVisited] = useState(focused);
  if (focused && !visited) setVisited(true);
  return visited || focused;
}
