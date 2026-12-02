// A site's logo tile on Blocking (the redesign: rounded squares). Common sites get a simple
// drawn mark in their colour; any other site, its first letter. Drawn here, never fetched: the
// app makes no network calls.
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { colors, radius, Text } from '@/ui';

const SIZE = 36;

type Mark = { bg: string; draw: () => React.ReactElement };

const white = '#FFFFFF';

const MARKS: Record<string, Mark> = {
  'youtube.com': {
    bg: '#FF0033',
    draw: () => <Path d="M9 6.5v11l9.5-5.5z" fill={white} />,
  },
  'reddit.com': {
    bg: '#FF4500',
    draw: () => (
      <>
        <Path d="M4 14c0-3 3.6-5 8-5s8 2 8 5-3.6 5-8 5-8-2-8-5z" fill={white} />
        <Circle cx={9} cy={13.5} r={1.3} fill="#FF4500" />
        <Circle cx={15} cy={13.5} r={1.3} fill="#FF4500" />
        <Circle cx={17.5} cy={5.5} r={1.6} fill={white} />
      </>
    ),
  },
  'x.com': {
    bg: '#000000',
    draw: () => (
      <Path d="M5 5l14 14M19 5L5 19" stroke={white} strokeWidth={2.6} strokeLinecap="round" />
    ),
  },
  'instagram.com': {
    bg: '#D62976',
    draw: () => (
      <>
        <Rect
          x={5}
          y={5}
          width={14}
          height={14}
          rx={4.5}
          stroke={white}
          strokeWidth={2}
          fill="none"
        />
        <Circle cx={12} cy={12} r={3.3} stroke={white} strokeWidth={2} fill="none" />
        <Circle cx={16.4} cy={7.6} r={1} fill={white} />
      </>
    ),
  },
  'facebook.com': {
    bg: '#1877F2',
    draw: () => (
      <Path
        d="M13.5 20v-6.5h2.3l.4-2.7h-2.7V9.2c0-.8.3-1.3 1.4-1.3h1.4V5.5c-.7-.1-1.5-.2-2.2-.2-2.2 0-3.6 1.3-3.6 3.7v1.8H8v2.7h2.5V20z"
        fill={white}
      />
    ),
  },
  'netflix.com': {
    bg: '#000000',
    draw: () => <Path d="M8 4h3l3 9V4h3v16h-3l-3-9v9H8z" fill="#E50914" />,
  },
  'primevideo.com': {
    bg: '#1A98FF',
    draw: () => <Path d="M9.5 7.5v9l7.5-4.5z" fill={white} />,
  },
  'twitch.tv': {
    bg: '#9146FF',
    draw: () => (
      <Path
        d="M6 4l-1 3.5V18h4v2h2.5l2-2H17l3-3V4zm12 10l-2 2h-3l-2 2v-2H8V6h10zM15 8.5v4M11.5 8.5v4"
        stroke={white}
        strokeWidth={1.4}
        fill="none"
      />
    ),
  },
  'tiktok.com': {
    bg: '#000000',
    draw: () => (
      <Path
        d="M14 4v10.5a3 3 0 1 1-3-3M14 4c.5 2.3 2 3.6 4.5 3.8"
        stroke={white}
        strokeWidth={2.2}
        fill="none"
        strokeLinecap="round"
      />
    ),
  },
  'linkedin.com': {
    bg: '#0A66C2',
    draw: () => (
      <Path
        d="M7 10v8M7 6.5v.1M11 18v-5c0-2 1.3-3 2.7-3 1.6 0 2.3 1 2.3 3v5M11 10v8"
        stroke={white}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    ),
  },
};
MARKS['twitter.com'] = MARKS['x.com'];
MARKS['youtu.be'] = MARKS['youtube.com'];

/** The mark for a site or any of its subdomains/paths ('m.youtube.com/shorts' → YouTube). */
function markFor(site: string): Mark | null {
  const host = site.split('/')[0];
  const labels = host.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const mark = MARKS[labels.slice(i).join('.')];
    if (mark) return mark;
  }
  return null;
}

export function SiteLogo({
  site,
  letter,
  muted,
}: {
  site: string;
  letter?: string;
  muted?: boolean;
}) {
  const mark = letter ? null : markFor(site);
  if (mark) {
    return (
      <View style={[styles.tile, { backgroundColor: mark.bg }, muted && styles.muted]}>
        <Svg width={22} height={22} viewBox="0 0 24 24">
          {mark.draw()}
        </Svg>
      </View>
    );
  }
  return (
    <View style={[styles.tile, styles.plain]}>
      <Text serif size={19} color={muted ? colors.muted : colors.text}>
        {letter ?? site.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: SIZE,
    height: SIZE,
    borderRadius: radius.tile,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plain: {
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.chip,
  },
  muted: {
    opacity: 0.45,
  },
});
