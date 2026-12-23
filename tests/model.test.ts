import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  EMPTY_STATE,
  PINNED_GROUP,
  NO_PROJECT,
  OTHER,
  buildLayout,
  hideProject,
  hideSession,
  pinProject,
  pinSession,
  type LayoutState,
  formatTime,
  toSession,
  toggled,
  visibleItems,
  dotKind,
  moveInOrder,
  sortSessions,
  DEFAULT_SORT,
  lastActive,
  type Session,
  type ZoneSorts,
} from "../client/model/model.ts";

const buildGroups = (
  sessions: readonly Session[],
  archived: ReadonlySet<string>,
  sort = DEFAULT_SORT,
  extra: Partial<LayoutState> = {},
) => buildLayout(sessions, { ...EMPTY_STATE, archived: [...archived], ...extra }, sort).groups;

const T = (d: string) => new Date(d).toISOString();
const agent = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: id,
  labels: { codexGroup: "A" },
  lastActivityAt: T("2026-12-01T00:00:00Z"),
  ...extra,
});

describe("toSession", () => {
  test("prefers codexGroup, then codexProject, then other", () => {
    assert.equal(toSession(agent("x")).group, "A");
    assert.equal(toSession(agent("x", { labels: { codexProject: "P" } })).group, "P");
    assert.equal(toSession(agent("x", { labels: {} })).group, OTHER);
    assert.equal(toSession(agent("x", { labels: undefined })).group, OTHER);
  });
  test("blank title and bad dates are safe", () => {
    const s = toSession(agent("x", { title: "  ", lastActivityAt: "nope", updatedAt: null }));
    assert.equal(s.title, "(无标题)");
    assert.equal(s.lastActivityAt, 0);
  });
  test("falls back to updatedAt and records paseo archive", () => {
    const s = toSession(agent("x", { lastActivityAt: null, updatedAt: T("2026-12-02T00:00:00Z"), archivedAt: "t" }));
    assert.equal(s.lastActivityAt, Date.parse("2026-12-02T00:00:00Z"));
    assert.equal(s.paseoArchived, true);
  });
  test("parses pendingReview from review_status=pending and comma-separated review_files", () => {
    const s = toSession(
      agent("x", {
        labels: {
          codexGroup: "A",
          review_status: "pending",
          review_files: " /repo/kevin-brain/a.md , /repo/kevin-skill/b.md , /repo/kevin-brain/a.md , ",
        },
      }),
    );
    assert.deepEqual(s.pendingReview, { files: ["/repo/kevin-brain/a.md", "/repo/kevin-skill/b.md"] });

    const noFiles = toSession(agent("y", { labels: { review_status: "pending" } }));
    assert.deepEqual(noFiles.pendingReview, { files: [] });

    const cleared = toSession(agent("z", { labels: { review_status: "", review_files: "/repo/a.md" } }));
    assert.equal(cleared.pendingReview, undefined);

    const otherStatus = toSession(agent("w", { labels: { review_status: "done", review_files: "/repo/a.md" } }));
    assert.equal(otherStatus.pendingReview, undefined);
  });
});

describe("buildGroups", () => {
  const mk = (id: string, group: string, day: number) =>
    toSession(agent(id, { labels: { codexGroup: group }, lastActivityAt: T(`2026-12-${String(day).padStart(2, "0")}T00:00:00Z`) }));

  test("items newest first; groups ordered by newest item", () => {
    const g = buildGroups([mk("a1", "A", 1), mk("b1", "B", 5), mk("a2", "A", 3)], new Set());
    assert.deepEqual(g.map((x) => x.title), ["B", "A"]);
    assert.deepEqual(g[1].items.map((x) => x.id), ["a2", "a1"]);
  });
  test("no-project and other groups sink to the bottom, other last", () => {
    const g = buildGroups([mk("o", OTHER, 9), mk("n", NO_PROJECT, 8), mk("a", "A", 1)], new Set());
    assert.deepEqual(g.map((x) => x.title), ["A", NO_PROJECT, OTHER]);
  });
  test("a paseo-archived session still shows in its project (closing a tab changes nothing)", () => {
    const s = toSession(agent("p", { archivedAt: "2026-12-13T00:00:00Z" }));
    assert.deepEqual(buildGroups([s], new Set()).map((x) => x.key), ["A"]);
  });
  test("an archived id that no longer exists is harmless", () => {
    assert.deepEqual(buildGroups([mk("a1", "A", 1)], new Set(["ghost"])).map((x) => x.key), ["A"]);
  });
});

describe("formatTime", () => {
  const now = new Date(2026, 11, 13, 12, 0).getTime();
  test("formats compact relative time for minutes, hours, days, months and years", () => {
    assert.equal(formatTime(now - 20_000, now), "<1m");
    assert.equal(formatTime(now + 5_000, now), "<1m");
    assert.equal(formatTime(now - 14 * 60_000, now), "14m");
    assert.equal(formatTime(now - 3 * 3_600_000, now), "3h");
    assert.equal(formatTime(now - 5 * 86_400_000, now), "5d");
    assert.equal(formatTime(now - 65 * 86_400_000, now), "2mo");
    assert.equal(formatTime(now - 400 * 86_400_000, now), "1y");
    assert.equal(formatTime(0, now), "");
  });
});

