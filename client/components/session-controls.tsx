import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import { useAgent, type AgentRef, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { dotKind, type DotKind } from "../model/model.ts";
import { TOUCH_TOOL } from "../model/appearance.ts";
import { HOVER_ALPHA, tint } from "../model/tint.ts";
import { solidPin } from "./icons.ts";
import { useT } from "../i18n.ts";

export const ICON = 14;
export const GAP = 6;
export const PAD = 12;
export const INDENT = PAD + ICON + GAP;

export function Problem({
  note,
  status,
  error,
  reload,
  reset,
}: {
  note: object;
  status: "invalid" | "error";
  error: string;
  reload: () => void;
  reset: () => void;
}) {
  const { t } = useT();
  return (
    <View>
      <Text style={note}>{error}</Text>
      <Pressable accessibilityRole="button" onPress={reload}>
        <Text style={note}>{t("common.reload")}</Text>
      </Pressable>
      {status === "invalid" ? (
        <Pressable accessibilityRole="button" onPress={reset}>
          <Text style={note}>{t("common.resetSettings")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Choice<T extends string>({
  options,
  value,
  onChange,
  view,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  view: PluginSidebarViewProps;
}) {
  const { colors } = view.theme;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          accessibilityRole="button"
          accessibilityState={{ selected: o.value === value }}
          onPress={() => onChange(o.value)}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 4,
            backgroundColor: o.value === value ? colors.surface2 : undefined,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              color: o.value === value ? colors.foreground : colors.foregroundMuted,
              fontWeight: o.value === value ? "600" : "400",
            }}
          >
            {o.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export const TouchContext = createContext(false);
/** Where each drawn session row can be reached, so the list can scroll to one. */
export const RowRefs = createContext<Map<string, unknown> | null>(null);

const DOT = 7;
const DOT_HALO = 11;

function PulseDot({ style, halo }: { style: object; halo: string }) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.35, duration: 750, useNativeDriver: false }),
        Animated.timing(opacity, { toValue: 1, duration: 750, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={{
        width: DOT_HALO,
        height: DOT_HALO,
        borderRadius: DOT_HALO / 2,
        backgroundColor: halo,
        alignItems: "center",
        justifyContent: "center",
        marginRight: 4,
        marginLeft: -2,
        opacity,
      }}
    >
      <View style={style} />
    </Animated.View>
  );
}

export function Dot({ kind, colors }: { kind: DotKind; colors: PluginSidebarViewProps["theme"]["colors"] }) {
  const core = { width: DOT, height: DOT, borderRadius: DOT / 2 };
  const base = { ...core, marginRight: 6 };
  if (kind === "working") return <PulseDot style={{ ...core, backgroundColor: colors.statusSuccess }} halo={tint(colors.statusSuccess, 0.24, "transparent")} />;
  if (kind === "error") return <View style={{ ...base, backgroundColor: colors.statusDanger }} />;
  if (kind === "ready") return <View style={{ ...base, borderWidth: 1.5, borderColor: colors.statusSuccess }} />;
  return <View style={{ ...base, backgroundColor: "transparent" }} />;
}

/** Follows the live agent, so the marker changes the moment its turn starts or ends. */
export function LiveDot({ agentRef, colors }: { agentRef: AgentRef; colors: PluginSidebarViewProps["theme"]["colors"] }) {
  const status = useAgent(agentRef, (agent) => agent.status);
  return <Dot kind={dotKind(status)} colors={colors} />;
}

const TIP_LINE = 22;
const TOOL = 22;
export const PROJECT_ROW = 32;

export function TipBubble({
  text,
  colors,
  below = false,
}: {
  text: string;
  colors: PluginSidebarViewProps["theme"]["colors"];
  below?: boolean;
}) {
  const multiline = text.includes("\n");
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        right: 6,
        ...(below || multiline ? { top: "100%", marginTop: 2 } : { top: -TIP_LINE }),
        zIndex: 40,
        paddingHorizontal: 6,
        paddingVertical: multiline ? 4 : 2,
        borderRadius: 5,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface2,
        ...(multiline ? { maxWidth: 260 } : {}),
      }}
    >
      <Text numberOfLines={multiline ? 6 : 1} style={{ color: colors.foreground, fontSize: 11, ...(multiline ? { lineHeight: 15 } : {}) }}>
        {text}
      </Text>
    </View>
  );
}

export function Tool({
  icon,
  solid,
  label,
  color,
  onPress,
  onTip,
}: {
  icon?: string;
  solid?: boolean;
  label: string;
  color: string;
  onPress: () => void;
  onTip: (label: string | null) => void;
}) {
  const touch = useContext(TouchContext);
  const [hovered, setHovered] = useState(false);
  const width = touch ? 22 : TOOL;
  const height = touch ? TOUCH_TOOL : TOOL;
  const glyph = touch ? 14 : 13;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => {
        setHovered(true);
        onTip(label);
      }}
      onHoverOut={() => {
        setHovered(false);
        onTip(null);
      }}
      style={{
        width,
        height,
        borderRadius: 5,
        backgroundColor: hovered && !touch ? tint(color, HOVER_ALPHA * 2.2, "transparent") : undefined,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {solid ? <Icon icon={{ svg: solidPin }} size={glyph} color={color} /> : <Icon name={icon ?? "Circle"} size={glyph} color={color} />}
    </Pressable>
  );
}

export function Arrows({ color, onUp, onDown, onTip }: { color: string; onUp: () => void; onDown: () => void; onTip: (l: string | null) => void }) {
  const { t } = useT();
  return (
    <>
      <Tool icon="ChevronUp" label={t("common.moveUp")} color={color} onPress={onUp} onTip={onTip} />
      <Tool icon="ChevronDown" label={t("common.moveDown")} color={color} onPress={onDown} onTip={onTip} />
    </>
  );
}

/**
 * Draggable floating scroll-to-top button (`ArrowUpToLine`). Distinguishes taps (< 5px) from drags
 * so users can move it away from bottom session actions on both desktop and mobile.
 */
export function ScrollTopButton({
  colors,
  compact,
  label,
  onPress,
}: {
  colors: PluginSidebarViewProps["theme"]["colors"];
  compact: boolean;
  label: string;
  onPress: () => void;
}) {
  const size = compact ? 38 : 34;
  const [pos, setPos] = useState({ right: 14, bottom: 16 });
  const posRef = useRef(pos);
  posRef.current = pos;
  const origin = useRef(pos);
  const moved = useRef(false);
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
        onPanResponderGrant: () => {
          moved.current = false;
          origin.current = posRef.current;
        },
        onPanResponderMove: (_, g) => {
          if (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4) moved.current = true;
          if (!moved.current) return;
          setPos({
            right: Math.max(8, Math.min(260, origin.current.right - g.dx)),
            bottom: Math.max(8, Math.min(480, origin.current.bottom - g.dy)),
          });
        },
        onPanResponderRelease: () => {
          if (!moved.current) onPressRef.current();
        },
      }),
    [],
  );

  return (
    <View
      {...responder.panHandlers}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{
        position: "absolute",
        right: pos.right,
        bottom: pos.bottom,
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.surface2,
        borderWidth: 1,
        borderColor: colors.border,
        alignItems: "center",
        justifyContent: "center",
        zIndex: 40,
        opacity: 0.94,
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
        elevation: 4,
      }}
    >
      <Icon name="ArrowUpToLine" size={compact ? 17 : 15} color={colors.foreground} />
    </View>
  );
}
