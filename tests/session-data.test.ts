import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dataSignature, decodeCache, encodeCache, resolveSessions, type SessionData } from "../client/model/session-data.ts";
import { EMPTY_RULES } from "../client/model/rules.ts";

const data = (over: Partial<SessionData> = {}): SessionData => ({
  agents: [
    { id: "a", title: "甲", labels: { codexGroup: "P", codexLastActive: "1700", other: "x" }, status: "idle", archivedAt: null, updatedAt: "t1", workspaceId: "w1", cwd: "/p", provider: "codex", persistence: { sessionId: "s1" } },
    { id: "b", title: "乙", labels: {}, status: "closed", archivedAt: "t0", updatedAt: "t2", workspaceId: "w1", cwd: "/p/sub", provider: "claude" },
  ],
  workspaces: [["w1", { projectName: "P", projectRoot: "/p", directory: "/p", name: "P" }]],
  known: [{ name: "P", roots: ["/p"] }],
  scratch: "/s",
  ...over,
});

describe("cache", () => {
  test("round-trips what the sidebar needs", () => {
    const back = decodeCache(encodeCache("h1", data()), "h1");
    assert.ok(back);
    assert.equal(back.agents.length, 2);
    assert.equal(back.agents[0].persistence?.sessionId, "s1");
    assert.equal(back.scratch, "/s");
    assert.deepEqual(resolveSessions(back, EMPTY_RULES).map((s) => [s.id, s.group]), [["a", "P"], ["b", "P"]]);
  });
  test("keeps only the labels it uses, so the saved copy stays small", () => {
    const withReview = data();
    withReview.agents[0] = {
      ...withReview.agents[0],
      labels: {
        ...withReview.agents[0].labels,
        review_status: "pending",
        review_files: "/repo/a.md,/repo/b.md",
      },
    };
    const back = decodeCache(encodeCache("h1", withReview), "h1");
    assert.deepEqual(Object.keys(back?.agents[0].labels ?? {}).sort(), [
      "codexGroup",
      "codexLastActive",
      "review_files",
      "review_status",
    ]);
    assert.equal(back?.agents[0].labels?.review_status, "pending");
    assert.equal(back?.agents[0].labels?.review_files, "/repo/a.md,/repo/b.md");
  });
  test("a copy from another host, an old format or garbage is ignored", () => {
    const text = encodeCache("h1", data());
    assert.equal(decodeCache(text, "h2"), null);
    assert.equal(decodeCache(text.replace('"v":1', '"v":0'), "h1"), null);
    assert.equal(decodeCache("{oops", "h1"), null);
    assert.equal(decodeCache("", "h1"), null);
    assert.equal(decodeCache(JSON.stringify({ v: 1, host: "h1", agents: 5 }), "h1"), null);
  });
});

describe("dataSignature", () => {
  test("is stable for equal data and changes when something on screen changes", () => {
    assert.equal(dataSignature(data()), dataSignature(data()));
    const renamed = data();
    renamed.agents[0] = { ...renamed.agents[0], title: "新" };
    assert.notEqual(dataSignature(data()), dataSignature(renamed));
    const moved = data({ scratch: "/other" });
    assert.notEqual(dataSignature(data()), dataSignature(moved));
    const fewer = data();
    fewer.agents = fewer.agents.slice(0, 1);
    assert.notEqual(dataSignature(data()), dataSignature(fewer));
    const pending = data();
    pending.agents[0] = {
      ...pending.agents[0],
      labels: { ...pending.agents[0].labels, review_status: "pending", review_files: "/repo/a.md" },
    };
    assert.notEqual(dataSignature(data()), dataSignature(pending));
    const pendingMore = data();
    pendingMore.agents[0] = {
      ...pendingMore.agents[0],
      labels: { ...pendingMore.agents[0].labels, review_status: "pending", review_files: "/repo/a.md,/repo/b.md" },
    };
    assert.notEqual(dataSignature(pending), dataSignature(pendingMore));
  });
});

import { applyAgentTitleUpdate, knownTitles, resolveLiveTitle, updateChangesList } from "../client/model/session-data.ts";

describe("updateChangesList", () => {
  const known = knownTitles(data());
  test("a new title or an unknown session changes the list", () => {
    assert.equal(updateChangesList(known, { kind: "upsert", agent: { id: "a", title: "改名了" } }), true);
    assert.equal(updateChangesList(known, { kind: "upsert", agent: { id: "zzz", title: "新" } }), true);
  });
  test("a status-only update with the same title does not", () => {
    assert.equal(updateChangesList(known, { kind: "upsert", agent: { id: "a", title: "甲" } }), false);
  });
  test("removals and unknown kinds are ignored; a missing title counts as empty", () => {
    assert.equal(updateChangesList(known, { kind: "remove", agentId: "a" }), false);
    assert.equal(updateChangesList(known, { kind: "other" }), false);
    assert.equal(updateChangesList(new Map([["a", ""]]), { kind: "upsert", agent: { id: "a", title: null } }), false);
  });
});