describe("toggled", () => {
  test("adds and removes without mutating", () => {
    const a = ["x"];
    assert.deepEqual(toggled(a, "y"), ["x", "y"]);
    assert.deepEqual(toggled(a, "x"), []);
    assert.deepEqual(a, ["x"]);
  });
});

describe("lastActive", () => {
  const base = { id: "x", lastActivityAt: T("2026-12-13T14:40:00Z"), updatedAt: T("2026-12-13T14:40:00Z") };
  test("imported sessions use the original Codex time, not the import time", () => {
    const orig = Date.parse("2026-12-11T07:38:00Z");
    assert.equal(lastActive({ ...base, labels: { codexLastActive: String(orig) } }), orig);
  });
  test("a message sent from Paseo moves it forward", () => {
    const orig = Date.parse("2026-12-11T07:38:00Z");
    const later = "2026-12-14T01:00:00Z";
    assert.equal(lastActive({ ...base, lastUserMessageAt: later, labels: { codexLastActive: String(orig) } }), Date.parse(later));
  });
  test("a session without the label falls back to paseo times", () => {
    assert.equal(lastActive({ ...base, labels: {} }), Date.parse("2026-12-13T14:40:00Z"));
    assert.equal(lastActive({ ...base, labels: { codexLastActive: "junk" } }), Date.parse("2026-12-13T14:40:00Z"));
  });
});

describe("visibleItems", () => {
  const items = (n: number) =>
    Array.from({ length: n }, (_, i) => toSession(agent(`s${i}`, { lastActivityAt: T(`2026-12-01T00:00:0${i % 10}Z`) })));
  const group = (n: number) => buildGroups(items(n), new Set())[0];
  test("shows five and counts the rest", () => {
    const v = visibleItems(group(8), false);
    assert.equal(v.items.length, 5);
    assert.equal(v.hidden, 3);
  });
  test("expanded shows everything; five or fewer has nothing hidden", () => {
    assert.equal(visibleItems(group(8), true).items.length, 8);
    assert.deepEqual(visibleItems(group(5), false).hidden, 0);
    assert.equal(visibleItems(group(2), false).items.length, 2);
  });
  test("the five shown are the newest", () => {
    const g = group(8);
    assert.deepEqual(visibleItems(g, false).items, g.items.slice(0, 5));
  });
});

describe("dotKind: the marker comes from the runtime state, not from tabs", () => {
  test("running and initializing are working; idle is ready; error is error", () => {
    assert.equal(dotKind("running"), "working");
    assert.equal(dotKind("initializing"), "working");
    assert.equal(dotKind("idle"), "ready");
    assert.equal(dotKind("error"), "error");
  });
  test("closed, empty, unknown and missing statuses are dormant", () => {
    for (const s of ["closed", "", "weird", null, undefined]) assert.equal(dotKind(s as string | null | undefined), "none", String(s));
  });
});

describe("session sorting", () => {
  const mk = (id: string, title: string, at: number) =>
    toSession(agent(id, { title, lastActivityAt: T(`2026-12-${String(at).padStart(2, "0")}T00:00:00Z`) }));
  const list = [mk("1", "banana", 3), mk("2", "Apple", 5), mk("3", "cherry", 1)];
  test("activity: newest first", () => {
    assert.deepEqual(sortSessions(list, "activity").map((s) => s.id), ["2", "1", "3"]);
  });
  test("name: alphabetical, numbers in natural order", () => {
    assert.deepEqual(sortSessions(list, "name").map((s) => s.id), ["2", "1", "3"]);
    const n = [mk("a", "报告 10", 1), mk("b", "报告 2", 2)];
    assert.deepEqual(sortSessions(n, "name").map((s) => s.id), ["b", "a"]);
  });
  test("manual: listed ids first in order, the rest by activity", () => {
    assert.deepEqual(sortSessions(list, "manual", ["3", "1"]).map((s) => s.id), ["3", "1", "2"]);
    assert.deepEqual(sortSessions(list, "manual", []).map((s) => s.id), ["2", "1", "3"]);
  });
  test("sorting does not mutate its input", () => {
    const copy = [...list];
    sortSessions(list, "name");
    assert.deepEqual(list, copy);
  });
  test("the same session order applies in every project", () => {
    const s = [
      toSession(agent("a1", { title: "z", labels: { codexGroup: "A" } })),
      toSession(agent("a2", { title: "a", labels: { codexGroup: "A" } })),
      toSession(agent("b1", { title: "y", labels: { codexGroup: "B" } })),
      toSession(agent("b2", { title: "b", labels: { codexGroup: "B" } })),
    ];
    const g = buildGroups(s, new Set(), { ...DEFAULT_SORT, sessionSort: "name" });
    for (const grp of g) assert.deepEqual(grp.items.map((x) => x.title), [...grp.items.map((x) => x.title)].sort());
  });
});

