import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G } from 'react-native-svg';

import { onBootReady } from '@/boot/ready';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedG = Animated.createAnimatedComponent(G);

/** Drawn 220dp wide, like the native splash image (assets/brand/splash.png), so they line up. */
const SIZE = 220;
const VIEW = 180;
const C = VIEW / 2;
const RING_R = 56;
const TRACK_R = 42;
/** 1dp in viewBox units. */
const DP = VIEW / SIZE;
// react-native-svg has no pathLength: dashes are in user units, so percentages are scaled by
// each circle's circumference.
const RING = 2 * Math.PI * RING_R;
const TRACK = 2 * Math.PI * TRACK_R;

// Timing (ms). Drift lasts while boot work runs, at least MIN_DRIFT; lock-in, dot, hold and fade
// follow, and the whole thing never passes HARD_CAP.
const MIN_DRIFT = 900;
const LOCK = 450;
const DOT_IN = 180;
const HOLD = 150;
const FADE = 250;
const HARD_CAP = 2500;
const LATEST_LOCK = HARD_CAP - (LOCK + DOT_IN + HOLD + FADE);

const EASE = Easing.bezier(0.45, 0.05, 0.55, 0.95);

const RING_STROKE = 10.5;
const FLOAT_PERIOD = 6;
const TRACK_STROKE = 1;
/** The inner track's marker turns counter-clockwise, once every 9 s. */
const TRACK_DEG_PER_S = 40;

/**
 * The four arcs. They start where the Drift mark (the app icon and the native splash) has them,
 * 26 · 22 · 10 · 6 % long at 7 · 41 · 71 · 87 % round from the top, drift clockwise while they
 * stretch and shrink, and end tiled into the ring with one gap at the top (`end`, degrees from
 * the top, and `endLength`, % of the ring).
 */
const ARCS = [
  {
    phase: 25.2,
    length: 26,
    end: 10.8,
    endLength: 25,
    speed: 104,
    amp: -9,
    freq: 2.0,
    wobble: 0.4,
  },
  {
    phase: 147.6,
    length: 22,
    end: 100.8,
    endLength: 25,
    speed: 82,
    amp: 8,
    freq: 1.6,
    wobble: 2.2,
  },
  {
    phase: 255.6,
    length: 10,
    end: 190.8,
    endLength: 25,
    speed: 112,
    amp: 9,
    freq: 2.4,
    wobble: 4.1,
  },
  {
    phase: 313.2,
    length: 6,
    end: 280.8,
    endLength: 19,
    speed: 92,
    amp: 10,
    freq: 1.3,
    wobble: 5.3,
  },
] as const;
type Arc = (typeof ARCS)[number];

/** Where an arc starts (degrees from the top, clockwise) after `t` seconds of drift. */
function driftAngle(arc: Arc, t: number) {
  'worklet';
  // The wobble is slower than the drift, so the motion speeds up and slows down but never
  // reverses; it's zero at t = 0, where the arcs sit as in the Drift mark.
  return arc.phase + arc.speed * t + 9 * (Math.sin(0.9 * t + arc.wobble) - Math.sin(arc.wobble));
}

/** The arc's length (% of the ring) after `t` seconds: stretches and shrinks, never vanishes. */
function driftLength(arc: Arc, t: number) {
  'worklet';
  return Math.max(3, arc.length + arc.amp * Math.sin(arc.freq * t));
}

/**
 * The boot splash (design canvas "Focus Protocol Logo", Splash · boot): the Drift mark coming
 * together while launch work runs. Its first frame is the native splash (assets/brand/splash.png):
 * four arcs and the inner track. The arcs drift clockwise, stretching and shrinking, while the
 * mark floats a little and the track's marker turns the other way; then they lock into the ring
 * with one gap at the top, a green dot fades in there, the track fades, and the overlay fades
 * out. All on the UI thread. Reduce Motion: the final ring and dot, then the fade.
 */
