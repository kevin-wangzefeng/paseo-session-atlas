import { PENDING_REVIEW_GROUP, PINNED_GROUP } from "../../shared/constants.ts";

export { PENDING_REVIEW_GROUP, PINNED_GROUP };
export const NO_PROJECT = "(无项目)";
export const OTHER = "其他";
export const REVIEW_STATUS_LABEL = "review_status";
export const REVIEW_FILES_LABEL = "review_files";

export const GROUP_LIMIT = 5;

export interface PendingReview {
  files: string[];
}

export interface Session {
  id: string;
  title: string;
  group: string;
  lastActivityAt: number;
  paseoArchived: boolean;
  workspaceId: string | null;
  workspace: string;
  workspaceKind?: string;
  sessionId: string;
  status: string;
  managed: boolean;
  provider: string;
  added: number;
  cwd: string;
  pendingReview?: PendingReview;
}

export interface Group {
  key: string;
  title: string;
  items: Session[];
  latest: number;
  added: number;
  pinned: boolean;
}

export interface HiddenGroup extends Group {
  projectHidden: boolean;
}

/** What the user chose to pin and hide. Sessions and projects are named by agent id and project title. */
export interface LayoutState {
  archived: readonly string[];
  pinnedSessions: readonly string[];
  pinnedProjects: readonly string[];
  hiddenProjects: readonly string[];
}

export const EMPTY_STATE: LayoutState = { archived: [], pinnedSessions: [], pinnedProjects: [], hiddenProjects: [] };

export interface Layout {
  pinned: Group | null;
  groups: Group[];
  hidden: HiddenGroup[];
  hiddenSessions: number;
}

export type ProjectSort = "name" | "manual" | "recent";
export type SessionSort = "name" | "activity" | "manual";

export interface SortOptions {
  projectSort: ProjectSort;
  sessionSort: SessionSort;
  projectOrder: readonly string[];
  sessionOrder: readonly string[];
}

/** Each zone sorts on its own. */
export interface ZoneSorts {
  pinned: SortOptions;
  projects: SortOptions;
  hidden: SortOptions;
}

export const DEFAULT_SORT: SortOptions = {
  projectSort: "recent",
  sessionSort: "activity",
  projectOrder: [],
  sessionOrder: [],
};

export interface AgentLike {
  id: string;
  title?: string | null;
  labels?: Readonly<Record<string, string>> | null;
  lastActivityAt?: string | null;
  lastUserMessageAt?: string | null;
  updatedAt?: string | null;
  archivedAt?: string | null;
  workspaceId?: string | null;
  cwd?: string | null;
  persistence?: { sessionId?: string | null } | null;
  status?: string | null;
  provider?: string | null;
}

function parseTime(value: string | null | undefined): number {
  const t = Date.parse(value ?? "");
  return Number.isFinite(t) ? t : 0;
}

/**
 * Imported sessions carry their original last-activity time in `codexLastActive`; Paseo's own
 * timestamps only say when the import happened. Messages sent from Paseo move it forward.
 */
export function lastActive(agent: AgentLike): number {
  const imported = Number(agent.labels?.codexLastActive);
  const base = Number.isFinite(imported) && imported > 0 ? imported : 0;
  const user = parseTime(agent.lastUserMessageAt);
  const best = Math.max(base, user);
  if (best > 0) return best;
  return parseTime(agent.lastActivityAt) || parseTime(agent.updatedAt);
}

/** Parses `review_status="pending"` and comma-separated `review_files` from agent labels. */
export function parsePendingReview(labels: Readonly<Record<string, string>> | null | undefined): PendingReview | undefined {
  if (!labels || labels[REVIEW_STATUS_LABEL] !== "pending") return undefined;
  const raw = labels[REVIEW_FILES_LABEL] ?? "";
  const seen = new Set<string>();
  const files: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      files.push(trimmed);
    }
  }
  return { files };
}