describe("project sorting", () => {
  const sess = (id: string, group: string, extra: Record<string, unknown> = {}) =>
    toSession(agent(id, { labels: { codexGroup: group, ...(extra.added ? { codexProjectAdded: String(extra.added) } : {}) }, lastActivityAt: extra.at as string ?? T("2026-12-01T00:00:00Z") }));
  const data = [
    sess("1", "Beta", { added: 200 }),
    sess("2", "alpha", { added: 100 }),
    sess("3", "Gamma", { added: 300 }),
    sess("4", NO_PROJECT, { added: 999 }),
  ];
  const titles = (sort: Partial<typeof DEFAULT_SORT>) => buildGroups(data, new Set(), { ...DEFAULT_SORT, ...sort }).map((g) => g.title);

  test("recent: most recently added first, no-project last", () => {
    assert.deepEqual(titles({ projectSort: "recent" }), ["Gamma", "Beta", "alpha", NO_PROJECT]);
  });
  test("name: alphabetical, no-project last", () => {
    assert.deepEqual(titles({ projectSort: "name" }), ["alpha", "Beta", "Gamma", NO_PROJECT]);
  });
  test("manual: follows the saved order, new projects after it", () => {
    assert.deepEqual(titles({ projectSort: "manual", projectOrder: ["Beta", "alpha"] }), ["Beta", "alpha", "Gamma", NO_PROJECT]);
  });
  test("a project without an added time uses its oldest session", () => {
    const d = [
      toSession(agent("x", { labels: { codexGroup: "Repo" }, lastActivityAt: T("2026-12-10T00:00:00Z") })),
      toSession(agent("y", { labels: { codexGroup: "Repo" }, lastActivityAt: T("2026-12-05T00:00:00Z") })),
      toSession(agent("z", { labels: { codexGroup: "Old" }, lastActivityAt: T("2026-12-02T00:00:00Z") })),
    ];
    const g = buildGroups(d, new Set(), { ...DEFAULT_SORT, projectSort: "recent" });
    assert.deepEqual(g.map((x) => x.title), ["Repo", "Old"]);
  });
});

describe("moveInOrder", () => {
  test("moves down and up within the visible list", () => {
    assert.deepEqual(moveInOrder(["a", "b", "c"], ["a", "b", "c"], "a", 1), ["b", "a", "c"]);
    assert.deepEqual(moveInOrder(["a", "b", "c"], ["a", "b", "c"], "c", -1), ["a", "c", "b"]);
  });
  test("the first move starts from what is shown", () => {
    assert.deepEqual(moveInOrder([], ["x", "y", "z"], "y", -1), ["y", "x", "z"]);
  });
  test("edges do nothing but still record the order", () => {
    assert.deepEqual(moveInOrder([], ["x", "y"], "x", -1), ["x", "y"]);
    assert.deepEqual(moveInOrder([], ["x", "y"], "y", 1), ["x", "y"]);
  });
  test("moving within one project leaves other projects' places alone", () => {
    // global order interleaves two projects; only a2 and a1 swap
    assert.deepEqual(moveInOrder(["a1", "b1", "a2", "b2"], ["a1", "a2"], "a2", -1), ["a2", "b1", "a1", "b2"]);
  });
  test("an unknown id changes nothing", () => {
    assert.deepEqual(moveInOrder(["a"], ["a", "b"], "ghost", 1), ["a", "b"]);
  });
  test("does not mutate its input", () => {
    const o = ["a", "b"];
    moveInOrder(o, ["a", "b"], "a", 1);
    assert.deepEqual(o, ["a", "b"]);
  });
});

