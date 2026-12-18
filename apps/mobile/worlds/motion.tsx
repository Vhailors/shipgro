import React, { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useIsFocused } from "expo-router";
import { motion, relay, worldOrder, type World } from "../../../packages/design/src/tokens";
import { look } from "./look";

const ease = Easing.bezier(...motion.ease);
const depth = relay.depthPct / 100;

// Where each part starts before it settles flat. React Native has no translateZ, so a scale stands in
// for the distance a tilted part travels towards the reader.
const poses = {
  lane: { opacity: 0.55, perspective: 900, y: 16, tilt: 0, scale: 0.955 },
  item: { opacity: 0.42, perspective: 850, y: 32, tilt: 18, scale: 0.895 },
  note: { opacity: 0, perspective: 850, y: 8, tilt: 0, scale: 1 },
} as const;

// True until the system has answered, while the app is not in front or a notification has opened another
// inbox over this one, and for as long as the system or the shared still-frames value asks for no motion.
const Still = createContext(true);
export function MotionSettings({ children }: { children: ReactNode }) {
  const covered = !useIsFocused(),
    [reduced, reduce] = useState(true),
    [away, leave] = useState(AppState.currentState !== "active");
  useEffect(() => {
    let heard = false;
    const reducing = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => {
        heard = true;
        reduce(v);
      }),
      leaving = AppState.addEventListener("change", (s) => leave(s !== "active"));
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (!heard) reduce(v);
    });
    return () => {
      heard = true;
      reducing.remove();
      leaving.remove();
    };
  }, []);
  return (
    <Still.Provider value={relay.stillFrames || reduced || away || covered}>{children}</Still.Provider>
  );
}

type Clock = { time: Animated.Value; resting: boolean };
// A clock in milliseconds that runs to `length` once, when its owner mounts. An interrupted clock jumps to
// its end: a part is either on its way or finished, never left part way.
function useClock(length: number, plays = true): Clock {
  const still = useContext(Still) || !plays;
  const [time] = useState(() => new Animated.Value(still ? length : 0)),
    [running, run] = useState(!still),
    [resting, rest] = useState(still);
  if (still && running) run(false);
  useEffect(() => {
    if (resting) return;
    // The jump goes through the native driver too, and the part rests only once the driver says it is
    // done. The driver writes straight to the views, so a style taken off while it still runs can lose to
    // its last frame and leave the part where that frame put it.
    const play = Animated.timing(time, {
      toValue: length,
      duration: running ? length : 0,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    const begin = () => play.start(({ finished }) => finished && rest(true));
    if (!running) return begin();
    // Two frames, so the clock starts once the parts are on screen at their start. The frame that draws
    // a new lane is its slowest, and the curve covers most of its distance in the first few.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(begin);
    });
    return () => {
      cancelAnimationFrame(frame);
      play.stop();
    };
  }, [running, resting]);
  return { time, resting };
}

// The native driver cannot ease an interpolation, so a part that starts later than its clock follows the
// shared curve through these points.
const points = Array.from({ length: 13 }, (_, i) => i / 12);
const along = (time: Animated.Value, from: number, to: number, ms: number, at = 0) =>
  time.interpolate({
    inputRange: points.map((p) => at + p * ms),
    outputRange: points.map((p) => from + (to - from) * ease(p)),
    extrapolate: "clamp",
  });

