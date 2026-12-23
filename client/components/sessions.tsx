import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  getPaseoClient,
  useAgents,
  useWorkspaces,
  useHosts,
  useSettings,
  type AgentRef,
  type PluginClientContext,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { preferences, type SidebarSettings } from "../../shared/preferences.ts";
import { organizationSettings, type OrganizationSettings } from "../../shared/organization.ts";
import { planMigration } from "../model/organization.ts";
import { bindSessionContextMenu, scrollToSessionRow } from "./web.ts";
import { sessionCacheSettings } from "../../shared/session-cache.ts";
import {
  EMPTY_RULES,
  addAlias,
  addRoot,
  aliasError,
  aliasesOf,
  clearMove,
  isNotProject,
  moveSession,
  removeAlias,
  removeRoot,
  rootError,
  rootsOf,
  setNotProject,
  pruneMoves,
  renameInList,
  restoreName,
  ruleCount,
  type Rules,
} from "../model/rules.ts";
import { planMerge, planRename } from "../model/actions.ts";
import { DEFAULT_KEY, findNewSessionTabId, isMarkedDefault, pickDefaultWorkspace, primaryRoot, type WorkspaceLite } from "../model/default-workspace.ts";
import { ProjectMenu, RulesMenu, SessionMenu } from "./menus.tsx";
import { CleanupMenu } from "./cleanup-menu.tsx";
import { ImportMenu } from "./import-menu.tsx";
import { SearchMenu, type SearchScope } from "./search-menu.tsx";
import { revealPlan } from "../model/reveal.ts";
import { codexImport, codexLog, codexRepair, codexRepairs, codexThreads, codexUndo } from "../../shared/codex-import.ts";
import { reservoirColdArchive, reservoirSearch, reservoirSettings, reservoirStatus, type ColdSessionSummary, type ReservoirMode } from "../../shared/reservoir.ts";
import { pruneRemovedIds } from "../model/cold-archive.ts";
import { agentRename, titleError } from "../../shared/agent-rename.ts";
import { verifyPendingReviews } from "../../shared/review-verify.ts";
import { scratchEnsure } from "../../shared/scratch.ts";
import { registrySettings } from "../../shared/registry.ts";
import {
  NO_PROJECT,
  OTHER,
  PENDING_REVIEW_GROUP,
  makeCompare,
  buildLayout,
  hideProject,
  hideSession,
  moveInOrder,
  pinProject,
  pinSession,
  sortSessions,
  summaryKind,
  toSession,
  toggled,
  type Group,
  type ProjectSort,
  type Session,
  type SessionSort,
  type ZoneSorts,
} from "../model/model.ts";
import { buildFocusLayout, inFocusLayout, isBucketCollapsed, parseFocusBuckets, type SidebarViewMode } from "../model/focus.ts";
import { restoreAgent } from "../model/restore.ts";
import { DropLine, useReorder } from "./drag.tsx";
import { placeInOrder } from "../model/order.ts";
import { HoverContext, HoverStore } from "./hover.ts";
import { DEFAULT_APPEARANCE, resolveStyles } from "../model/appearance.ts";
import { useSessions } from "../hooks/use-sessions.ts";
import { PAD, Problem, RowRefs, ScrollTopButton, TipBubble, Tool, TouchContext } from "./session-controls.tsx";
import { GroupView, Zone } from "./session-rows.tsx";
import { useT } from "../i18n.ts";

const collatorFor = makeCompare();

const PAGE = 100;