describe("buildLayout: pin and hide", () => {
  const s = (id: string, group: string, at: number) =>
    toSession(agent(id, { labels: { codexGroup: group }, lastActivityAt: T(`2026-12-${String(at).padStart(2, "0")}T00:00:00Z`) }));
  const data = [s("a1", "A", 1), s("a2", "A", 2), s("b1", "B", 3), s("c1", "C", 4)];
  const layout = (state: Partial<LayoutState>, sort = DEFAULT_SORT) => buildLayout(data, { ...EMPTY_STATE, ...state }, sort);
  const ids = (g: { items: Session[] }) => g.items.map((x) => x.id);

  test("nothing pinned or hidden: no pinned section, no hidden area", () => {
    const l = layout({});
    assert.equal(l.pinned, null);
    assert.deepEqual(l.hidden, []);
    assert.equal(l.hiddenSessions, 0);
    assert.deepEqual(l.groups.map((g) => g.title).sort(), ["A", "B", "C"]);
  });

  test("a pinned session moves to the pinned section and leaves its project", () => {
    const l = layout({ pinnedSessions: ["a2"] });
    assert.equal(l.pinned?.key, PINNED_GROUP);
    assert.deepEqual(ids(l.pinned!), ["a2"]);
    assert.deepEqual(ids(l.groups.find((g) => g.title === "A")!), ["a1"]);
  });

  test("the pinned section spans projects and follows the session sort", () => {
    const l = layout({ pinnedSessions: ["a1", "c1", "b1"] });
    assert.deepEqual(ids(l.pinned!), ["c1", "b1", "a1"]);
    assert.deepEqual(ids(layout({ pinnedSessions: ["a1", "c1", "b1"] }, { ...DEFAULT_SORT, sessionSort: "name" }).pinned!), ["a1", "b1", "c1"]);
  });

  test("a project left with only pinned sessions disappears from the list", () => {
    const l = layout({ pinnedSessions: ["b1"] });
    assert.deepEqual(l.groups.map((g) => g.title).sort(), ["A", "C"]);
  });

  test("pinned projects come first in every mode; the rest follow the sort", () => {
    for (const projectSort of ["recent", "name", "manual"] as const) {
      const g = layout({ pinnedProjects: ["A"] }, { ...DEFAULT_SORT, projectSort }).groups;
      assert.equal(g[0].title, "A");
      assert.equal(g[0].pinned, true);
      assert.equal(g[1].pinned, false);
    }
    const byName = layout({ pinnedProjects: ["C", "A"] }, { ...DEFAULT_SORT, projectSort: "name" }).groups.map((g) => g.title);
    assert.deepEqual(byName, ["A", "C", "B"]);
  });

  test("a hidden session goes to the hidden area under its project", () => {
    const l = layout({ archived: ["a1"] });
    assert.equal(l.hiddenSessions, 1);
    assert.equal(l.hidden[0].title, "A");
    assert.equal(l.hidden[0].projectHidden, false);
    assert.deepEqual(ids(l.hidden[0]), ["a1"]);
    assert.deepEqual(ids(l.groups.find((g) => g.title === "A")!), ["a2"]);
  });

  test("a hidden project hides all its sessions, including ones imported later", () => {
    const l = layout({ hiddenProjects: ["A"] });
    assert.deepEqual(l.groups.map((g) => g.title).sort(), ["B", "C"]);
    assert.equal(l.hidden[0].projectHidden, true);
    assert.deepEqual(ids(l.hidden[0]).sort(), ["a1", "a2"]);
    const later = buildLayout([...data, s("a3", "A", 9)], { ...EMPTY_STATE, hiddenProjects: ["A"] });
    assert.equal(later.hiddenSessions, 3);
  });

  test("precedence: explicit hide beats pin, pin beats a hidden project", () => {
    const hiddenAndPinned = layout({ archived: ["a1"], pinnedSessions: ["a1"] });
    assert.equal(hiddenAndPinned.pinned, null);
    assert.equal(hiddenAndPinned.hiddenSessions, 1);
    const pinnedInHiddenProject = layout({ hiddenProjects: ["A"], pinnedSessions: ["a2"] });
    assert.deepEqual(ids(pinnedInHiddenProject.pinned!), ["a2"]);
    assert.deepEqual(ids(pinnedInHiddenProject.hidden[0]), ["a1"]);
  });

  test("sessions hidden one by one stay hidden after their project is shown again", () => {
    const l = layout({ archived: ["a1"], hiddenProjects: [] });
    assert.deepEqual(ids(l.hidden[0]), ["a1"]);
    assert.equal(l.hidden[0].projectHidden, false);
  });

  test("a hidden project whose sessions are all pinned leaves no empty group", () => {
    const l = layout({ hiddenProjects: ["B"], pinnedSessions: ["b1"] });
    assert.deepEqual(l.hidden, []);
  });

  test("ids and titles that no longer exist are harmless", () => {
    const l = layout({ archived: ["ghost"], pinnedSessions: ["ghost2"], pinnedProjects: ["Nope"], hiddenProjects: ["Nope2"] });
    assert.equal(l.pinned, null);
    assert.deepEqual(l.hidden, []);
    assert.equal(l.groups.length, 3);
  });
});

describe("pin and hide actions keep the states consistent", () => {
  const st = (extra: Partial<LayoutState>): LayoutState => ({ ...EMPTY_STATE, ...extra });

  test("pinning a session unhides it, and pinning again unpins", () => {
    const a = pinSession(st({ archived: ["x"] }), "x");
    assert.deepEqual(a, { pinnedSessions: ["x"], archived: [] });
    assert.deepEqual(pinSession(st({ pinnedSessions: ["x"] }), "x"), { pinnedSessions: [] });
  });
  test("hiding a session unpins it, and hiding again unhides", () => {
    const a = hideSession(st({ pinnedSessions: ["x"] }), "x");
    assert.deepEqual(a, { archived: ["x"], pinnedSessions: [] });
    assert.deepEqual(hideSession(st({ archived: ["x"] }), "x"), { archived: [] });
  });
  test("pinning a project unhides it; hiding a project unpins it", () => {
    assert.deepEqual(pinProject(st({ hiddenProjects: ["P"] }), "P"), { pinnedProjects: ["P"], hiddenProjects: [] });
    assert.deepEqual(hideProject(st({ pinnedProjects: ["P"] }), "P"), { hiddenProjects: ["P"], pinnedProjects: [] });
    assert.deepEqual(pinProject(st({ pinnedProjects: ["P"] }), "P"), { pinnedProjects: [] });
    assert.deepEqual(hideProject(st({ hiddenProjects: ["P"] }), "P"), { hiddenProjects: [] });
  });
  test("applying any action sequence never leaves a session both pinned and hidden", () => {
    let state = EMPTY_STATE;
    const apply = (c: Partial<LayoutState>) => (state = { ...state, ...c });
    for (const step of [pinSession, hideSession, pinSession, hideSession, hideSession, pinSession]) apply(step(state, "x"));
    assert.ok(!(state.pinnedSessions.includes("x") && state.archived.includes("x")));
    let p = EMPTY_STATE;
    for (const step of [pinProject, hideProject, hideProject, pinProject, pinProject]) p = { ...p, ...step(p, "P") };
    assert.ok(!(p.pinnedProjects.includes("P") && p.hiddenProjects.includes("P")));
  });
  test("actions do not mutate the state they read", () => {
    const state = st({ archived: ["x"], pinnedSessions: ["y"] });
    const copy = JSON.stringify(state);
    pinSession(state, "x");
    hideSession(state, "y");
    assert.equal(JSON.stringify(state), copy);
  });
});