export function pendingReviewEqual(a: PendingReview | undefined, b: PendingReview | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.files.length !== b.files.length) return false;
  for (let i = 0; i < a.files.length; i++) if (a.files[i] !== b.files[i]) return false;
  return true;
}

/** Folds long absolute file paths for compact hover tooltips while keeping the repo/file tail readable. */
export function formatReviewFile(file: string): string {
  const homeFolded = file.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
  const isHome = homeFolded.startsWith("~/");
  const parts = homeFolded.split("/").filter(Boolean);
  // Keep `~/a/b` or `/a/b/c` intact; fold deeper paths to `…/<last 3 segments>`.
  if (isHome) {
    if (parts.length <= 4) return homeFolded;
    return `…/${parts.slice(-3).join("/")}`;
  }
  if (parts.length <= 3) return homeFolded;
  return `…/${parts.slice(-3).join("/")}`;
}

export function formatReviewFiles(files: readonly string[]): string[] {
  return files.map(formatReviewFile);
}

export function toSession(agent: AgentLike, group?: string, workspace = "", workspaceKind?: string): Session {
  const labels = agent.labels ?? {};
  const pendingReview = parsePendingReview(labels);
  return {
    id: agent.id,
    title: (agent.title ?? "").trim() || "(无标题)",
    group: group ?? (labels.codexGroup || labels.codexProject || OTHER),
    lastActivityAt: lastActive(agent),
    paseoArchived: Boolean(agent.archivedAt),
    workspaceId: agent.workspaceId ?? null,
    workspace,
    ...(workspaceKind ? { workspaceKind } : {}),
    sessionId: agent.persistence?.sessionId ?? "",
    status: agent.status ?? "",
    managed: Boolean(labels.codexThread),
    provider: (agent.provider ?? "").split("/")[0] || "unknown",
    added: Number(labels.codexProjectAdded) > 0 ? Number(labels.codexProjectAdded) : 0,
    cwd: agent.cwd ?? "",
    ...(pendingReview ? { pendingReview } : {}),
  };
}

type Compare = (a: string, b: string) => number;

