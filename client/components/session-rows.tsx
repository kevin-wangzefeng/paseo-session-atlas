import { memo, useCallback, useContext, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAgent, type AgentRef, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { resolveLiveTitle } from "../model/session-data.ts";
import {
  GROUP_LIMIT,
  NO_PROJECT,
  OTHER,
  bucketByWorkspace,
  dotKind,
  formatReviewFiles,
  formatTime,
  parsePendingReview,
  pendingReviewEqual,
  summaryKind,
  visibleItems,
  type DotKind,
  type Group,
  type HiddenGroup,
  type PendingReview,
  type Session,
} from "../model/model.ts";
import { HOVER_ALPHA, SELECTED_ALPHA, tint } from "../model/tint.ts";
import { TOOL_HEIGHT, lineHeightFor, rowHeight, type TitleStyle, type TitleStyles } from "../model/appearance.ts";
import { DropLine, Grip, useReorder, type Reorder } from "./drag.tsx";
import { useRowHover } from "./hover.ts";
import { MarqueeText } from "./marquee.tsx";
import { solidPin } from "./icons.ts";
import { sessionRowProps } from "./web.ts";
import { Arrows, Choice, Dot, GAP, ICON, INDENT, LiveDot, PAD, RowRefs, TipBubble, Tool } from "./session-controls.tsx";
import { displayGroup, useT } from "../i18n.ts";

export function Zone({
  view,
  styles,
  compact,
  first,
  title,
  count,
  showCount,
  summary,
  collapsed,
  onToggle,
  sorts,
  empty,
  isEmpty,
  children,
}: {
  view: PluginSidebarViewProps;
  styles: TitleStyles;
  compact: boolean;
  first?: boolean;
  title: string;
  count: number;
  showCount: boolean;
  summary?: DotKind;
  collapsed: boolean;
  onToggle: () => void;
  sorts: { label: string; options: { value: string; label: string }[]; value: string; onChange: (value: never) => void }[];
  empty: string;
  isEmpty: boolean;
  children: React.ReactNode;
}) {
  const { t } = useT();
  const { colors } = view.theme;
  const row = useRowHover(`z:${title}`, compact);
  const [sortOpen, setSortOpen] = useState(false);
  const zone = styles.zone;
  return (
    <View style={first ? undefined : { marginTop: 8 }}>
      {first ? null : <View style={{ height: 1, backgroundColor: colors.border, opacity: 0.35 }} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={collapsed ? t("sidebar.expand", { name: title }) : t("sidebar.collapse", { name: title })}
        onPress={onToggle}
        style={{
          height: rowHeight(zone, compact),
          flexDirection: "row",
          alignItems: "center",
          marginHorizontal: 6,
          paddingLeft: PAD - 6,
          paddingRight: 6,
          borderRadius: 6,
          backgroundColor: row.hovered ? colors.surface2 : undefined,
          zIndex: row.tip ? 30 : 0,
        }}
        {...row.hover}
      >
        <Text style={{ color: zone.color, fontSize: zone.size, lineHeight: lineHeightFor(zone.size), fontWeight: "600" }}>{title}</Text>
        {showCount ? <Text style={{ color: colors.foregroundMuted, fontSize: Math.max(11, zone.size - 3), marginLeft: 4 }}>{`(${count})`}</Text> : null}
        <View style={{ marginLeft: 4 }}>
          <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={Math.max(ICON, zone.size - 1)} color={zone.color} />
        </View>
        <View style={{ flex: 1 }} />
        {collapsed && summary && summary !== "none" ? <Dot kind={summary} colors={colors} /> : null}
        {sorts.length > 0 ? <Tool icon="ArrowUpDown" label={t("common.sort")} color={colors.foregroundMuted} onPress={() => setSortOpen((o) => !o)} onTip={row.setTip} /> : null}
        {row.tip ? <TipBubble text={row.tip} colors={colors} /> : null}
      </Pressable>
      {collapsed ? null : (
        <View>
          {sortOpen ? (
            <View style={{ paddingBottom: 4 }}>
              {sorts.map((s) => (
                <View key={s.label} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: PAD, paddingVertical: 3 }}>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11, width: 28 }}>{s.label}</Text>
                  <Choice options={s.options} value={s.value} onChange={s.onChange as (v: string) => void} view={view} />
                </View>
              ))}
            </View>
          ) : null}
          {isEmpty ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 11, paddingLeft: INDENT, paddingVertical: 6 }}>{empty}</Text>
          ) : (
            children
          )}
        </View>
      )}
    </View>
  );
}