function Part({
  clock: { time, resting },
  pose,
  ms,
  at,
  from = 1,
  style,
  children,
}: {
  clock: Clock;
  pose: keyof typeof poses;
  ms: number;
  at?: number;
  from?: 1 | -1;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const p = poses[pose];
  const [moving] = useState(() => ({
    opacity: along(time, p.opacity, 1, ms, at),
    transform: [
      { perspective: p.perspective },
      {
        rotateX: along(time, p.tilt * depth, 0, ms, at).interpolate({
          inputRange: [0, 90],
          outputRange: ["0deg", "90deg"],
        }),
      },
      { translateY: along(time, p.y * depth * from, 0, ms, at) },
      { scale: along(time, 1 - (1 - p.scale) * depth, 1, ms, at) },
    ],
  }));
  return (
    // Without its own layer a fading card would let the hard shadow behind it show through.
    <Animated.View needsOffscreenAlphaCompositing style={[style, !resting && moving]}>
      {children}
    </Animated.View>
  );
}

const hidden = {
  importantForAccessibility: "no-hide-descendants",
  accessibilityElementsHidden: true,
} as const;

const steps = 6;
const Opening = createContext<(Clock & { from: 1 | -1 }) | null>(null);
// The open world. Only a lane the reader opened from its strip moves: the world they left draws back to
// its own strip while the new one comes forward. `hold` finishes the opening at once, for an item chosen
// before its lane has arrived.
export function Lane({
  w,
  left,
  hold,
  children,
}: {
  w: World;
  left?: World;
  hold: boolean;
  children: ReactNode;
}) {
  const clock = useClock(motion.entrance + motion.stagger * steps, left !== undefined && !hold);
  const from = left && worldOrder.indexOf(left) < worldOrder.indexOf(w) ? 1 : -1;
  // The cover takes the taps on what it still hides. It stops just short of nothing: Android reads a view
  // scaled to exactly zero as its full size, and would give it every touch until it is removed.
  const [scaleX] = useState(() => along(clock.time, 1, 0.0001, motion.entrance));
  return (
    <Opening.Provider value={{ ...clock, from }}>
      <View style={{ flex: 1, overflow: "hidden" }}>
        {children}
        {left && !clock.resting && (
          <Animated.View
            {...hidden}
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: look(left).ground,
                transformOrigin: from > 0 ? "left center" : "right center",
                transform: [{ scaleX }],
              },
            ]}
          />
        )}
      </View>
    </Opening.Provider>
  );
}

export function Rise({
  step = 0,
  style,
  children,
}: {
  step?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const lane = useContext(Opening)!;
  return (
    <Part
      clock={lane}
      pose={step ? "item" : "lane"}
      from={step ? 1 : lane.from}
      ms={motion.entrance}
      at={Math.min(step, steps) * motion.stagger}
      style={style}
    >
      {children}
    </Part>
  );
}

// What must not move under a finger is first drawn once the lane around it is at rest.
export function Settled({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return useContext(Opening)!.resting && <View style={style}>{children}</View>;
}

// Clipped to its own place, so evidence on its way up never crosses the buttons below it.
export function Evidence({ plays, children }: { plays: boolean; children: ReactNode }) {
  return (
    <View style={{ overflow: "hidden" }}>
      <Part clock={useClock(motion.entrance, plays)} pose="item" ms={motion.entrance} style={{ gap: 12 }}>
        {children}
      </Part>
    </View>
  );
}

export function Note({ plays, children }: { plays: boolean; children: ReactNode }) {
  return (
    <Part clock={useClock(motion.state, plays)} pose="note" ms={motion.state}>
      {children}
    </Part>
  );
}

// Terminal output, uncovered from its first line down.
export function Uncover({ cover, inset, children }: { cover: string; inset: number; children: ReactNode }) {
  const clock = useClock(motion.entrance);
  const [scaleY] = useState(() => along(clock.time, 1, 0, motion.entrance));
  return (
    <Part clock={clock} pose="note" ms={motion.state}>
      {children}
      {!clock.resting && (
        <Animated.View
          {...hidden}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: inset,
            right: inset,
            top: inset,
            bottom: inset,
            backgroundColor: cover,
            transformOrigin: "center bottom",
            transform: [{ scaleY }],
          }}
        />
      )}
    </Part>
  );
}

const Fading = Animated.createAnimatedComponent(Pressable);
export function Press({
  style,
  ...props
}: Omit<PressableProps, "style" | "onPressIn" | "onPressOut"> & { style?: StyleProp<ViewStyle> }) {
  const still = useContext(Still),
    // A short press is released late, through the handler of an earlier render, so a fade asks here.
    latest = useRef(still),
    goal = useRef(1);
  const [opacity] = useState(() => new Animated.Value(1));
  function fade(toValue: number) {
    goal.current = toValue;
    if (latest.current) opacity.setValue(toValue);
    else
      Animated.timing(opacity, {
        toValue,
        duration: motion.press,
        easing: ease,
        useNativeDriver: true,
      }).start();
  }
  useEffect(() => {
    latest.current = still;
    if (still) opacity.setValue(goal.current);
  }, [still]);
  return (
    <Fading
      {...props}
      needsOffscreenAlphaCompositing
      onPressIn={() => fade(0.8)}
      onPressOut={() => fade(1)}
      style={[style, { opacity }]}
    />
  );
}