describe("each zone sorts on its own", () => {
  const s = (id: string, group: string, title: string, at: number) =>
    toSession(agent(id, { title, labels: { codexGroup: group }, lastActivityAt: T(`2026-12-${String(at).padStart(2, "0")}T00:00:00Z`) }));
  const data = [s("p1", "A", "zeta", 1), s("p2", "B", "alpha", 2), s("h1", "H", "zeta", 3), s("h2", "H", "alpha", 4), s("v1", "V", "zeta", 5), s("v2", "V", "alpha", 6)];
  const state = { ...EMPTY_STATE, pinnedSessions: ["p1", "p2"], archived: ["h1", "h2"] };
  const spec = (over: Partial<typeof DEFAULT_SORT>) => ({ ...DEFAULT_SORT, ...over });

  test("pinned, project and hidden zones use their own session sort", () => {
    const sorts: ZoneSorts = {
      pinned: spec({ sessionSort: "name" }),
      projects: spec({ sessionSort: "activity" }),
      hidden: spec({ sessionSort: "name" }),
    };
    const l = buildLayout(data, state, sorts);
    assert.deepEqual(l.pinned!.items.map((x) => x.id), ["p2", "p1"]);              // name: alpha, zeta
    assert.deepEqual(l.groups.find((g) => g.title === "V")!.items.map((x) => x.id), ["v2", "v1"]); // activity
    assert.deepEqual(l.hidden[0].items.map((x) => x.id), ["h2", "h1"]);            // name
  });

  test("changing one zone's sort leaves the others alone", () => {
    const base: ZoneSorts = { pinned: DEFAULT_SORT, projects: DEFAULT_SORT, hidden: DEFAULT_SORT };
    const a = buildLayout(data, state, base);
    const b = buildLayout(data, state, { ...base, pinned: spec({ sessionSort: "manual", sessionOrder: ["p1", "p2"] }) });
    assert.deepEqual(b.groups.map((g) => g.items.map((x) => x.id)), a.groups.map((g) => g.items.map((x) => x.id)));
    assert.deepEqual(b.hidden.map((g) => g.items.map((x) => x.id)), a.hidden.map((g) => g.items.map((x) => x.id)));
    assert.notDeepEqual(b.pinned!.items.map((x) => x.id), a.pinned!.items.map((x) => x.id));
  });

  test("manual orders are per zone", () => {
    const sorts: ZoneSorts = {
      pinned: spec({ sessionSort: "manual", sessionOrder: ["p1", "p2"] }),
      projects: spec({ sessionSort: "manual", sessionOrder: ["v1", "v2"] }),
      hidden: spec({ sessionSort: "manual", sessionOrder: ["h2", "h1"] }),
    };
    const l = buildLayout(data, state, sorts);
    assert.deepEqual(l.pinned!.items.map((x) => x.id), ["p1", "p2"]);
    assert.deepEqual(l.groups.find((g) => g.title === "V")!.items.map((x) => x.id), ["v1", "v2"]);
    assert.deepEqual(l.hidden[0].items.map((x) => x.id), ["h2", "h1"]);
  });

  test("project sort applies to the project zone and the hidden zone separately", () => {
    const d = [s("a", "Alpha", "x", 1), s("b", "Beta", "x", 2), s("ha", "Alpha2", "x", 3), s("hb", "Beta2", "x", 4)];
    const st = { ...EMPTY_STATE, archived: ["ha", "hb"] };
    const l = buildLayout(d, st, { pinned: DEFAULT_SORT, projects: spec({ projectSort: "name" }), hidden: spec({ projectSort: "recent" }) });
    assert.deepEqual(l.groups.map((g) => g.title), ["Alpha", "Beta"]);
    assert.deepEqual(l.hidden.map((g) => g.title), ["Beta2", "Alpha2"]);
  });

  test("a single sort spec still applies to every zone", () => {
    const l = buildLayout(data, state, spec({ sessionSort: "name" }));
    assert.deepEqual(l.pinned!.items.map((x) => x.id), ["p2", "p1"]);
    assert.deepEqual(l.hidden[0].items.map((x) => x.id), ["h2", "h1"]);
  });
});

import {
  DEEP_GRAY,
  DEFAULT_APPEARANCE,
  LIGHT_GRAY,
  clampSize,
  isDarkColor,
  lineHeightFor,
  parseColor,
  pickColor,
  resolveStyles,
} from "../client/model/appearance.ts";

describe("parseColor", () => {
  test("accepts 3 and 6 digit hex in any case and normalizes", () => {
    assert.equal(parseColor("#abc"), "#AABBCC");
    assert.equal(parseColor("  #4b5563 "), "#4B5563");
    assert.equal(parseColor("#FFFFFF"), "#FFFFFF");
  });
  test("rejects everything else", () => {
    for (const bad of ["", "red", "#12", "#12345", "#1234567", "4B5563", "#GGG", "rgb(1,2,3)", "#ab c"]) {
      assert.equal(parseColor(bad), null, bad);
    }
  });
});