export type Mode = "normal" | "pinned" | "recent" | "hidden" | "review";

export interface GroupProps {
  group: Group | HiddenGroup;
  mode: Mode;
  view: PluginSidebarViewProps;
  styles: TitleStyles;
  now: number;
  compact: boolean;
  collapsed: boolean;
  expanded: boolean;
  busyId: string | null;
  activeId: string | null;
  byWorkspace: boolean;
  showCount: boolean;
  liveById: ReadonlyMap<string, AgentRef>;
  clearedReviewIds?: ReadonlySet<string>;
  manualProjects: boolean;
  manualSessions: boolean;
  onToggle: () => void;
  onMore: () => void;
  onOpen: (session: Session) => void;
  onPinSession: (id: string) => void;
  onHideSession: (id: string) => void;
  onPinProject: () => void;
  onHideProject: () => void;
  onMoveProject: (direction: -1 | 1) => void;
  onMoveSession: (id: string, direction: -1 | 1) => void;
  onReorderSession: (id: string, to: number) => void;
  projectDrag?: { reorder: Reorder; ids: readonly string[] };
  onMenuProject: (name: string) => void;
  onNewInProject: (name: string) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  onMenuSession: (id: string) => void;
}

export function GroupView(props: GroupProps) {
  const { t } = useT();
  const { group, mode, view, collapsed, expanded } = props;
  const { colors } = view.theme;
  const row = useRowHover(`g:${mode}:${group.title}`, props.compact);
  const groupTitle = displayGroup(group.title, t);
  const flatZone = mode === "pinned" || mode === "recent" || mode === "review";
  const { items, hidden } = flatZone ? { items: group.items, hidden: 0 } : visibleItems(group, expanded);
  const pendingCount = group.items.reduce((n, x) => n + (x.pendingReview && !props.clearedReviewIds?.has(x.id) ? 1 : 0), 0);
  const projectHidden = "projectHidden" in group && group.projectHidden;
  const muted = colors.foregroundMuted;
  const showHeader = !flatZone;
  const project = props.styles.project;
  const layered = props.byWorkspace && !flatZone;
  const manualSessions = props.manualSessions && !layered;
  const sessionReorder = useReorder((id, to) => props.onReorderSession(id, to));
  const sessionIds = items.map((x) => x.id);
  const projectDragging = props.projectDrag?.reorder.drag?.id === group.title ? props.projectDrag.reorder.drag : null;
  const dragProject = props.manualProjects && !props.compact && props.projectDrag ? props.projectDrag : null;
  return (
    <View
      onLayout={props.projectDrag?.reorder.layout(group.title)}
      style={
        projectDragging
          ? { transform: [{ translateY: projectDragging.dy }], zIndex: 60, opacity: 0.92, backgroundColor: colors.surface1 }
          : undefined
      }
    >
      {showHeader ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={collapsed ? t("sidebar.expand", { name: groupTitle }) : t("sidebar.collapse", { name: groupTitle })}
          onPress={() => {
            if (props.projectDrag?.reorder.recentlyDragged()) return;
            props.onToggle();
          }}
          style={{
            height: rowHeight(project, props.compact),
            marginTop: 4,
            marginHorizontal: 6,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: PAD - 6,
            paddingRight: 6,
            borderRadius: 6,
            backgroundColor: row.hovered ? colors.surface2 : undefined,
            zIndex: row.tip ? 30 : 0,
          }}
          {...row.hover}
        >
          <Icon name={collapsed ? "Folder" : "FolderOpen"} size={ICON} color={project.color} />
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, marginLeft: GAP, color: project.color, fontSize: project.size, lineHeight: lineHeightFor(project.size), fontWeight: "700" }}
          >
            {groupTitle}
          </Text>
          {props.showCount ? <Text style={{ marginLeft: 4, color: muted, fontSize: Math.max(11, project.size - 1) }}>{`(${group.items.length})`}</Text> : null}
          {group.pinned && mode === "normal" ? (
            <View style={{ marginLeft: 4 }}>
              <Icon icon={{ svg: solidPin }} size={11} color={muted} />
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {row.showTools || projectDragging ? (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              {dragProject ? (
                <Grip color={muted} size={TOOL_HEIGHT} handlers={dragProject.reorder.handlers(group.title, dragProject.ids)} />
              ) : null}
              {props.manualProjects && props.compact ? (
                <Arrows color={muted} onUp={() => props.onMoveProject(-1)} onDown={() => props.onMoveProject(1)} onTip={row.setTip} />
              ) : null}
              {mode === "normal" ? (
                <>
                  <Tool
                    icon="Pin"
                    solid={group.pinned}
                    label={group.pinned ? t("sidebar.unpinProject") : t("sidebar.pinProject")}
                    color={group.pinned ? colors.foreground : muted}
                    onPress={props.onPinProject}
                    onTip={row.setTip}
                  />
                  <Tool icon="EyeOff" label={t("sidebar.hideProject")} color={muted} onPress={props.onHideProject} onTip={row.setTip} />
                </>
              ) : projectHidden ? (
                <Tool icon="Undo2" label={t("sidebar.unhideProject")} color={muted} onPress={props.onHideProject} onTip={row.setTip} />
              ) : null}
              {mode === "normal" && group.title !== OTHER ? (
                <Tool icon="Plus" label={t("sidebar.newSession")} color={muted} onPress={() => props.onNewInProject(group.title)} onTip={row.setTip} />
              ) : null}
              <Tool icon="MoreHorizontal" label={t("common.more")} color={muted} onPress={() => props.onMenuProject(group.title)} onTip={row.setTip} />
            </View>
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              {collapsed && pendingCount > 0 ? (
                <View
                  accessibilityLabel={t("sidebar.pendingReviewGroupCount", { count: pendingCount })}
                  style={{
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: tint(colors.statusWarning, 0.45, colors.statusWarning),
                    backgroundColor: tint(colors.statusWarning, 0.14, "transparent"),
                  }}
                >
                  <Text style={{ color: colors.statusWarning, fontSize: 10, fontWeight: "600", lineHeight: 13 }}>
                    {`⏳ ${pendingCount}`}
                  </Text>
                </View>
              ) : null}
              {collapsed && summaryKind(group.items.map((x) => x.status)) !== "none" ? (
                <Dot kind={summaryKind(group.items.map((x) => x.status))} colors={colors} />
              ) : null}
            </View>
          )}
          {row.tip ? <TipBubble text={row.tip} colors={colors} /> : null}
        </Pressable>
      ) : null}
      {collapsed
        ? null
        : (layered ? bucketByWorkspace(items) : [{ key: "", name: "", kind: undefined, items }]).flatMap((bucket) => [
            layered ? (
              <WorkspaceHeader
                key={`ws:${bucket.key}`}
                workspaceId={bucket.key}
                name={bucket.name}
                kind={bucket.kind}
                count={bucket.items.length}
                compact={props.compact}
                colors={colors}
                onOpen={props.onOpenWorkspace}
              />
            ) : null,
            ...bucket.items.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              mode={mode}
              projectHidden={projectHidden}
              view={view}
              style={props.styles.session}
              now={props.now}
              compact={props.compact}
              busy={props.busyId === session.id}
              selected={props.activeId === session.id}
              liveRef={props.liveById.get(session.id)}
              clearedReview={Boolean(props.clearedReviewIds?.has(session.id))}
              manual={manualSessions}
              reorder={sessionReorder}
              ids={sessionIds}
              onOpen={props.onOpen}
              onPin={props.onPinSession}
              onHide={props.onHideSession}
              onMove={props.onMoveSession}
              onMenu={props.onMenuSession}
            />
            )),
          ])}
      {sessionReorder.drag?.line != null ? (
        <DropLine y={sessionReorder.drag.line} left={INDENT} color={colors.accent} />
      ) : null}
      {!collapsed && !flatZone && group.items.length > GROUP_LIMIT ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? t("sidebar.collapse", { name: groupTitle }) : t("sidebar.expandMore", { count: hidden })}
          onPress={props.onMore}
          style={{ paddingLeft: INDENT, paddingVertical: 4 }}
        >
          <Text style={{ color: muted, fontSize: 11 }}>{expanded ? t("sidebar.collapseLess") : t("sidebar.expandMore", { count: hidden })}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A workspace's caption inside a project: clickable to jump straight to that workspace (or worktree). */
