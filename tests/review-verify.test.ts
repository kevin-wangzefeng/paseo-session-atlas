import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatReviewFile, formatReviewFiles, pendingReviewEqual } from "../client/model/model.ts";
import { createReviewVerifier, parsePorcelainZ, registerReviewVerify, type GitResult } from "../server/review-verify.ts";
import { verifyPendingReviews } from "../shared/review-verify.ts";

describe("formatReviewFile / pendingReviewEqual", () => {
  test("folds home prefix and long paths while keeping repo/file tail readable", () => {
    assert.equal(formatReviewFile("/Users/kevin/a.md"), "~/a.md");
    assert.equal(formatReviewFile("/Users/kevin/docs/notes/a.md"), "~/docs/notes/a.md");
    assert.equal(
      formatReviewFile("/Users/kevin/Documents/github/kevin-brain/activities/note.md"),
      "…/kevin-brain/activities/note.md",
    );
    assert.equal(
      formatReviewFile("/Volumes/workspace/code_work/kevin-skill/skills/writing/SKILL.md"),
      "…/skills/writing/SKILL.md",
    );
    assert.deepEqual(formatReviewFiles(["/Users/kevin/a.md", "/tmp/x/b.md"]), ["~/a.md", "/tmp/x/b.md"]);
  });

  test("pendingReviewEqual compares undefined and file arrays accurately", () => {
    assert.equal(pendingReviewEqual(undefined, undefined), true);
    assert.equal(pendingReviewEqual({ files: ["/a"] }, undefined), false);
    assert.equal(pendingReviewEqual({ files: ["/a", "/b"] }, { files: ["/a", "/b"] }), true);
    assert.equal(pendingReviewEqual({ files: ["/a"] }, { files: ["/b"] }), false);
  });
});

describe("parsePorcelainZ", () => {
  test("parses modified, untracked, CJK filenames, and renames", () => {
    const raw = [
      " M activities/周报-2026.md",
      "?? notes/new file.md",
      "R  skills/new.md",
      "skills/old.md",
      "",
    ].join("\0");
    const dirty = parsePorcelainZ(raw);
    assert.equal(dirty.has("activities/周报-2026.md"), true);
    assert.equal(dirty.has("notes/new file.md"), true);
    assert.equal(dirty.has("skills/new.md"), true);
    assert.equal(dirty.has("skills/old.md"), true);
    assert.equal(dirty.size, 4);
  });

  test("empty output yields empty set", () => {
    assert.equal(parsePorcelainZ("").size, 0);
  });
});

describe("createReviewVerifier", () => {
  test("groups multi-repo files, runs one git status per repo, caches within TTL, and clears labels when all clean", async () => {
    let clock = 10_000;
    const gitCalls: string[][] = [];
    const cleared: string[] = [];

    let brainStatus = " M activities/a.md\0";
    let skillStatus = "";

    const runGit = async (args: string[]): Promise<GitResult> => {
      gitCalls.push(args);
      if (args[2] === "rev-parse") {
        const dir = args[1];
        if (dir.startsWith("/repos/kevin-brain")) return { ok: true, stdout: "/repos/kevin-brain\n" };
        if (dir.startsWith("/repos/kevin-skill")) return { ok: true, stdout: "/repos/kevin-skill\n" };
        return { ok: false, stdout: "" };
      }
      if (args[2] === "status") {
        if (args[1] === "/repos/kevin-brain") return { ok: true, stdout: brainStatus };
        if (args[1] === "/repos/kevin-skill") return { ok: true, stdout: skillStatus };
      }
      return { ok: false, stdout: "" };
    };

    const verifier = createReviewVerifier({
      runGit,
      resolvePath: (p) => p,
      now: () => clock,
      statusTtlMs: 4000,
      clearLabels: async (id) => {
        cleared.push(id);
        return true;
      },
    });

    // Session 1 spans two repos (one dirty, one clean); Session 2 has only clean files in kevin-skill
    const first = await verifier.verify(
      [
        { agentId: "ag1", files: ["/repos/kevin-brain/activities/a.md", "/repos/kevin-skill/b.md"] },
        { agentId: "ag2", files: ["/repos/kevin-skill/c.md"] },
      ],
      true,
    );

    assert.deepEqual(first, [
      { agentId: "ag1", allClean: false, dirtyFiles: ["/repos/kevin-brain/activities/a.md"] },
      { agentId: "ag2", allClean: true, dirtyFiles: [], labelsCleared: true },
    ]);
    assert.deepEqual(cleared, ["ag2"]);
    // Only 2 status calls (one per repo) despite 3 files across 2 sessions
    assert.equal(gitCalls.filter((c) => c[2] === "status").length, 2);

    // Within 4s TTL: cached status is reused (no new git calls)
    brainStatus = "";
    clock += 2000;
    const withinTtl = await verifier.verify([{ agentId: "ag1", files: ["/repos/kevin-brain/activities/a.md"] }], true);
    assert.equal(withinTtl[0].allClean, false);
    assert.equal(gitCalls.filter((c) => c[2] === "status").length, 2);

    // After 4s TTL: status refreshes, ag1 is now clean and labels are cleared
    clock += 3000;
    const afterTtl = await verifier.verify([{ agentId: "ag1", files: ["/repos/kevin-brain/activities/a.md"] }], true);
    assert.deepEqual(afterTtl, [{ agentId: "ag1", allClean: true, dirtyFiles: [], labelsCleared: true }]);
    assert.deepEqual(cleared, ["ag2", "ag1"]);
    assert.equal(gitCalls.filter((c) => c[2] === "status").length, 3);
  });

  test("fail-safe: non-git dirs, git errors, and empty file lists never mark allClean", async () => {
    const verifier = createReviewVerifier({
      runGit: async (args) => {
        if (args[2] === "rev-parse" && args[1] === "/broken") return { ok: true, stdout: "/broken\n" };
        return { ok: false, stdout: "" };
      },
      resolvePath: (p) => p,
    });

    const res = await verifier.verify([
      { agentId: "non-git", files: ["/tmp/plain/file.md"] },
      { agentId: "git-fail", files: ["/broken/file.md"] },
      { agentId: "empty", files: [] },
    ]);
    assert.deepEqual(res, [
      { agentId: "non-git", allClean: false, dirtyFiles: ["/tmp/plain/file.md"] },
      { agentId: "git-fail", allClean: false, dirtyFiles: ["/broken/file.md"] },
      { agentId: "empty", allClean: false, dirtyFiles: [] },
    ]);
  });
});

describe("registerReviewVerify", () => {
  test("registers review.verify RPC handler and returns verification results", async () => {
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const server = {
      handle: (contract: { name: string }, handler: (input: unknown) => Promise<unknown>) => {
        handlers.set(contract.name, handler);
      },
    } as never;

    registerReviewVerify(server, {
      runGit: async (args) => {
        if (args[2] === "rev-parse") return { ok: true, stdout: "/repo\n" };
        return { ok: true, stdout: "" };
      },
      resolvePath: (p) => p,
    });

    const handler = handlers.get(verifyPendingReviews.name);
    assert.ok(handler, "review.verify handler should be registered");
    const output = await handler({ items: [{ agentId: "a1", files: ["/repo/a.md"] }], clearCleanLabels: false });
    assert.deepEqual(output, { results: [{ agentId: "a1", allClean: true, dirtyFiles: [] }] });
  });
});