/** Natural, locale-aware string order, falling back to plain comparison where Intl is missing or limited. */
export function makeCompare(create: () => { compare: Compare } = () => new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" })): Compare {
  try {
    const c = create();
    return (a, b) => c.compare(a, b);
  } catch {
    return (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  }
}

const collator = { compare: makeCompare() };

function byOrder<T>(items: readonly T[], key: (item: T) => string, order: readonly string[], fallback: (a: T, b: T) => number): T[] {
  const position = new Map(order.map((k, i) => [k, i]));
  return [...items].sort((x, y) => {
    const px = position.get(key(x));
    const py = position.get(key(y));
    if (px !== undefined && py !== undefined) return px - py;
    if (px !== undefined) return -1;
    if (py !== undefined) return 1;
    return fallback(x, y);
  });
}

export function sortSessions(items: readonly Session[], mode: SessionSort, order: readonly string[] = []): Session[] {
  const activity = (a: Session, b: Session) => b.lastActivityAt - a.lastActivityAt || collator.compare(a.title, b.title);
  if (mode === "name") return [...items].sort((a, b) => collator.compare(a.title, b.title) || activity(a, b));
  if (mode === "manual") return byOrder(items, (s) => s.id, order, activity);
  return [...items].sort(activity);
}

function makeGroup(
  key: string,
  title: string,
  items: Session[],
  mode: SessionSort,
  order: readonly string[],
  pinned = false,
): Group {
  const sorted = sortSessions(items, mode, order);
  const newest = items.reduce((m, s) => Math.max(m, s.lastActivityAt), 0);
  const known = items.map((s) => s.added).filter((t) => t > 0);
  const oldest = items.reduce((m, s) => (s.lastActivityAt > 0 ? Math.min(m, s.lastActivityAt) : m), Infinity);
  return {
    key,
    title,
    items: sorted,
    latest: newest,
    added: known.length > 0 ? Math.max(...known) : Number.isFinite(oldest) ? oldest : 0,
    pinned,
  };
}

const rank = (title: string) => (title === NO_PROJECT ? 1 : title === OTHER ? 2 : 0);

export function sortGroups<G extends Group>(
  groups: readonly G[],
  mode: ProjectSort,
  order: readonly string[] = [],
  pinnedFirst = false,
): G[] {
  const recent = (a: G, b: G) => rank(a.title) - rank(b.title) || b.added - a.added || collator.compare(a.title, b.title);
  let sorted: G[];
  if (mode === "name") sorted = [...groups].sort((a, b) => rank(a.title) - rank(b.title) || collator.compare(a.title, b.title));
  else if (mode === "manual") sorted = byOrder(groups, (g) => g.title, order, recent);
  else sorted = [...groups].sort(recent);
  return pinnedFirst ? [...sorted.filter((g) => g.pinned), ...sorted.filter((g) => !g.pinned)] : sorted;
}

/**
 * Where each session shows. An explicit hide beats a pin, and a pin beats a hidden project: a
 * pinned session stays in the pinned section even when its project is hidden.
 */
export function buildLayout(
  sessions: readonly Session[],
  state: LayoutState,
  sorts: SortOptions | ZoneSorts = DEFAULT_SORT,
): Layout {
  const zones: ZoneSorts = "projects" in sorts ? sorts : { pinned: sorts, projects: sorts, hidden: sorts };
  const archived = new Set(state.archived);
  const pinnedSessions = new Set(state.pinnedSessions);
  const pinnedProjects = new Set(state.pinnedProjects);
  const hiddenProjects = new Set(state.hiddenProjects);
  const pinnedItems: Session[] = [];
  const visible = new Map<string, Session[]>();
  const hidden = new Map<string, Session[]>();
  const add = (map: Map<string, Session[]>, s: Session) => {
    const list = map.get(s.group);
    if (list) list.push(s);
    else map.set(s.group, [s]);
  };
  for (const s of sessions) {
    if (archived.has(s.id)) add(hidden, s);
    else if (pinnedSessions.has(s.id)) pinnedItems.push(s);
    else if (hiddenProjects.has(s.group)) add(hidden, s);
    else add(visible, s);
  }
  const make = (map: Map<string, Session[]>, sort: SortOptions, pinnedFlag: (title: string) => boolean) =>
    [...map].map(([title, items]) => makeGroup(title, title, items, sort.sessionSort, sort.sessionOrder, pinnedFlag(title)));
  const groups = sortGroups(
    make(visible, zones.projects, (t) => pinnedProjects.has(t)),
    zones.projects.projectSort,
    zones.projects.projectOrder,
    true,
  );
  const hiddenGroups = sortGroups(
    make(hidden, zones.hidden, () => false).map((g): HiddenGroup => ({ ...g, projectHidden: hiddenProjects.has(g.title) })),
    zones.hidden.projectSort,
    zones.hidden.projectOrder,
  );
  return {
    pinned:
      pinnedItems.length > 0
        ? makeGroup(PINNED_GROUP, "置顶", pinnedItems, zones.pinned.sessionSort, zones.pinned.sessionOrder)
        : null,
    groups,
    hidden: hiddenGroups,
    hiddenSessions: hiddenGroups.reduce((n, g) => n + g.items.length, 0),
  };
}

export type Change = { [K in keyof LayoutState]?: string[] };

/** Pinning a session unhides it. */
export function pinSession(state: LayoutState, id: string): Change {
  if (state.pinnedSessions.includes(id)) return { pinnedSessions: state.pinnedSessions.filter((x) => x !== id) };
  return { pinnedSessions: [...state.pinnedSessions, id], archived: state.archived.filter((x) => x !== id) };
}

/** Hiding a session unpins it. */
export function hideSession(state: LayoutState, id: string): Change {
  if (state.archived.includes(id)) return { archived: state.archived.filter((x) => x !== id) };
  return { archived: [...state.archived, id], pinnedSessions: state.pinnedSessions.filter((x) => x !== id) };
}

/** Pinning a project unhides it. */
export function pinProject(state: LayoutState, title: string): Change {
  if (state.pinnedProjects.includes(title)) return { pinnedProjects: state.pinnedProjects.filter((x) => x !== title) };
  return { pinnedProjects: [...state.pinnedProjects, title], hiddenProjects: state.hiddenProjects.filter((x) => x !== title) };
}

/** Hiding a project unpins it. Sessions hidden one by one stay hidden when the project returns. */
export function hideProject(state: LayoutState, title: string): Change {
  if (state.hiddenProjects.includes(title)) return { hiddenProjects: state.hiddenProjects.filter((x) => x !== title) };
  return { hiddenProjects: [...state.hiddenProjects, title], pinnedProjects: state.pinnedProjects.filter((x) => x !== title) };
}

/**
 * Moves `id` one place within `visible` and returns the new full order. Ids not yet in `order`
 * are appended in the order they are shown, so a first move works from what the user sees.
 */
export function moveInOrder(order: readonly string[], visible: readonly string[], id: string, direction: -1 | 1): string[] {
  const next = [...order];
  for (const v of visible) if (!next.includes(v)) next.push(v);
  const here = visible.indexOf(id);
  const there = here + direction;
  if (here < 0 || there < 0 || there >= visible.length) return next;
  const i = next.indexOf(visible[here]);
  const j = next.indexOf(visible[there]);
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function formatTime(ms: number, now: number): string {
  if (!ms) return "";
  const diff = Math.max(0, now - ms);
  if (diff < MINUTE_MS) return "<1m";
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)}m`;
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)}h`;
  const days = Math.floor(diff / DAY_MS);
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

export function toggled(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export function visibleItems(group: Group, expanded: boolean, limit = GROUP_LIMIT): { items: Session[]; hidden: number } {
  if (expanded || group.items.length <= limit) return { items: group.items, hidden: 0 };
  return { items: group.items.slice(0, limit), hidden: group.items.length - limit };
}

export type DotKind = "working" | "ready" | "error" | "none";

/**
 * The marker in front of a session, from the agent's runtime state rather than from tabs: a tab can
 * only be closed by archiving the agent, so "has a tab" says nothing about whether it is active.
 *   working - a turn is running      ready - loaded and waiting      none - dormant (no runtime)
 */
export function dotKind(status: string | null | undefined): DotKind {
  switch (status) {
    case "running":
    case "initializing":
      return "working";
    case "idle":
      return "ready";
    case "error":
      return "error";
    default:
      return "none";
  }
}

export interface WorkspaceBucket {
  key: string;
  name: string;
  kind?: string;
  items: Session[];
}

/**
 * Splits one project's visible sessions by workspace. Each session keeps the order it came in; the
 * workspaces are ordered by their most recent session, so the busiest one comes first.
 */
export function bucketByWorkspace(items: readonly Session[]): WorkspaceBucket[] {
  const buckets = new Map<string, WorkspaceBucket & { latest: number }>();
  for (const item of items) {
    const key = item.workspaceId ?? "";
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { key, name: item.workspace || "未知 workspace", ...(item.workspaceKind ? { kind: item.workspaceKind } : {}), items: [], latest: 0 };
      buckets.set(key, bucket);
    } else if (!bucket.kind && item.workspaceKind) {
      bucket.kind = item.workspaceKind;
    }
    bucket.items.push(item);
    bucket.latest = Math.max(bucket.latest, item.lastActivityAt);
  }
  return [...buckets.values()]
    .sort((a, b) => b.latest - a.latest || collator.compare(a.name, b.name))
    .map(({ key, name, kind, items: list }) => ({ key, name, ...(kind ? { kind } : {}), items: list }));
}

/** What a folded row says about the sessions hidden under it: a failure outranks running, and idle ones add nothing. */
export function summaryKind(statuses: readonly (string | null | undefined)[]): DotKind {
  let result: DotKind = "none";
  for (const status of statuses) {
    const kind = dotKind(status);
    if (kind === "error") return "error";
    if (kind === "working") result = "working";
  }
  return result;
}