function WorkspaceHeader({
  workspaceId,
  name,
  kind,
  count,
  compact,
  colors,
  onOpen,
}: {
  workspaceId: string;
  name: string;
  kind?: string;
  count: number;
  compact: boolean;
  colors: PluginSidebarViewProps["theme"]["colors"];
  onOpen?: (workspaceId: string) => void;
}) {
  const { t } = useT();
  const mark = 11;
  const row = useRowHover(`ws:${workspaceId || name}`, compact);
  const clickable = Boolean(workspaceId && onOpen);
  const iconName = kind === "worktree" ? "GitBranch" : "Layers";
  const content = (
    <>
      <Icon name={iconName} size={mark} color={row.hovered && clickable ? colors.foreground : colors.foregroundMuted} />
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          marginLeft: INDENT - (PAD + (ICON - mark) / 2) - mark,
          color: row.hovered && clickable ? colors.foreground : colors.foregroundMuted,
          fontSize: 11,
          fontWeight: "600",
        }}
      >
        {name}
      </Text>
      <Text style={{ marginLeft: 6, color: colors.foregroundMuted, fontSize: 11, opacity: 0.7 }}>{count}</Text>
    </>
  );
  const baseStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    height: 22,
    marginHorizontal: 6,
    paddingLeft: PAD - 6 + (ICON - mark) / 2,
    paddingRight: 8,
    marginTop: 2,
    borderRadius: 6,
  };
  if (!clickable) return <View style={baseStyle}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("sidebar.openWorkspace", { name })}
      onPress={() => onOpen?.(workspaceId)}
      style={{
        ...baseStyle,
        backgroundColor: row.hovered ? colors.surface2 : undefined,
      }}
      {...row.hover}
    >
      {content}
    </Pressable>
  );
}