describe("isDarkColor", () => {
  test("hex and rgb backgrounds", () => {
    assert.equal(isDarkColor("#FFFFFF"), false);
    assert.equal(isDarkColor("#111111"), true);
    assert.equal(isDarkColor("rgb(18, 18, 18)"), true);
    assert.equal(isDarkColor("rgba(250,250,250,0.9)"), false);
  });
  test("an unreadable color counts as light", () => {
    assert.equal(isDarkColor("transparent"), false);
    assert.equal(isDarkColor(""), false);
  });
});

describe("clampSize and pickColor", () => {
  test("clamps and rounds, and falls back on junk", () => {
    assert.equal(clampSize(14.6, 12), 15);
    assert.equal(clampSize(2, 12), 10);
    assert.equal(clampSize(99, 12), 22);
    assert.equal(clampSize(NaN, 12), 12);
  });
  test("a valid custom color wins, otherwise the fallback", () => {
    assert.equal(pickColor("#abc", "#000000"), "#AABBCC");
    assert.equal(pickColor("", "#000000"), "#000000");
    assert.equal(pickColor("nope", "#000000"), "#000000");
  });
});

describe("resolveStyles", () => {
  const light = { surface0: "#FFFFFF", foreground: "#111111" };
  const dark = { surface0: "#101010", foreground: "#EEEEEE" };

  test("defaults: bigger zone titles in deep gray, project and session follow the theme", () => {
    const s = resolveStyles(DEFAULT_APPEARANCE, light);
    assert.deepEqual(s.zone, { size: 14, color: DEEP_GRAY, gap: 5 });
    assert.deepEqual(s.project, { size: 13, color: "#111111", gap: 5 });
    assert.deepEqual(s.session, { size: 13, color: "#111111", gap: 5 });
  });
  test("on a dark theme the default zone gray turns light so it stays readable", () => {
    assert.equal(resolveStyles(DEFAULT_APPEARANCE, dark).zone.color, LIGHT_GRAY);
    assert.equal(resolveStyles(DEFAULT_APPEARANCE, dark).project.color, "#EEEEEE");
  });
  test("custom values apply to each level independently", () => {
    const s = resolveStyles(
      { ...DEFAULT_APPEARANCE, zoneSize: 17, zoneColor: "#333", projectSize: 13, projectColor: "#2563eb", sessionSize: 11 },
      dark,
    );
    assert.deepEqual(s.zone, { size: 17, color: "#333333", gap: 5 });
    assert.deepEqual(s.project, { size: 13, color: "#2563EB", gap: 5 });
    assert.deepEqual(s.session, { size: 11, color: "#EEEEEE", gap: 5 });
  });
  test("an invalid color or out-of-range size never breaks the layout", () => {
    const s = resolveStyles({ ...DEFAULT_APPEARANCE, zoneColor: "banana", zoneSize: 500, sessionSize: -3 }, light);
    assert.equal(s.zone.color, DEEP_GRAY);
    assert.equal(s.zone.size, 22);
    assert.equal(s.session.size, 10);
  });
  test("line height scales with size", () => {
    assert.equal(lineHeightFor(12), 16);
    assert.ok(lineHeightFor(20) > lineHeightFor(12));
  });
});

import { dropIndex, dropLineY, placeInOrder, type Box } from "../client/model/order.ts";
import { MAX_GAP, TOOL_HEIGHT, clampGap, rowHeight } from "../client/model/appearance.ts";

describe("row spacing", () => {
  test("defaults keep the current row heights", () => {
    const s = resolveStyles(DEFAULT_APPEARANCE, { surface0: "#FFF", foreground: "#111" });
    assert.equal(rowHeight(s.session), 28);
    assert.equal(rowHeight(s.project), 28);
    assert.equal(rowHeight(s.zone), 29);
  });
  test("a row is never shorter than a hover tool, so hovering cannot change its height", () => {
    const tight = { size: 10, color: "#000", gap: 0 };
    assert.equal(rowHeight(tight), TOOL_HEIGHT);
  });
  test("gap grows the row, and is clamped", () => {
    assert.ok(rowHeight({ size: 12, color: "#000", gap: 12 }) > rowHeight({ size: 12, color: "#000", gap: 6 }));
    assert.equal(clampGap(999, 6), MAX_GAP);
    assert.equal(clampGap(-4, 6), 0);
    assert.equal(clampGap(NaN, 6), 6);
    const s = resolveStyles({ ...DEFAULT_APPEARANCE, sessionGap: 500, projectGap: -1 }, { surface0: "#FFF", foreground: "#111" });
    assert.equal(s.session.gap, MAX_GAP);
    assert.equal(s.project.gap, 0);
  });
});