describe("applyAgentTitleUpdate", () => {
  test("patches an existing session title in place without mutating the previous snapshot", () => {
    const before = data();
    const res = applyAgentTitleUpdate(before, { kind: "upsert", agent: { id: "a", title: "自动重命名后的标题" } });
    assert.equal(res.changed, true);
    assert.equal(res.needsRefresh, false);
    assert.equal(res.data.agents[0].title, "自动重命名后的标题");
    assert.equal(res.data.agents[1].title, "乙");
    assert.equal(before.agents[0].title, "甲");
    assert.notEqual(dataSignature(before), dataSignature(res.data));
  });
  test("requests a refresh for an unseen session or when data is not loaded yet", () => {
    const res = applyAgentTitleUpdate(data(), { kind: "upsert", agent: { id: "new-id", title: "新会话" } });
    assert.equal(res.changed, false);
    assert.equal(res.needsRefresh, true);
    const empty = applyAgentTitleUpdate(null, { kind: "upsert", agent: { id: "a", title: "甲" } });
    assert.equal(empty.changed, false);
    assert.equal(empty.needsRefresh, true);
  });
  test("ignores unchanged titles, removals, and unknown event kinds", () => {
    const before = data();
    assert.deepEqual(applyAgentTitleUpdate(before, { kind: "upsert", agent: { id: "a", title: "甲" } }), { changed: false, data: before, needsRefresh: false });
    assert.deepEqual(applyAgentTitleUpdate(before, { kind: "remove", agentId: "a" }), { changed: false, data: before, needsRefresh: false });
    assert.deepEqual(applyAgentTitleUpdate(before, { kind: "other" }), { changed: false, data: before, needsRefresh: false });
  });

  test("patches live activity timestamps and unarchive state immediately so reactivated sessions move into Recent Active", () => {
    const before = data();
    const res = applyAgentTitleUpdate(before, {
      kind: "upsert",
      agent: { id: "a", title: "甲", lastUserMessageAt: "2026-12-19T16:00:00Z", archivedAt: null, status: "running" },
    });
    assert.equal(res.changed, true);
    assert.equal(res.needsRefresh, false);
    assert.equal(res.data?.agents[0].lastUserMessageAt, "2026-12-19T16:00:00Z");
    assert.equal(res.data?.agents[0].archivedAt, null);
    assert.equal(res.data?.agents[0].status, "running");
  });

  test("patches live review labels in place for instant badge updates and clears them when removed", () => {
    const before = data();
    const setRes = applyAgentTitleUpdate(before, {
      kind: "upsert",
      agent: {
        id: "a",
        labels: { ...before.agents[0].labels, review_status: "pending", review_files: "/repo/a.md" },
      },
    });
    assert.equal(setRes.changed, true);
    assert.equal(setRes.data.agents[0].labels?.review_status, "pending");
    assert.equal(setRes.data.agents[0].labels?.review_files, "/repo/a.md");
    assert.equal(before.agents[0].labels?.review_status, undefined);

    const noopRes = applyAgentTitleUpdate(setRes.data, {
      kind: "upsert",
      agent: {
        id: "a",
        labels: { ...setRes.data.agents[0].labels },
      },
    });
    assert.equal(noopRes.changed, false);

    const clearRes = applyAgentTitleUpdate(setRes.data, {
      kind: "upsert",
      agent: {
        id: "a",
        labels: { codexGroup: "P", codexLastActive: "1700", other: "x" },
      },
    });
    assert.equal(clearRes.changed, true);
    assert.equal(clearRes.data.agents[0].labels?.review_status, undefined);
  });
});

describe("resolveLiveTitle", () => {
  test("prefers non-empty live title and falls back when blank or null", () => {
    assert.equal(resolveLiveTitle("  实时标题  ", "旧标题"), "实时标题");
    assert.equal(resolveLiveTitle("", "旧标题"), "旧标题");
    assert.equal(resolveLiveTitle("   ", "旧标题"), "旧标题");
    assert.equal(resolveLiveTitle(null, "旧标题"), "旧标题");
    assert.equal(resolveLiveTitle(undefined, "旧标题"), "旧标题");
  });
});