export interface SessionRowProps {
  session: Session;
  mode: Mode;
  projectHidden: boolean;
  view: PluginSidebarViewProps;
  style: TitleStyle;
  now: number;
  compact: boolean;
  busy: boolean;
  selected: boolean;
  liveRef: AgentRef | undefined;
  clearedReview?: boolean;
  manual: boolean;
  reorder: Reorder;
  ids: readonly string[];
  onOpen: (session: Session) => void;
  onPin: (id: string) => void;
  onHide: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onMenu: (id: string) => void;
}

/** Follows the live agent's title and review labels so external renames and pending-review flags update immediately. */
function LiveSessionRow(props: SessionRowProps & { liveRef: AgentRef }) {
  const liveTitle = useAgent(props.liveRef, (agent) => agent.title);
  const liveReviewStatus = useAgent(props.liveRef, (agent) => agent.labels?.review_status ?? "");
  const liveReviewFiles = useAgent(props.liveRef, (agent) => agent.labels?.review_files ?? "");
  const livePending =
    liveReviewStatus === null
      ? props.session.pendingReview
      : parsePendingReview({ review_status: liveReviewStatus, review_files: liveReviewFiles ?? "" });
  const pendingReview = props.clearedReview ? undefined : livePending;
  return <SessionRowInner {...props} displayTitle={resolveLiveTitle(liveTitle, props.session.title)} pendingReview={pendingReview} />;
}