export function BootSplash({ onFirstFrame }: { onFirstFrame: () => Promise<void> }) {
  const reduceMotion = useReducedMotion();
  const [done, setDone] = useState(false);
  const clock = useSharedValue(0);
  const lockAt = useSharedValue(-1);
  const lock = useSharedValue(reduceMotion ? 1 : 0);
  const dot = useSharedValue(reduceMotion ? 1 : 0);
  const trackOpacity = useSharedValue(1);
  const opacity = useSharedValue(1);

  // Boot work done (set from JS); the timing itself runs on the UI thread's frame clock, so the
  // minimum drift is time the arcs were actually seen moving.
  const ready = useSharedValue(0);
  const frames = useFrameCallback((info) => {
    const t = info.timeSinceFirstFrame / 1000;
    clock.set(t);
    if (lockAt.get() >= 0) return;
    const due = (ready.get() === 1 && t >= MIN_DRIFT / 1000) || t >= LATEST_LOCK / 1000;
    if (!due) return;
    lockAt.set(t);
    lock.set(withTiming(1, { duration: LOCK, easing: EASE }));
    dot.set(withDelay(LOCK, withTiming(1, { duration: DOT_IN, easing: EASE })));
    // The inner track has done its job once the ring is whole.
    trackOpacity.set(withDelay(LOCK, withTiming(0, { duration: DOT_IN + HOLD, easing: EASE })));
    opacity.set(
      withDelay(
        LOCK + DOT_IN + HOLD,
        withTiming(0, { duration: FADE, easing: EASE }, () => runOnJS(setDone)(true)),
      ),
    );
  }, false);

  useEffect(() => {
    let faded = false;
    const fadeStatic = () => {
      // Reduce Motion: the final ring and dot are already drawn; only the fade.
      if (faded) return;
      faded = true;
      opacity.set(withTiming(0, { duration: FADE }, () => runOnJS(setDone)(true)));
    };
    const cap = reduceMotion ? setTimeout(fadeStatic, HARD_CAP - FADE) : undefined;
    const unsubscribe = onBootReady(() => {
      if (reduceMotion) fadeStatic();
      else ready.set(1);
    });
    return () => {
      unsubscribe();
      clearTimeout(cap);
    };
  }, [opacity, ready, reduceMotion]);

  useEffect(() => {
    if (done) frames.setActive(false);
  }, [done, frames]);

  // A stop that doesn't need animation frames: a window that isn't drawing them (the Mac app's,
  // hidden or covered) would otherwise keep the splash over the app.
  useEffect(() => {
    const stop = setTimeout(() => setDone(true), HARD_CAP + 1500);
    return () => clearTimeout(stop);
  }, []);

  const overlay = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  const dotProps = useAnimatedProps(() => ({ opacity: dot.get() }));
  const trackProps = useAnimatedProps(() => ({ opacity: trackOpacity.get() }));
  // A slow float while it drifts (a 6 s cycle, so at boot length only its first rise shows),
  // eased back to rest as the arcs lock in.
  const float = useAnimatedStyle(() => {
    const p = (2 * Math.PI * clock.get()) / FLOAT_PERIOD;
    const f = ((1 - Math.cos(p)) / 2) * (1 - lock.get());
    return {
      opacity: 1 - 0.3 * f,
      transform: [
        { translateX: 6 * Math.sin(p) * (1 - lock.get()) },
        { translateY: -14 * f },
        { scale: 1 + 0.08 * f },
        { rotate: `${18 * f}deg` },
      ],
    };
  });
  const marker = useAnimatedProps(() => ({
    // A 5% marker on the inner track, turning slowly counter-clockwise.
    strokeDashoffset: (((clock.get() * TRACK_DEG_PER_S) % 360) / 360) * TRACK,
  }));

  if (done) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.root, overlay]}
      onLayout={() => {
        // The clock starts once the native splash is really gone, so no drift happens unseen.
        void onFirstFrame().then(() => {
          if (!reduceMotion) frames.setActive(true);
        });
      }}>
      <View style={styles.center}>
        <Animated.View style={float}>
          <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${VIEW} ${VIEW}`}>
            {/* Rotated so 0 is the top; arcs then run clockwise from there. */}
            <G rotation={-90} origin={`${C}, ${C}`}>
              <AnimatedG animatedProps={trackProps}>
                <Circle
                  cx={C}
                  cy={C}
                  r={TRACK_R}
                  stroke="#1F1F1F"
                  strokeWidth={TRACK_STROKE}
                  fill="none"
                />
                <AnimatedCircle
                  cx={C}
                  cy={C}
                  r={TRACK_R}
                  stroke="#8E8E93"
                  strokeWidth={TRACK_STROKE}
                  strokeLinecap="round"
                  fill="none"
                  strokeDasharray={[0.05 * TRACK, 0.95 * TRACK]}
                  animatedProps={marker}
                />
              </AnimatedG>
              {ARCS.map((arc, i) => (
                <ArcView key={i} arc={arc} clock={clock} lock={lock} lockAt={lockAt} />
              ))}
            </G>
            {/* The dot, centred in the top gap. */}
            <AnimatedCircle
              cx={C}
              cy={C - RING_R}
              r={3 * DP}
              fill="#3DD26B"
              animatedProps={dotProps}
            />
          </Svg>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

type Shared = ReturnType<typeof useSharedValue<number>>;

function ArcView({
  arc,
  clock,
  lock,
  lockAt,
}: {
  arc: Arc;
  clock: Shared;
  lock: Shared;
  lockAt: Shared;
}) {
  const props = useAnimatedProps(() => {
    const t = clock.get();
    const e = lock.get();
    let angle = driftAngle(arc, t);
    let length = driftLength(arc, t);
    if (e > 0) {
      // Lock-in: blend from where the drift is now to the final tile. The final angle gets whole
      // turns added so it lies ahead of where the drift would be by then: still clockwise.
      const startedAt = lockAt.get() < 0 ? t : lockAt.get();
      const ahead = driftAngle(arc, startedAt + LOCK / 1000) + 15;
      const target = arc.end + 360 * Math.ceil((ahead - arc.end) / 360);
      angle += (target - angle) * e;
      length += (arc.endLength - length) * e;
    }
    // A dash of `length` % of the ring, starting `angle` degrees round.
    const start = (((angle % 360) + 360) % 360) / 360;
    return {
      strokeDasharray: [(length / 100) * RING, (1 - length / 100) * RING],
      strokeDashoffset: -start * RING,
    };
  });
  return (
    <AnimatedCircle
      cx={C}
      cy={C}
      r={RING_R}
      stroke="#F5F5F5"
      strokeWidth={RING_STROKE}
      strokeLinecap="round"
      fill="none"
      animatedProps={props}
    />
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#000000',
    zIndex: 1000,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