describe("drag: dropIndex and dropLineY", () => {
  const ids = ["a", "b", "c", "d"];
  const boxes = new Map<string, Box>(ids.map((id, i) => [id, { y: i * 30, h: 30 }]));

  test("no movement keeps the place", () => {
    for (const [i, id] of ids.entries()) assert.equal(dropIndex(ids, boxes, id, 0), i);
  });
  test("dragging down past the next row's middle moves one place", () => {
    assert.equal(dropIndex(ids, boxes, "a", 14), 0);
    assert.equal(dropIndex(ids, boxes, "a", 31), 1);
    assert.equal(dropIndex(ids, boxes, "a", 61), 2);
    assert.equal(dropIndex(ids, boxes, "a", 500), 3);
  });
  test("dragging up", () => {
    assert.equal(dropIndex(ids, boxes, "d", -31), 2);
    assert.equal(dropIndex(ids, boxes, "d", -500), 0);
  });
  test("unmeasured rows leave the row where it is", () => {
    const partial = new Map(boxes);
    partial.delete("c");
    assert.equal(dropIndex(ids, partial, "a", 500), 0);
    assert.equal(dropIndex(ids, boxes, "ghost", 5), 0);
  });
  test("rows of different heights (a project with sessions open) use their own middles", () => {
    const tall = new Map<string, Box>([["p", { y: 0, h: 32 }], ["q", { y: 32, h: 200 }], ["r", { y: 232, h: 32 }]]);
    assert.equal(dropIndex(["p", "q", "r"], tall, "p", 100), 0);  // not past q's middle (132)
    assert.equal(dropIndex(["p", "q", "r"], tall, "p", 120), 1);  // 16+120=136 > 132
    assert.equal(dropIndex(["p", "q", "r"], tall, "r", -150), 1);
  });
  test("the drop line sits at the target boundary and is hidden when nothing would move", () => {
    assert.equal(dropLineY(ids, boxes, "a", 0), null);
    assert.equal(dropLineY(ids, boxes, "a", 1), 60);   // a lands between b and c: line at the top of c
    assert.equal(dropLineY(ids, boxes, "d", 0), 0);
    assert.equal(dropLineY(ids, boxes, "a", 3), 120);  // after the last other row (d: 90+30)
  });
});

describe("placeInOrder", () => {
  test("puts an id at an index within the visible list", () => {
    assert.deepEqual(placeInOrder(["a", "b", "c"], ["a", "b", "c"], "a", 2), ["b", "c", "a"]);
    assert.deepEqual(placeInOrder(["a", "b", "c"], ["a", "b", "c"], "c", 0), ["c", "a", "b"]);
    assert.deepEqual(placeInOrder(["a", "b", "c"], ["a", "b", "c"], "b", 1), ["a", "b", "c"]);
  });
  test("the first drag starts from what is shown", () => {
    assert.deepEqual(placeInOrder([], ["x", "y", "z"], "z", 0), ["z", "x", "y"]);
  });
  test("ids from other lists keep their places", () => {
    // global order interleaves two projects' sessions; only a-ids are rearranged
    assert.deepEqual(placeInOrder(["a1", "b1", "a2", "b2", "a3"], ["a1", "a2", "a3"], "a3", 0), ["a3", "b1", "a1", "b2", "a2"]);
  });
  test("an index past the end puts it last; an unknown id changes nothing but fills the order", () => {
    assert.deepEqual(placeInOrder([], ["x", "y"], "x", 99), ["y", "x"]);
    assert.deepEqual(placeInOrder(["a"], ["a", "b"], "ghost", 0), ["a", "b"]);
  });
  test("agrees with moveInOrder for one-step moves", () => {
    const visible = ["a", "b", "c", "d"];
    assert.deepEqual(placeInOrder([], visible, "b", 2), moveInOrder([], visible, "b", 1));
    assert.deepEqual(placeInOrder([], visible, "c", 1), moveInOrder([], visible, "c", -1));
  });
  test("does not mutate its input", () => {
    const o = ["a", "b"];
    placeInOrder(o, ["a", "b"], "a", 1);
    assert.deepEqual(o, ["a", "b"]);
  });
});

import { CLICK_GUARD_MS, createClickGuard } from "../client/model/order.ts";
import { HoverStore } from "../client/components/hover.ts";

describe("click guard", () => {
  test("inactive until a drag begins, held during it, and for a moment after it ends", () => {
    let t = 1000;
    const g = createClickGuard(() => t);
    assert.equal(g.active(), false);
    g.begin();
    t += 60_000;
    assert.equal(g.active(), true);           // a long drag stays guarded
    g.end();
    assert.equal(g.active(), true);           // the click that follows the release is still ignored
    t += CLICK_GUARD_MS - 1;
    assert.equal(g.active(), true);
    t += 2;
    assert.equal(g.active(), false);          // and ordinary clicks work again afterwards
  });
  test("a press on the grip without moving also ends and is guarded briefly", () => {
    let t = 0;
    const g = createClickGuard(() => t);
    g.begin();
    g.end();
    assert.equal(g.active(), true);
    t = CLICK_GUARD_MS + 1;
    assert.equal(g.active(), false);
  });
});

