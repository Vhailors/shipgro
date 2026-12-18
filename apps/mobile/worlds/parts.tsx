import React from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { phone, worlds, type World } from "../../../packages/design/src/tokens";
import { appName, headline, look, type Look } from "./look";
import { Press } from "./motion";

// Android has no blur-free offset shadow, so the hard shadow of Arcade and Block party is a
// block of the shadow colour drawn behind the box, inside the box's own bounds.
export function Block({
  l,
  fill,
  edge,
  radius,
  flat,
  level,
  style,
  children,
}: {
  l: Look;
  fill: string;
  edge?: string;
  radius: number;
  flat?: boolean;
  // A flat block that keeps the shadow's room, so it can gain the shadow without changing size.
  level?: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const offset = !l.shadow || (flat && !level) ? 0 : l.shadow.offset;
  return (
    <View style={{ paddingRight: offset, paddingBottom: offset }}>
      {offset > 0 && !flat && (
        <View
          style={{
            position: "absolute",
            left: offset,
            top: offset,
            right: 0,
            bottom: 0,
            borderRadius: radius,
            backgroundColor: l.shadow!.color,
          }}
        />
      )}
      <View
        style={[
          {
            backgroundColor: fill,
            borderWidth: l.border,
            borderColor: edge ?? l.line,
            borderRadius: radius,
          },
          style,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

export function Button({
  w,
  label,
  act,
  tone = "accent",
  room,
}: {
  w: World;
  label: string;
  act: () => void;
  tone?: "accent" | "alt" | "quiet";
  // The longest label this button will carry. It is laid out unseen, so the button and its neighbours
  // stay exactly where they are when the label and tone change.
  room?: string;
}) {
  const l = look(w);
  const fill = { accent: l.accent, alt: l.alt, quiet: "transparent" }[tone];
  const ink = { accent: l.onAccent, alt: l.onAlt, quiet: l.ink }[tone];
  const text: TextStyle = {
    color: ink,
    fontFamily: l.button,
    fontSize: l.button === "VT323" ? 22 : 15,
    textTransform: l.upper ? "uppercase" : "none",
  };
  return (
    <Press accessibilityRole="button" accessibilityLabel={room && label} onPress={act}>
      <Block
        l={l}
        fill={fill}
        radius={l.pill}
        flat={tone === "quiet"}
        level={!!room}
        style={{
          minHeight: phone.target,
          justifyContent: "center",
          paddingHorizontal: 18,
        }}
      >
        {room ? (
          <View>
            <Text importantForAccessibility="no" style={[text, { opacity: 0 }]}>
              {room}
            </Text>
            <View style={[StyleSheet.absoluteFill, { justifyContent: "center" }]}>
              <Text style={[text, { textAlign: "center" }]}>{label}</Text>
            </View>
          </View>
        ) : (
          <Text style={text}>{label}</Text>
        )}
      </Block>
    </Press>
  );
}

export function Brand({ w }: { w: World }) {
  const l = look(w);
  const outline = w === "build" ? null : { borderWidth: 1, borderColor: l.ink };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
      <View
        style={{ flexDirection: "row", gap: 3 }}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {[worlds.build.accent, worlds.tend.accent, worlds.grow.ground].map((color) => (
          <View key={color} style={[{ width: 7, height: 24, backgroundColor: color }, outline]} />
        ))}
      </View>
      <Text style={headline(l, 22)}>{appName}</Text>
    </View>
  );
}

export function Tag({ w, label }: { w: World; label: string }) {
  const l = look(w);
  const grow = w === "grow";
  return (
    <View
      style={{
        alignSelf: "flex-start",
        minHeight: 26,
        justifyContent: "center",
        paddingHorizontal: 10,
        borderRadius: l.pill,
        backgroundColor: grow ? l.line : l.raised,
      }}
    >
      <Text
        style={{
          color: grow ? l.accent : l.ink,
          fontFamily: w === "build" ? l.data : "Geist Medium",
          fontSize: w === "build" ? 18 : 13,
          textTransform: l.upper ? "uppercase" : "capitalize",
        }}
      >
        {label}
      </Text>
    </View>
  );
}

// A closed world: its ground as a strip at the screen edge, with an upright label that
// reads bottom to top as on the web's narrow lanes. The label box is laid out unrotated,
// then turned about its centre, so its position is computed for the turned box.
export function Strip({
  w,
  waiting,
  top,
  open,
}: {
  w: World;
  waiting: number;
  top: number;
  open: () => void;
}) {
  const l = look(w);
  const length = 260;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`Open ${l.name}, ${waiting} waiting`}
      onPress={open}
      style={{ width: phone.strip, alignSelf: "stretch", backgroundColor: l.ground }}
    >
      <Text
        numberOfLines={1}
        style={[
          headline(l, 20),
          {
            position: "absolute",
            width: length,
            height: phone.strip,
            lineHeight: phone.strip,
            left: (phone.strip - length) / 2,
            top: top + (length - phone.strip) / 2,
            textAlign: "right",
            textShadowRadius: 0,
            transform: [{ rotate: "-90deg" }],
          },
        ]}
      >
        {`Open ${l.name}` + (waiting ? ` · ${waiting}` : "")}
      </Text>
    </Press>
  );
}