export function SessionRow(props: SessionRowProps) {
  if (props.liveRef) return <LiveSessionRow {...props} liveRef={props.liveRef} />;
  return <SessionRowInner {...props} displayTitle={props.session.title} pendingReview={props.clearedReview ? undefined : props.session.pendingReview} />;
}

const SessionRowInner = memo(function SessionRowInner({
  session,
  displayTitle,
  pendingReview,
  mode,
  projectHidden,
  view,
  style,
  now,
  compact,
  busy,
  selected,
  liveRef,
  manual,
  reorder,
  ids,
  onOpen,
  onPin,
  onHide,
  onMove,
  onMenu,
}: SessionRowProps & { displayTitle: string; pendingReview: PendingReview | undefined }) {
  const { t } = useT();
  const { colors } = view.theme;
  const refs = useContext(RowRefs);
  const rowRef = useCallback(
    (node: unknown) => {
      if (!refs) return;
      if (node) refs.set(session.id, node);
      else refs.delete(session.id);
    },
    [refs, session.id],
  );
  const row = useRowHover(`s:${mode}:${session.id}`, compact);
  const dragging = reorder.drag?.id === session.id ? reorder.drag : null;
  const title = `${busy ? t("sidebar.restoringPrefix") : ""}${displayTitle}`;
  const muted = colors.foregroundMuted;
  const canUnhide = mode === "hidden" && !projectHidden;
  const hasTools = true;
  const showTools = hasTools && (row.showTools || dragging !== null);
  const showGroupTag = mode === "pinned" || mode === "recent" || mode === "review";
  const pendingTip = pendingReview
    ? pendingReview.files.length > 0
      ? t("sidebar.pendingReviewTip", { files: formatReviewFiles(pendingReview.files).join("\n") })
      : t("sidebar.pendingReviewTipEmpty")
    : null;
  const pendingPill = pendingReview ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pendingTip ?? t("sidebar.pendingReviewBadge")}
      onPress={() => {
        if (reorder.recentlyDragged()) return;
        onOpen(session);
      }}
      onHoverIn={pendingTip && !compact ? () => row.setTip(pendingTip) : undefined}
      onHoverOut={pendingTip && !compact ? () => row.setTip(null) : undefined}
      style={{
        marginLeft: 5,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: tint(colors.statusWarning, 0.45, colors.statusWarning),
        backgroundColor: tint(colors.statusWarning, 0.14, "transparent"),
        flexShrink: 0,
      }}
    >
      <Text numberOfLines={1} style={{ color: colors.statusWarning, fontSize: 10, fontWeight: "600", lineHeight: 13 }}>
        {t("sidebar.pendingReviewBadge")}
      </Text>
    </Pressable>
  ) : null;
  return (
    <Pressable
      ref={rowRef}
      accessibilityRole="button"
      accessibilityLabel={t("sidebar.openSession", { title: displayTitle })}
      onPress={() => {
        if (reorder.recentlyDragged()) return;
        onOpen(session);
      }}
      {...sessionRowProps(session.id)}
      onLongPress={compact ? () => onMenu(session.id) : undefined}
      onLayout={reorder.layout(session.id)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        ...(compact ? { minHeight: rowHeight(style, true), paddingVertical: 4 } : { height: rowHeight(style) }),
        marginHorizontal: 6,
        paddingLeft: INDENT - 6,
        paddingRight: 6,
        borderRadius: 6,
        backgroundColor: dragging ? colors.surface2 : selected ? tint(colors.foreground, SELECTED_ALPHA, colors.surface2) : row.hovered ? tint(colors.foreground, HOVER_ALPHA, colors.surface2) : undefined,
        zIndex: dragging ? 60 : row.tip ? 30 : 0,
        ...(dragging ? { transform: [{ translateY: dragging.dy }], opacity: 0.95, borderWidth: 1, borderColor: colors.border } : {}),
      }}
      {...row.hover}
    >
      {liveRef ? <LiveDot agentRef={liveRef} colors={colors} /> : <Dot kind={dotKind(session.status)} colors={colors} />}
      <View style={{ marginRight: 6 }}>
        <ProviderIcon provider={session.provider} size={12} color={selected ? colors.foreground : muted} />
      </View>
      {compact ? (
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0 }}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={{
                flexShrink: 1,
                color: selected ? colors.foreground : style.color,
                fontSize: style.size,
                lineHeight: lineHeightFor(style.size),
                fontWeight: selected ? "600" : "400",
              }}
            >
              {title}
            </Text>
            {pendingPill}
          </View>
          <Text numberOfLines={1} ellipsizeMode="tail" style={{ color: muted, fontSize: 11 }}>
            {[formatTime(session.lastActivityAt, now), showGroupTag ? displayGroup(session.group, t) : ""].filter(Boolean).join(" · ")}
          </Text>
        </View>
      ) : (
        <>
          <MarqueeText
            text={title}
            hovered={row.hovered}
            style={{
              color: selected ? colors.foreground : style.color,
              fontSize: style.size,
              lineHeight: lineHeightFor(style.size),
              fontWeight: selected ? "600" : "400",
            }}
          />
          {pendingPill}
        </>
      )}
      {showGroupTag && !compact ? (
        <Text numberOfLines={1} style={{ color: muted, fontSize: 11, marginLeft: 6, maxWidth: 72 }}>
          {displayGroup(session.group, t)}
        </Text>
      ) : null}
      {showTools ? (
        <View style={{ flexDirection: "row", alignItems: "center", marginLeft: compact ? 0 : 4 }}>
          {manual && !compact ? <Grip color={muted} size={TOOL_HEIGHT} handlers={reorder.handlers(session.id, ids)} /> : null}
          {manual && compact ? (
            <Arrows color={muted} onUp={() => onMove(session.id, -1)} onDown={() => onMove(session.id, 1)} onTip={row.setTip} />
          ) : null}
          {mode === "hidden" ? (
            canUnhide ? <Tool icon="Undo2" label={t("sidebar.unhideSession")} color={muted} onPress={() => onHide(session.id)} onTip={row.setTip} /> : null
          ) : (
            <>
              <Tool
                icon="Pin"
                solid={mode === "pinned"}
                label={mode === "pinned" ? t("sidebar.unpinSession") : t("sidebar.pinSession")}
                color={mode === "pinned" ? colors.foreground : muted}
                onPress={() => onPin(session.id)}
                onTip={row.setTip}
              />
              <Tool icon="EyeOff" label={t("sidebar.hideSession")} color={muted} onPress={() => onHide(session.id)} onTip={row.setTip} />
            </>
          )}
          <Tool icon="MoreHorizontal" label={t("common.more")} color={muted} onPress={() => onMenu(session.id)} onTip={row.setTip} />
        </View>
      ) : compact ? null : (
        <Text style={{ color: muted, fontSize: 11, marginLeft: 8 }}>{formatTime(session.lastActivityAt, now)}</Text>
      )}
      {row.tip ? <TipBubble text={row.tip} colors={colors} /> : null}
    </Pressable>
  );
}, (prev, next) =>
  prev.session === next.session &&
  prev.displayTitle === next.displayTitle &&
  pendingReviewEqual(prev.pendingReview, next.pendingReview) &&
  prev.mode === next.mode &&
  prev.projectHidden === next.projectHidden &&
  prev.now === next.now &&
  prev.compact === next.compact &&
  prev.busy === next.busy &&
  prev.selected === next.selected &&
  prev.liveRef === next.liveRef &&
  prev.manual === next.manual &&
  prev.style === next.style &&
  prev.view.theme === next.view.theme &&
  prev.reorder.drag === next.reorder.drag,
);