export function CodexSessions({ client, view }: { client: PluginClientContext; view: PluginSidebarViewProps }) {
  const { t } = useT();
  const projectSorts = useMemo<{ value: ProjectSort; label: string }[]>(
    () => [
      { value: "manual", label: t("sidebar.sortManual") },
      { value: "name", label: t("sidebar.sortName") },
      { value: "recent", label: t("sidebar.sortRecent") },
    ],
    [t],
  );
  const sessionSorts = useMemo<{ value: SessionSort; label: string }[]>(
    () => [
      { value: "manual", label: t("sidebar.sortManual") },
      { value: "name", label: t("sidebar.sortName") },
      { value: "activity", label: t("sidebar.sortActivity") },
    ],
    [t],
  );
  const { theme, navigation, active } = view;
  const hosts = useHosts();
  const hostId = hosts.find((h) => h.status === "online")?.serverId ?? null;
  const settings = useSettings(preferences);
  const orgSettings = useSettings(organizationSettings);
  const reservoirState = useSettings(reservoirSettings);
  const registryState = useSettings(registrySettings);
  const rules = useMemo<Rules>(() => (registryState.status === "ready" ? registryState.values : EMPTY_RULES), [registryState]);
  const cacheState = useSettings(sessionCacheSettings);
  const cacheRef = useRef(cacheState);
  cacheRef.current = cacheState;
  const cache = useMemo(
    () => ({
      text: cacheState.status === "ready" ? cacheState.values.json : null,
      save: (text: string) => {
        const c = cacheRef.current;
        if (c.status === "ready") void c.save({ json: text }, c.revision);
      },
    }),
    [cacheState.status === "ready" ? cacheState.values.json : null],
  );
  const { sessions, data, error, refresh, complete, timings } = useSessions(client, hostId, rules, cache);
  const live = useAgents({ where: (a) => !a.background });
  const liveById = useMemo(() => new Map<string, AgentRef>(live.map((ref) => [ref.id, ref])), [live]);

  const [opening, setOpening] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [topTip, setTopTip] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const showScrollTopRef = useRef(false);
  const hoverStore = useMemo(() => new HoverStore(), []);

  const latest = useRef(settings);
  latest.current = settings;
  const latestOrg = useRef(orgSettings);
  latestOrg.current = orgSettings;
  /** Per-device preferences: folding. */
  const saveDevice = useCallback((change: (v: SidebarSettings) => Partial<SidebarSettings>) => {
    const st = latest.current;
    if (st.status !== "ready") return;
    void st.save({ ...st.values, ...change(st.values) }, st.revision);
  }, []);
  /** How the list is organized: shared by every client of this host. */
  const saveOrg = useCallback((change: (v: OrganizationSettings) => Partial<OrganizationSettings>) => {
    const st = latestOrg.current;
    if (st.status !== "ready") return;
    void st.save({ ...st.values, ...change(st.values) }, st.revision);
  }, []);

  const projectsReorder = useReorder((id, to, ids) =>
    saveOrg((v) => ({ projectOrder: placeInOrder(v.projectOrder, ids, id, to) })),
  );
  const hiddenReorder = useReorder((id, to, ids) =>
    saveOrg((v) => ({ hiddenProjectOrder: placeInOrder(v.hiddenProjectOrder, ids, id, to) })),
  );

  const values = orgSettings.status === "ready" ? orgSettings.values : null;

  const migrating = useRef(false);
  useEffect(() => {
    if (migrating.current || settings.status !== "ready" || orgSettings.status !== "ready") return;
    const plan = planMigration(settings.values, orgSettings.values);
    if (plan.action === "none") return;
    migrating.current = true;
    const copied = plan.action === "copy" ? (plan.values as unknown as Partial<OrganizationSettings>) : {};
    void orgSettings.save({ ...orgSettings.values, ...copied, migrated: true }, orgSettings.revision);
  }, [settings, orgSettings]);

  const activeId = active.agent?.id ?? null;
  const liveSignature = useMemo(() => live.map((r) => r.id).sort().join(","), [live]);
  useEffect(() => {
    const timer = setTimeout(refresh, 400);
    return () => clearTimeout(timer);
  }, [liveSignature, activeId, refresh]);

  useEffect(() => {
    if (!opening) return;
    const ref = liveById.get(opening);
    if (!ref) return;
    setOpening(null);
    navigation.openAgent(ref);
  }, [opening, liveById, navigation]);

  const sorts: ZoneSorts = useMemo(
    () => ({
      pinned: {
        projectSort: "recent",
        projectOrder: [],
        sessionSort: values?.pinnedSessionSort ?? "activity",
        sessionOrder: values?.pinnedOrder ?? [],
      },
      projects: {
        projectSort: values?.projectSort ?? "recent",
        projectOrder: values?.projectOrder ?? [],
        sessionSort: values?.projectSessionSort ?? "activity",
        sessionOrder: values?.projectSessionOrder ?? [],
      },
      hidden: {
        projectSort: values?.hiddenProjectSort ?? "recent",
        projectOrder: values?.hiddenProjectOrder ?? [],
        sessionSort: values?.hiddenSessionSort ?? "activity",
        sessionOrder: values?.hiddenSessionOrder ?? [],
      },
    }),
    [values],
  );
  const layoutState = useMemo(
    () => ({
      archived: values?.archived ?? [],
      pinnedSessions: values?.pinnedSessions ?? [],
      pinnedProjects: values?.pinnedProjects ?? [],
      hiddenProjects: values?.hiddenProjects ?? [],
    }),
    [values],
  );
  const layout = useMemo(() => buildLayout(sessions ?? [], layoutState, sorts), [sessions, layoutState, sorts]);

  const [clearedReviewIds, setClearedReviewIds] = useState<ReadonlySet<string>>(() => new Set());
  const pendingReviewCandidates = useMemo(
    () => (sessions ?? []).filter((s) => s.pendingReview && s.pendingReview.files.length > 0),
    [sessions],
  );
  const pendingReviewCandidatesRef = useRef(pendingReviewCandidates);
  pendingReviewCandidatesRef.current = pendingReviewCandidates;
  const pendingReviewSig = useMemo(
    () => pendingReviewCandidates.map((s) => `${s.id}:${s.pendingReview!.files.join(",")}`).sort().join("|"),
    [pendingReviewCandidates],
  );
  useEffect(() => {
    if (!pendingReviewSig) {
      setClearedReviewIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    let cancelled = false;
    const runVerify = async () => {
      const items = pendingReviewCandidatesRef.current.map((s) => ({
        agentId: s.id,
        files: s.pendingReview!.files,
      }));
      if (items.length === 0) return;
      try {
        const res = await client.rpc(verifyPendingReviews, { items, clearCleanLabels: true });
        if (cancelled) return;
        const nextClean = new Set<string>();
        let anyLabelsCleared = false;
        for (const r of res.results) {
          if (r.allClean) nextClean.add(r.agentId);
          if (r.labelsCleared) anyLabelsCleared = true;
        }
        setClearedReviewIds((prev) => {
          if (prev.size === nextClean.size && [...prev].every((id) => nextClean.has(id))) return prev;
          return nextClean;
        });
        if (anyLabelsCleared) refresh();
      } catch {
        // Best-effort self-healing: keep label-based pending badges if git verification is unavailable.
      }
    };
    void runVerify();
    const timer = setInterval(() => void runVerify(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [client, pendingReviewSig, refresh]);

  const pendingReviewGroup = useMemo<Group | null>(() => {
    const items = sortSessions(
      (sessions ?? []).filter((s) => s.pendingReview && !clearedReviewIds.has(s.id)),
      "activity",
    );
    if (items.length === 0) return null;
    return {
      key: PENDING_REVIEW_GROUP,
      title: t("sidebar.pendingReview"),
      items,
      latest: items.reduce((m, s) => Math.max(m, s.lastActivityAt), 0),
      added: 0,
      pinned: false,
    };
  }, [sessions, clearedReviewIds, t]);

  const workspaceRefs = useWorkspaces();
  const workspaceRefById = useMemo(() => new Map(workspaceRefs.map((r) => [r.id, r])), [workspaceRefs]);
  const [openingWorkspace, setOpeningWorkspace] = useState<string | null>(null);
  useEffect(() => {
    if (!openingWorkspace) return;
    const ref = workspaceRefById.get(openingWorkspace);
    if (ref) {
      setOpeningWorkspace(null);
      navigation.openWorkspace(ref);
      try {
        const wsLayout = client.workspaceLayout?.(ref.id);
        const tabId = wsLayout ? findNewSessionTabId(wsLayout.get().tabs) : null;
        if (tabId) wsLayout?.focus(tabId);
      } catch {
        // Older hosts or an unavailable workspace layout simply keep the active tab.
      }
      return;
    }
    const timer = setTimeout(() => {
      setOpeningWorkspace(null);
      setMessage("workspace 已准备好，但没能在侧边栏里找到它，请刷新后再试");
    }, 6000);
    return () => clearTimeout(timer);
  }, [openingWorkspace, workspaceRefById, navigation, client]);

  const unbindContext = useRef<(() => void) | undefined>(undefined);
  const rowRefs = useRef(new Map<string, unknown>());
  const contentRef = useRef<unknown>(null);
  const scrollRef = useRef<ScrollView>(null);
  const focusScrollRef = useRef<ScrollView>(null);
  const bindContext = useCallback((node: unknown) => {
    contentRef.current = node;
    unbindContext.current?.();
    unbindContext.current = node ? bindSessionContextMenu(node, (id) => setMenu({ kind: "session", id })) : undefined;
  }, []);

  type Menu = { kind: "project"; name: string } | { kind: "session"; id: string } | { kind: "rules" } | { kind: "import" } | { kind: "cleanup" } | { kind: "search"; scope?: SearchScope };
  const [menu, setMenu] = useState<Menu | null>(null);
  const [reservoirInfo, setReservoirInfo] = useState<{ mode: ReservoirMode; available: boolean; totalSessions?: number }>({ mode: "off", available: false });
  const reservoirMode = reservoirState.status === "ready" ? reservoirState.values.mode : "off";
  const reservoirUrl = reservoirState.status === "ready" ? reservoirState.values.agentsviewUrl : "";
  useEffect(() => {
    if (reservoirMode === "off") {
      setReservoirInfo({ mode: "off", available: false });
      return;
    }
    let cancelled = false;
    void client
      .rpc(reservoirStatus, {})
      .then((res) => {
        if (!cancelled) setReservoirInfo({ mode: res.mode, available: res.available, totalSessions: res.totalSessions });
      })
      .catch(() => {
        if (!cancelled) setReservoirInfo({ mode: reservoirMode, available: false });
      });
    return () => {
      cancelled = true;
    };
  }, [client, reservoirMode, reservoirUrl]);
  const searchCold = useCallback(
    async (query: string): Promise<ColdSessionSummary[]> => {
      const res = await client.rpc(reservoirSearch, { query, limit: 20 });
      return res.items;
    },
    [client],
  );
  const openColdSession = useCallback(
    (item: ColdSessionSummary) => {
      setMenu(null);
      client.openScreen({ screenId: "cold-viewer", params: { sessionId: item.id } });
    },
    [client],
  );
  const coldArchiveMany = useCallback(
    async (items: { agentId: string; status?: string }[]): Promise<{ done: number; failed: number; error?: string }> => {
      try {
        const res = await client.rpc(reservoirColdArchive, { items });
        if (res.error) return { done: 0, failed: items.length, error: res.error };
        const okIds = res.results.filter((r) => r.ok).map((r) => r.agentId);
        const failed = res.results.length - okIds.length;
        if (okIds.length) {
          saveOrg((v) => pruneRemovedIds(v, okIds));
          refresh();
        }
        const firstErr = res.results.find((r) => !r.ok)?.error;
        return { done: okIds.length, failed, ...(firstErr && !okIds.length ? { error: firstErr } : {}) };
      } catch (e) {
        return { done: 0, failed: items.length, error: e instanceof Error ? e.message : String(e) };
      }
    },
    [client, saveOrg, refresh],
  );
  const [reveal, setReveal] = useState<string | null>(null);
  /** Scrolls to a session once its row is drawn: a folded zone or project draws nothing until it opens, so this keeps trying for a moment. */
  useEffect(() => {
    if (!reveal) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => scrollToSessionRow(rowRefs.current.get(reveal), contentRef.current, (y) => scrollRef.current?.scrollTo({ y, animated: true }));
    const attempt = () => {
      if (go()) {
        timer = setTimeout(() => {
          go();
          setReveal(null);
        }, 300);
        return;
      }
      if (++tries >= 25) {
        setReveal(null);
        return;
      }
      timer = setTimeout(attempt, 80);
    };
    timer = setTimeout(attempt, 50);
    return () => clearTimeout(timer);
  }, [reveal]);
  const latestRegistry = useRef(registryState);
  latestRegistry.current = registryState;
  const projectNames = useMemo(() => {
    const names = [...new Set((sessions ?? []).map((s) => s.group))].filter((g) => g !== OTHER && g !== NO_PROJECT);
    names.sort((a, b) => collatorFor(a, b));
    return (sessions ?? []).some((s) => s.group === NO_PROJECT) ? [...names, NO_PROJECT] : names;
  }, [sessions]);
  const commitRules = useCallback(
    async (change: (r: Rules) => Rules, orgChange?: Partial<OrganizationSettings>) => {
      const r = latestRegistry.current;
      if (r.status !== "ready") {
        setMessage("项目规则还没有加载好，请稍后再试");
        return false;
      }
      if (!(await r.save(change(r.values), r.revision))) {
        setMessage("保存冲突：别处刚改过，请再试一次");
        return false;
      }
      if (orgChange) saveOrg(() => orgChange);
      return true;
    },
    [saveOrg],
  );
  const stripProject = (name: string): Partial<OrganizationSettings> => ({
    pinnedProjects: (values?.pinnedProjects ?? []).filter((x) => x !== name),
    hiddenProjects: (values?.hiddenProjects ?? []).filter((x) => x !== name),
  });
  /** Returns the reason it failed, or null when the new title is in place. */
  const renameSession = async (id: string, typed: string): Promise<string | null> => {
    const target = (sessions ?? []).find((x) => x.id === id);
    if (!target) return "找不到这个会话";
    const name = typed.trim();
    if (name === target.title) return null;
    const invalid = titleError(name);
    if (invalid) return invalid;
    try {
      const result = await client.rpc(agentRename, { id, name, provider: target.provider, sessionId: target.sessionId });
      if (!result.ok) return result.error ?? "未知原因";
      refresh();
      setMessage(
        result.sync === "failed"
          ? `Paseo 里的标题已改，但同步到 ${target.provider} 失败：${result.syncNote ?? "未知原因"}`
          : result.sync === "skipped"
            ? `Paseo 里的标题已改。${result.syncNote ?? ""}`
            : null,
      );
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  /** The project's default workspace, created first only when its directory has none. */
  const ensureDefaultWorkspace = async (project: string): Promise<{ id: string } | { error: string }> => {
    if (!data || !hostId) return { error: "还没有读取到会话数据，请稍后再试" };
    let root: string | null;
    let title = project;
    if (project === NO_PROJECT) {
      const scratch = await client.rpc(scratchEnsure, {});
      if (scratch.error) return { error: `无法创建暂存目录 ${scratch.path}：${scratch.error}` };
      root = scratch.path;
      title = "暂存";
    } else {
      const groupById = new Map((sessions ?? []).map((x) => [x.id, x.group]));
      const cwds = data.agents.filter((a) => groupById.get(a.id) === project).map((a) => a.cwd ?? "");
      root = primaryRoot({ project, rules, known: data.known, cwds });
    }
    if (!root) return { error: "还没有确定这个项目的目录，请先在 ⋯ → 目录 里添加一个" };
    const perWorkspace = new Map<string, number>();
    for (const a of data.agents) if (a.workspaceId) perWorkspace.set(a.workspaceId, (perWorkspace.get(a.workspaceId) ?? 0) + 1);
    const lites: WorkspaceLite[] = data.workspaces.map(([id, w]) => ({
      id,
      name: w.name ?? "",
      directory: w.directory ?? w.projectRoot,
      kind: w.kind ?? "directory",
      metadata: w.metadata ?? null,
      agents: perWorkspace.get(id) ?? 0,
    }));
    const found = pickDefaultWorkspace(root, title, lites);
    const mark = { [DEFAULT_KEY]: { default: true, project } };
    try {
      const workspaces = getPaseoClient(hostId).workspaces;
      if (found) {
        if (!isMarkedDefault(found)) void workspaces.ref(found.id).setMetadata(mark).catch(() => undefined);
        return { id: found.id };
      }
      const created = await workspaces.open(root);
      await created.setTitle(title).catch(() => undefined);
      await created.setMetadata(mark).catch(() => undefined);
      refresh();
      return { id: created.id };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  };

  const openDefaultWorkspace = async (project: string) => {
    setMessage(null);
    const result = await ensureDefaultWorkspace(project);
    if ("error" in result) setMessage(`打开 workspace 失败：${result.error}`);
    else setOpeningWorkspace(result.id);
  };

  /** Returns the reason it failed, or null once the new name is in place. */
  const renameProjectTo = async (current: string, typed: string): Promise<string | null> => {
    if (!values) return "设置还没有加载好";
    if (typed.trim() === current) return null;
    const plan = planRename(rules, values, current, typed, projectNames);
    if ("error" in plan) return plan.error;
    setMessage(null);
    return (await commitRules(() => plan.rules, plan.org)) ? null : "保存失败，请再试一次";
  };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const persistedMode: SidebarViewMode = settings.status === "ready" ? (settings.values.viewMode ?? "all") : "all";
  const [optimisticMode, setOptimisticMode] = useState<SidebarViewMode | null>(null);
  const [mountedFocus, setMountedFocus] = useState(false);
  const [mountedAll, setMountedAll] = useState(false);
  const modeSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (modeSaveTimer.current) clearTimeout(modeSaveTimer.current);
    };
  }, []);
  useEffect(() => {
    if (optimisticMode && persistedMode === optimisticMode) setOptimisticMode(null);
  }, [persistedMode, optimisticMode]);
  const viewMode: SidebarViewMode = optimisticMode ?? persistedMode;
  const tabMode = viewMode;
  const showFocusMounted = mountedFocus || viewMode === "focus";
  const showAllMounted = mountedAll || viewMode === "all";
  const switchViewMode = useCallback(
    (next: SidebarViewMode) => {
      if (next === viewMode) return;
      if (next === "focus") setMountedFocus(true);
      else setMountedAll(true);
      setOptimisticMode(next);
      if (modeSaveTimer.current) clearTimeout(modeSaveTimer.current);
      modeSaveTimer.current = setTimeout(() => {
        modeSaveTimer.current = null;
        saveDevice(() => ({ viewMode: next }));
      }, 400);
    },
    [viewMode, saveDevice],
  );
  const focusIncludePinned = settings.status === "ready" ? (settings.values.focusIncludePinned ?? false) : false;
  const focusBucketsRaw = settings.status === "ready" ? settings.values.focusBuckets : undefined;
  const focusBucketDays = useMemo(() => parseFocusBuckets(focusBucketsRaw), [focusBucketsRaw]);
  const focusLayout = useMemo(
    () => buildFocusLayout(layout, { now, includePinned: focusIncludePinned, bucketDays: focusBucketDays }),
    [layout, now, focusIncludePinned, focusBucketDays],
  );
  const styles = useMemo(
    () => resolveStyles(settings.status === "ready" ? settings.values : DEFAULT_APPEARANCE, theme.colors),
    [settings, theme.colors],
  );

  const open = useCallback(
    async (session: Session) => {
      setMessage(null);
      const ref = liveById.get(session.id);
      if (ref) {
        navigation.openAgent(ref);
        return;
      }
      if (!hostId) return;
      setBusy(session.id);
      try {
        await restoreAgent(getPaseoClient(hostId), session.id);
        setOpening(session.id);
        refresh();
      } catch (e) {
        setMessage(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [liveById, navigation, hostId, refresh],
  );

  const muted = theme.colors.foregroundMuted;
  const note = useMemo(() => ({ color: muted, fontSize: 11, paddingHorizontal: PAD, paddingVertical: 8 }), [muted]);

  if (settings.status === "loading" || orgSettings.status === "loading" || sessions === null) {
    return <Text style={note}>{error ?? t("common.loading")}</Text>;
  }
  if (settings.status !== "ready") {
    return <Problem note={note} status={settings.status} error={settings.error} reload={settings.reload} reset={settings.reset} />;
  }
  if (orgSettings.status !== "ready") {
    return <Problem note={note} status={orgSettings.status} error={orgSettings.error} reload={orgSettings.reload} reset={orgSettings.reset} />;
  }

  const current = settings.values;
  const org = orgSettings.values;
  const focusBucketsToggled = current.focusBucketsToggled ?? [];
  const visibleGroups = layout.groups;
  const shownBuckets = focusLayout.buckets.filter((b) => b.group.items.length > 0);
  const focusBucketsToRender = shownBuckets.length > 0 ? shownBuckets : focusLayout.buckets.slice(0, 1);
  // True on phones, narrow windows and touch tablets: no hover, no dragging, finger-sized controls.
  const compact = view.layout.compact || view.layout.platform !== "web";
  const zoneClosed = (key: string) => current.zonesCollapsed.includes(key);
  const toggleZone = (key: string) => saveDevice((v) => ({ zonesCollapsed: toggled(v.zonesCollapsed, key) }));
  const common = {
    view,
    styles,
    now,
    compact,
    busyId: busy,
    activeId,
    liveById,
    clearedReviewIds,
    byWorkspace: settings.status === "ready" && settings.values.showWorkspaces,
    showCount: complete,
    onNewInProject: (name: string) => void openDefaultWorkspace(name),
    onOpenWorkspace: (workspaceId: string) => setOpeningWorkspace(workspaceId),
    onMenuProject: (name: string) => setMenu({ kind: "project", name }),
    onMenuSession: (id: string) => setMenu({ kind: "session", id }),
    onOpen: open,
    onPinSession: (id: string) => saveOrg((v) => pinSession(v, id)),
    onHideSession: (id: string) => saveOrg((v) => hideSession(v, id)),
  };
  const countOf = (groups: Group[]) => groups.reduce((n, g) => n + g.items.length, 0);
  /** Opens a session found by search, and opens whatever hides its row in the list before scrolling to it. */
  const pickResult = (session: Session) => {
    setMenu(null);
    const needAll = viewMode === "focus" && !inFocusLayout(focusLayout, session.id) && !layout.hidden.some((g) => g.items.some((s) => s.id === session.id));
    const plan = revealPlan(session.id, layout, { zonesCollapsed: current.zonesCollapsed, collapsed: current.collapsed, expanded: current.expanded });
    if (plan.changed || needAll) {
      saveDevice(() => ({
        ...(needAll ? { viewMode: "all" as const } : {}),
        ...(plan.changed ? { zonesCollapsed: [...plan.next.zonesCollapsed], collapsed: [...plan.next.collapsed], expanded: [...plan.next.expanded] } : {}),
      }));
    }
    void open(session);
    if (plan.found) setReveal(session.id);
  };

  const projectTitles = (pinned: boolean) => visibleGroups.filter((g) => g.pinned === pinned).map((g) => g.title);

  const onScrollActive = (e: { nativeEvent?: { contentOffset?: { y?: number } } }) => {
    hoverStore.clear();
    const shouldShow = (e.nativeEvent?.contentOffset?.y ?? 0) > 240;
    if (shouldShow !== showScrollTopRef.current) {
      showScrollTopRef.current = shouldShow;
      setShowScrollTop(shouldShow);
    }
  };

  const statusBanners = (
    <>
      {complete ? null : <Text style={note}>{t("sidebar.loadingMore")}</Text>}
      {settings.status === "ready" && settings.values.showTimings && timings ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, paddingHorizontal: 12 }}>{timings}</Text>
      ) : null}
      {error ? <Text style={note}>{error}</Text> : null}
      {message ? <Text style={note}>{message}</Text> : null}
    </>
  );

  const pendingReviewSection = pendingReviewGroup ? (
    <Zone
      view={view}
      styles={styles}
      compact={compact}
      first
      title={t("sidebar.pendingReview")}
      count={pendingReviewGroup.items.length}
      showCount={complete}
      summary={summaryKind(pendingReviewGroup.items.map((x) => x.status))}
      collapsed={zoneClosed("pendingReview")}
      onToggle={() => toggleZone("pendingReview")}
      sorts={[]}
      empty=""
      isEmpty={false}
    >
      <GroupView
        {...common}
        group={pendingReviewGroup}
        mode="review"
        collapsed={false}
        expanded
        manualProjects={false}
        manualSessions={false}
        onToggle={() => undefined}
        onMore={() => undefined}
        onPinProject={() => undefined}
        onHideProject={() => undefined}
        onMoveProject={() => undefined}
        onMoveSession={() => undefined}
        onReorderSession={() => undefined}
      />
    </Zone>
  ) : null;

  const pinnedSection = (
    <Zone
      view={view}
      styles={styles}
      compact={compact}
      first={!pendingReviewGroup}
      title={t("sidebar.pinned")}
      count={layout.pinned?.items.length ?? 0}
      showCount={complete}
      summary={summaryKind((layout.pinned?.items ?? []).map((x) => x.status))}
      collapsed={zoneClosed("pinned")}
      onToggle={() => toggleZone("pinned")}
      sorts={[
        { label: t("sidebar.sortSession"), options: sessionSorts, value: org.pinnedSessionSort, onChange: (pinnedSessionSort) => saveOrg(() => ({ pinnedSessionSort })) },
      ]}
      empty={t("sidebar.pinnedEmpty")}
      isEmpty={!layout.pinned}
    >
      {layout.pinned ? (
        <GroupView
          {...common}
          group={layout.pinned}
          mode="pinned"
          collapsed={false}
          expanded
          manualProjects={false}
          manualSessions={org.pinnedSessionSort === "manual"}
          onToggle={() => undefined}
          onMore={() => undefined}
          onPinProject={() => undefined}
          onHideProject={() => undefined}
          onMoveProject={() => undefined}
          onMoveSession={(id, dir) =>
            saveOrg((v) => ({ pinnedOrder: moveInOrder(v.pinnedOrder, layout.pinned!.items.map((x) => x.id), id, dir) }))
          }
          onReorderSession={(id, to) =>
            saveOrg((v) => ({ pinnedOrder: placeInOrder(v.pinnedOrder, layout.pinned!.items.map((x) => x.id), id, to) }))
          }
        />
      ) : null}
    </Zone>
  );

  const bottomSection = (
    <>
      <Zone
        view={view}
        styles={styles}
        compact={compact}
        title={t("sidebar.hidden")}
        count={layout.hiddenSessions}
        showCount={complete}
        summary={summaryKind(layout.hidden.flatMap((g) => g.items.map((x) => x.status)))}
        collapsed={zoneClosed("hidden")}
        onToggle={() => toggleZone("hidden")}
        sorts={[
          { label: t("sidebar.sortProject"), options: projectSorts, value: org.hiddenProjectSort, onChange: (hiddenProjectSort) => saveOrg(() => ({ hiddenProjectSort })) },
          { label: t("sidebar.sortSession"), options: sessionSorts, value: org.hiddenSessionSort, onChange: (hiddenSessionSort) => saveOrg(() => ({ hiddenSessionSort })) },
        ]}
        empty={t("sidebar.hiddenEmpty")}
        isEmpty={layout.hidden.length === 0}
      >
        <View>
        {layout.hidden.map((group) => {
          const key = `hidden:${group.key}`;
          return (
            <GroupView
              {...common}
              key={key}
              group={group}
              mode="hidden"
              projectDrag={{ reorder: hiddenReorder, ids: layout.hidden.map((g) => g.title) }}
              collapsed={current.collapsed.includes(key)}
              expanded={current.expanded.includes(key)}
              manualProjects={org.hiddenProjectSort === "manual"}
              manualSessions={org.hiddenSessionSort === "manual"}
              onToggle={() => saveDevice((v) => ({ collapsed: toggled(v.collapsed, key) }))}
              onMore={() => saveDevice((v) => ({ expanded: toggled(v.expanded, key) }))}
              onPinProject={() => undefined}
              onHideProject={() => saveOrg((v) => hideProject(v, group.title))}
              onMoveProject={(dir) =>
                saveOrg((v) => ({
                  hiddenProjectOrder: moveInOrder(v.hiddenProjectOrder, layout.hidden.map((g) => g.title), group.title, dir),
                }))
              }
              onMoveSession={(id, dir) =>
                saveOrg((v) => ({ hiddenSessionOrder: moveInOrder(v.hiddenSessionOrder, group.items.map((x) => x.id), id, dir) }))
              }
              onReorderSession={(id, to) =>
                saveOrg((v) => ({ hiddenSessionOrder: placeInOrder(v.hiddenSessionOrder, group.items.map((x) => x.id), id, to) }))
              }
            />
          );
        })}
        {hiddenReorder.drag?.line != null ? (
          <DropLine y={hiddenReorder.drag.line} left={PAD} color={theme.colors.accent} />
        ) : null}
        </View>
      </Zone>
      {reservoirMode !== "off" ? (
        <View style={{ marginTop: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingHorizontal: 8, paddingBottom: 8 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => (reservoirInfo.available ? setMenu({ kind: "search", scope: "cold" }) : client.openSettings("reservoir"))}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              paddingVertical: compact ? 9 : 7,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: reservoirInfo.available ? theme.colors.accent : theme.colors.border,
              backgroundColor: theme.colors.surface2,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <Icon name="Database" size={14} color={reservoirInfo.available ? theme.colors.accent : theme.colors.foregroundMuted} />
              <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: "500", color: reservoirInfo.available ? theme.colors.foreground : theme.colors.foregroundMuted }}>
                {!reservoirInfo.available
                  ? t("sidebar.reservoirFooterOffline")
                  : reservoirInfo.mode === "agentsview"
                    ? t("sidebar.reservoirFooterAgentsView", { count: reservoirInfo.totalSessions ?? 0 })
                    : t("sidebar.reservoirFooterNative", { count: reservoirInfo.totalSessions ?? 0 })}
              </Text>
            </View>
            <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      ) : null}
      {settings.saveError ? <Text style={note}>{settings.saveError}</Text> : null}
    </>
  );

  return (
    <HoverContext.Provider value={hoverStore}>
    <TouchContext.Provider value={compact}>
    <RowRefs.Provider value={rowRefs.current}>
    <View style={{ flex: 1 }}>
      <View
        style={{
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          paddingBottom: 6,
          zIndex: topTip ? 30 : 2,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 2,
            paddingHorizontal: 8,
            paddingTop: 4,
            paddingBottom: 4,
          }}
        >
          <Tool icon="Search" label={t("sidebar.search")} color={theme.colors.foregroundMuted} onPress={() => setMenu({ kind: "search" })} onTip={setTopTip} />
          <Tool icon="Download" label={t("sidebar.importCodex")} color={theme.colors.foregroundMuted} onPress={() => setMenu({ kind: "import" })} onTip={setTopTip} />
          {reservoirInfo.available ? (
            <Tool icon="Archive" label={t("sidebar.bulkCleanup")} color={theme.colors.foregroundMuted} onPress={() => setMenu({ kind: "cleanup" })} onTip={setTopTip} />
          ) : null}
          <Tool icon="SlidersHorizontal" label={t("sidebar.rulesOverview")} color={theme.colors.foregroundMuted} onPress={() => setMenu({ kind: "rules" })} onTip={setTopTip} />
          {ruleCount(rules) ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, alignSelf: "center", marginRight: 4 }}>{ruleCount(rules)}</Text> : null}
          <View style={{ flex: 1 }} />
          <Tool icon="Settings" label={t("sidebar.openSettings")} color={theme.colors.foregroundMuted} onPress={() => client.openSettings("appearance")} onTip={setTopTip} />
          {topTip ? <TipBubble text={topTip} colors={theme.colors} below /> : null}
        </View>
        <View
          style={{
            flexDirection: "row",
            marginHorizontal: 8,
            marginTop: 2,
            padding: 2,
            borderRadius: 7,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface2,
          }}
        >
          {(["focus", "all"] as const).map((m) => {
            const activeTab = tabMode === m;
            return (
              <Pressable
                key={m}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab }}
                onPress={() => switchViewMode(m)}
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  paddingVertical: compact ? 6 : 4,
                  borderRadius: 5,
                  backgroundColor: activeTab ? theme.colors.surface0 : undefined,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: activeTab ? "600" : "400", color: activeTab ? theme.colors.foreground : theme.colors.foregroundMuted }}>
                  {m === "focus" ? t("sidebar.modeFocus") : t("sidebar.modeAll")}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={{ flex: 1, position: "relative" }} ref={bindContext}>
        {showFocusMounted ? (
          <View
            pointerEvents={viewMode === "focus" ? "auto" : "none"}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              opacity: viewMode === "focus" ? 1 : 0,
              zIndex: viewMode === "focus" ? 2 : 1,
            }}
          >
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 56 }}
              ref={focusScrollRef}
              onScroll={onScrollActive}
              scrollEventThrottle={50}
            >
              {statusBanners}
              {pendingReviewSection}
              {pinnedSection}
              <View style={{ marginTop: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingHorizontal: PAD, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 11, fontWeight: "600", color: theme.colors.foregroundMuted }}>
                  {t("sidebar.recentActivityHeader")}
                </Text>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: focusIncludePinned }}
                  onPress={() => saveDevice((v) => ({ focusIncludePinned: !(v.focusIncludePinned ?? false) }))}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}
                >
                  <View
                    style={{
                      width: 13,
                      height: 13,
                      borderRadius: 3,
                      borderWidth: 1,
                      alignItems: "center",
                      justifyContent: "center",
                      borderColor: focusIncludePinned ? theme.colors.accent : theme.colors.border,
                      backgroundColor: focusIncludePinned ? theme.colors.accent : undefined,
                    }}
                  >
                    {focusIncludePinned ? <Icon name="Check" size={9} color={theme.colors.accentForeground} /> : null}
                  </View>
                  <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>{t("sidebar.focusIncludePinned")}</Text>
                </Pressable>
              </View>
              {focusBucketsToRender.map((bucket, idx) => (
                <Zone
                  key={bucket.key}
                  view={view}
                  styles={styles}
                  compact={compact}
                  first={idx === 0}
                  title={t("sidebar.focusBucketDays", { days: bucket.days })}
                  count={bucket.group.items.length}
                  showCount={complete}
                  summary={summaryKind(bucket.group.items.map((x) => x.status))}
                  collapsed={isBucketCollapsed(bucket, focusBucketsToggled)}
                  onToggle={() => saveDevice((v) => ({ focusBucketsToggled: toggled(v.focusBucketsToggled ?? [], bucket.key) }))}
                  sorts={[]}
                  empty={t("sidebar.focusBucketEmpty")}
                  isEmpty={bucket.group.items.length === 0}
                >
                  <GroupView
                    {...common}
                    group={bucket.group}
                    mode="recent"
                    collapsed={false}
                    expanded
                    manualProjects={false}
                    manualSessions={false}
                    onToggle={() => undefined}
                    onMore={() => undefined}
                    onPinProject={() => undefined}
                    onHideProject={() => undefined}
                    onMoveProject={() => undefined}
                    onMoveSession={() => undefined}
                    onReorderSession={() => undefined}
                  />
                </Zone>
              ))}
              {focusLayout.olderTotal > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => switchViewMode("all")}
                  style={{ paddingHorizontal: PAD, paddingVertical: 8 }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                    {t("sidebar.focusOlderSummary", { count: focusLayout.olderTotal, days: focusLayout.maxDays })}
                  </Text>
                </Pressable>
              ) : null}
              {bottomSection}
            </ScrollView>
          </View>
        ) : null}

        {showAllMounted ? (
          <View
            pointerEvents={viewMode === "all" ? "auto" : "none"}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              opacity: viewMode === "all" ? 1 : 0,
              zIndex: viewMode === "all" ? 2 : 1,
            }}
          >
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 56 }}
              ref={scrollRef}
              onScroll={onScrollActive}
              scrollEventThrottle={50}
            >
              {statusBanners}
              {pendingReviewSection}
              {pinnedSection}
              <Zone
                view={view}
                styles={styles}
                compact={compact}
                title={t("sidebar.projects")}
                count={countOf(visibleGroups)}
                showCount={complete}
                summary={summaryKind(visibleGroups.flatMap((g) => g.items.map((x) => x.status)))}
                collapsed={zoneClosed("projects")}
                onToggle={() => toggleZone("projects")}
                sorts={[
                  { label: t("sidebar.sortProject"), options: projectSorts, value: org.projectSort, onChange: (projectSort) => saveOrg(() => ({ projectSort })) },
                  { label: t("sidebar.sortSession"), options: sessionSorts, value: org.projectSessionSort, onChange: (projectSessionSort) => saveOrg(() => ({ projectSessionSort })) },
                ]}
                empty={t("sidebar.projectsEmpty")}
                isEmpty={visibleGroups.length === 0}
              >
                <View>
                {visibleGroups.map((group) => (
                  <GroupView
                    {...common}
                    key={group.key}
                    group={group}
                    mode="normal"
                    projectDrag={{
                      reorder: projectsReorder,
                      ids: projectTitles(group.pinned),
                    }}
                    collapsed={current.collapsed.includes(group.key)}
                    expanded={current.expanded.includes(group.key)}
                    manualProjects={org.projectSort === "manual"}
                    manualSessions={org.projectSessionSort === "manual"}
                    onToggle={() => saveDevice((v) => ({ collapsed: toggled(v.collapsed, group.key) }))}
                    onMore={() => saveDevice((v) => ({ expanded: toggled(v.expanded, group.key) }))}
                    onPinProject={() => saveOrg((v) => pinProject(v, group.title))}
                    onHideProject={() => saveOrg((v) => hideProject(v, group.title))}
                    onMoveProject={(dir) =>
                      saveOrg((v) => ({ projectOrder: moveInOrder(v.projectOrder, projectTitles(group.pinned), group.title, dir) }))
                    }
                    onMoveSession={(id, dir) =>
                      saveOrg((v) => ({ projectSessionOrder: moveInOrder(v.projectSessionOrder, group.items.map((x) => x.id), id, dir) }))
                    }
                    onReorderSession={(id, to) =>
                      saveOrg((v) => ({ projectSessionOrder: placeInOrder(v.projectSessionOrder, group.items.map((x) => x.id), id, to) }))
                    }
                  />
                ))}
                {projectsReorder.drag?.line != null ? (
                  <DropLine y={projectsReorder.drag.line} left={PAD} color={theme.colors.accent} />
                ) : null}
                </View>
              </Zone>
              {bottomSection}
            </ScrollView>
          </View>
        ) : null}
      </View>
      {menu?.kind === "project" && values ? (
        <ProjectMenu
          name={menu.name}
          theme={theme}
          pinned={values.pinnedProjects.includes(menu.name)}
          hidden={values.hiddenProjects.includes(menu.name)}
          notProject={isNotProject(rules, menu.name)}
          system={menu.name === NO_PROJECT || menu.name === OTHER}
          aliases={aliasesOf(rules, menu.name)}
          roots={rootsOf(rules, menu.name)}
          mergeOptions={projectNames.filter((n) => n !== menu.name && n !== NO_PROJECT)}
          onClose={() => setMenu(null)}
          onTogglePin={() => saveOrg((v) => pinProject(v, menu.name))}
          onToggleHide={() => saveOrg((v) => hideProject(v, menu.name))}
          onToggleNotProject={() => void commitRules((r) => setNotProject(r, menu.name, !isNotProject(r, menu.name)), stripProject(menu.name))}
          onRename={(typed) => renameProjectTo(menu.name, typed)}
          onAddAlias={async (text) => {
            const error = aliasError(text, menu.name, projectNames, rules);
            if (error) return error;
            return (await commitRules((r) => addAlias(r, menu.name, text.trim()))) ? null : "保存失败，请再试一次";
          }}
          onRemoveAlias={(alias) => void commitRules((r) => removeAlias(r, alias))}
          onAddRoot={async (text) => {
            const error = rootError(text, rules);
            if (error) return error;
            return (await commitRules((r) => addRoot(r, menu.name, text.trim()))) ? null : "保存失败，请再试一次";
          }}
          onRemoveRoot={(path) => void commitRules((r) => removeRoot(r, path))}
          onMerge={(into) => {
            const plan = planMerge(rules, values, menu.name, into);
            void commitRules(() => plan.rules, plan.org);
          }}
        />
      ) : null}
      {menu?.kind === "search" ? (
        <SearchMenu
          theme={theme}
          sessions={sessions ?? []}
          now={now}
          compact={compact}
          complete={complete}
          activeId={activeId}
          pinned={new Set((layout.pinned?.items ?? []).map((x) => x.id))}
          hidden={new Set(layout.hidden.flatMap((g) => g.items.map((x) => x.id)))}
          reservoirAvailable={reservoirInfo.available}
          initialScope={menu.scope}
          searchCold={searchCold}
          onPick={pickResult}
          onPickCold={openColdSession}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {menu?.kind === "import" ? (
        <ImportMenu
          theme={theme}
          compact={compact}
          load={() => client.rpc(codexThreads, {})}
          onImport={async (items) => (await client.rpc(codexImport, { items })).results}
          loadRepairs={() => client.rpc(codexRepairs, {})}
          loadLog={() => client.rpc(codexLog, {})}
          onUndo={(batchId) => client.rpc(codexUndo, { batchId })}
          onRepair={async (items) => (await client.rpc(codexRepair, { items })).results}
          onImported={refresh}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {menu?.kind === "cleanup" ? (
        <CleanupMenu
          theme={theme}
          compact={compact}
          sessions={sessions ?? []}
          pinned={new Set((layout.pinned?.items ?? []).map((x) => x.id))}
          hidden={new Set(layout.hidden.flatMap((g) => g.items.map((x) => x.id)))}
          now={now}
          onColdArchive={coldArchiveMany}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {menu?.kind === "rules" ? (
        <RulesMenu
          theme={theme}
          rules={rules}
          titles={new Map((sessions ?? []).map((x) => [x.id, x.title]))}
          onClose={() => setMenu(null)}
          onRestoreNotProject={(name) => void commitRules((r) => setNotProject(r, name, false))}
          onRestoreName={(base) => {
            const shown = rules.renames[base] ?? base;
            void commitRules(
              (r) => restoreName(r, base),
              values
                ? {
                    pinnedProjects: renameInList(values.pinnedProjects, shown, base),
                    hiddenProjects: renameInList(values.hiddenProjects, shown, base),
                    projectOrder: renameInList(values.projectOrder, shown, base),
                    hiddenProjectOrder: renameInList(values.hiddenProjectOrder, shown, base),
                  }
                : undefined,
            );
          }}
          onClearMove={(id) => void commitRules((r) => clearMove(r, id))}
          onRemoveAlias={(alias) => void commitRules((r) => removeAlias(r, alias))}
          onRemoveRoot={(path) => void commitRules((r) => removeRoot(r, path))}
          onPrune={() => void commitRules((r) => pruneMoves(r, new Set((sessions ?? []).map((x) => x.id))).rules)}
        />
      ) : null}
      {menu?.kind === "session" && values
        ? (() => {
            const target = (sessions ?? []).find((x) => x.id === menu.id);
            if (!target) return null;
            return (
              <SessionMenu
                title={target.title}
                providerSessionId={target.sessionId}
                theme={theme}
                currentProject={target.group}
                projects={projectNames}
                moved={Boolean(rules.moves[target.id])}
                pinned={values.pinnedSessions.includes(target.id)}
                hidden={values.archived.includes(target.id)}
                projectHidden={values.hiddenProjects.includes(target.group)}
                onClose={() => setMenu(null)}
                currentTitle={target.title === "(无标题)" ? "" : target.title}
                onRename={(typed) => renameSession(target.id, typed)}
                onMove={(project) => void commitRules((r) => moveSession(r, target.id, project))}
                onClearMove={() => void commitRules((r) => clearMove(r, target.id))}
                onTogglePin={() => saveOrg((v) => pinSession(v, target.id))}
                onToggleHide={() => saveOrg((v) => hideSession(v, target.id))}
                canColdArchive={reservoirInfo.available}
                running={target.status === "running"}
                onColdArchive={async () => {
                  const res = await coldArchiveMany([{ agentId: target.id, status: target.status }]);
                  return res.error ?? (res.failed ? "冷归档失败" : null);
                }}
              />
            );
          })()
        : null}
      {showScrollTop ? (
        <ScrollTopButton
          colors={theme.colors}
          compact={compact}
          label={t("sidebar.scrollToTop")}
          onPress={() => (viewMode === "focus" ? focusScrollRef : scrollRef).current?.scrollTo({ y: 0, animated: true })}
        />
      ) : null}
    </View>
    </RowRefs.Provider>
    </TouchContext.Provider>
    </HoverContext.Provider>
  );
}