describe("HoverStore: one hover and one tooltip for the whole list", () => {
  test("entering a row replaces the previous one", () => {
    const s = new HoverStore();
    s.enter("a");
    s.enter("b");
    assert.equal(s.isHovered("a"), false);
    assert.equal(s.isHovered("b"), true);
  });
  test("leaving only clears the row that is leaving", () => {
    const s = new HoverStore();
    s.enter("a");
    s.enter("b");
    s.leave("a");                              // a late hover-out from the old row
    assert.equal(s.isHovered("b"), true);
    s.leave("b");
    assert.equal(s.isHovered("b"), false);
  });
  test("only one tooltip exists; showing a new one removes the old", () => {
    const s = new HoverStore();
    s.showTip("a", "置顶");
    s.showTip("b", "隐藏项目");
    assert.equal(s.tipFor("a"), null);
    assert.equal(s.tipFor("b"), "隐藏项目");
  });
  test("a stuck tooltip cannot outlive the next hover elsewhere", () => {
    const s = new HoverStore();
    s.showTip("a", "置顶");                    // hover-out for a never arrives
    s.enter("b");
    assert.equal(s.tipFor("a"), null);
  });
  test("hiding a tip only affects its own row", () => {
    const s = new HoverStore();
    s.showTip("a", "置顶");
    s.showTip("b", null);
    assert.equal(s.tipFor("a"), "置顶");
    s.showTip("a", null);
    assert.equal(s.tipFor("a"), null);
  });
  test("clear (on scroll) removes hover and tooltip", () => {
    const s = new HoverStore();
    s.showTip("a", "置顶");
    s.clear();
    assert.equal(s.isHovered("a"), false);
    assert.equal(s.tipFor("a"), null);
  });
  test("subscribers hear about changes, but not about no-ops", () => {
    const s = new HoverStore();
    let calls = 0;
    const stop = s.subscribe(() => calls++);
    s.enter("a");
    s.enter("a");                              // no change
    s.leave("zzz");                            // not hovered
    s.clear();
    s.clear();                                 // already clear
    assert.equal(calls, 2);
    stop();
    s.enter("b");
    assert.equal(calls, 2);
  });
  test("the same session under a different zone key is a different row", () => {
    const s = new HoverStore();
    s.showTip("s:normal:x", "置顶");           // the user clicked pin: the row now lives in the pinned zone
    assert.equal(s.tipFor("s:pinned:x"), null);
  });
});

import { ORG_DEFAULTS, hasOrganization, pickOrg, planMigration } from "../client/model/organization.ts";
import { TOUCH_ROW, TOUCH_TOOL } from "../client/model/appearance.ts";
import { makeCompare } from "../client/model/model.ts";

describe("organization migration (device -> host, once)", () => {
  const withData = { ...ORG_DEFAULTS, pinnedSessions: ["a"], archived: ["b"] };

  test("a fresh start is not an arrangement", () => {
    assert.equal(hasOrganization({}), false);
    assert.equal(hasOrganization(ORG_DEFAULTS), false);
  });
  test("anything pinned, hidden, re-sorted or re-ordered counts", () => {
    for (const change of [
      { pinnedSessions: ["x"] }, { archived: ["x"] }, { pinnedProjects: ["x"] }, { hiddenProjects: ["x"] },
      { projectSort: "name" }, { projectSessionSort: "manual" }, { hiddenSessionSort: "name" }, { projectOrder: ["x"] }, { pinnedOrder: ["x"] },
    ]) {
      assert.equal(hasOrganization({ ...ORG_DEFAULTS, ...change }), true, JSON.stringify(change));
    }
  });
  test("copies the device's arrangement to an empty host and marks it", () => {
    const m = planMigration(withData, { ...ORG_DEFAULTS, migrated: false });
    assert.equal(m.action, "copy");
    if (m.action === "copy") {
      assert.deepEqual(m.values.pinnedSessions, ["a"]);
      assert.deepEqual(m.values.archived, ["b"]);
    }
  });
  test("never overwrites an arrangement the host already has; only marks it done", () => {
    assert.deepEqual(planMigration(withData, { ...ORG_DEFAULTS, pinnedSessions: ["other"], migrated: false }), { action: "mark" });
  });
  test("once marked, nothing happens, even if the device still has old data", () => {
    assert.deepEqual(planMigration(withData, { ...ORG_DEFAULTS, migrated: true }), { action: "none" });
  });
  test("two empty sides: do nothing and do not mark, so a device with data can still migrate later", () => {
    assert.deepEqual(planMigration({}, { ...ORG_DEFAULTS, migrated: false }), { action: "none" });
  });
  test("pickOrg takes only the organization fields and fills gaps with defaults", () => {
    const picked = pickOrg({ ...withData, zoneSize: 20, collapsed: ["x"] } as never);
    assert.equal("zoneSize" in picked, false);
    assert.equal("collapsed" in picked, false);
    assert.deepEqual(pickOrg({}), ORG_DEFAULTS);
  });
  test("the copy is independent of the source", () => {
    const m = planMigration(withData, { ...ORG_DEFAULTS, migrated: false });
    if (m.action === "copy") assert.notEqual(m.values, withData);
  });
});

describe("touch sizing and collator fallback", () => {
  test("on touch a row is never shorter than a finger-sized row; otherwise unchanged", () => {
    const s = { size: 12, color: "#000", gap: 0 };
    assert.equal(rowHeight(s, true), TOUCH_ROW);
    assert.equal(rowHeight(s), 22);
    assert.ok(TOUCH_TOOL >= 26 && TOUCH_TOOL < TOUCH_ROW);
  });
  test("a bigger gap still wins over the touch minimum", () => {
    assert.ok(rowHeight({ size: 12, color: "#000", gap: 20 }, true) > TOUCH_ROW);
  });
  test("when Intl.Collator is unavailable the order falls back to plain comparison", () => {
    const cmp = makeCompare(() => { throw new Error("no Intl"); });
    assert.equal(cmp("a", "b") < 0, true);
    assert.equal(cmp("b", "a") > 0, true);
    assert.equal(cmp("a", "a"), 0);
  });
  test("the normal collator still sorts numbers naturally", () => {
    const cmp = makeCompare();
    assert.ok(cmp("报告 2", "报告 10") < 0);
  });
});
