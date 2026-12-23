import { spawnProcess, type PluginServerContext } from "@getpaseo/plugin/server";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { verifyPendingReviews, type ReviewVerifyItem, type ReviewVerifyResult } from "../shared/review-verify.ts";
import { findPaseo, runTool } from "./agent-rename.ts";

const ROOT_CACHE_TTL_MS = 60_000;
const STATUS_CACHE_TTL_MS = 4_000;
const GIT_TIMEOUT_MS = 5_000;

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr?: string;
}

export type RunGit = (args: string[], timeoutMs?: number) => Promise<GitResult>;

export interface ReviewVerifyDeps {
  runGit?: RunGit;
  resolvePath?: (filePath: string) => string;
  now?: () => number;
  rootTtlMs?: number;
  statusTtlMs?: number;
  clearLabels?: (agentId: string) => Promise<boolean>;
}

/**
 * Parses `git status --porcelain -z --untracked-files=all` output into repo-relative dirty paths.
 * Using `-z` avoids octal escaping for non-ASCII / CJK filenames and splits entries cleanly on NUL.
 */
export function parsePorcelainZ(stdout: string): Set<string> {
  const dirty = new Set<string>();
  const parts = stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry || entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const filePath = entry.slice(3).replace(/\\/g, "/").replace(/\/+$/, "");
    if (filePath) dirty.add(filePath);
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const orig = parts[i + 1];
      if (orig) {
        const normalizedOrig = orig.replace(/\\/g, "/").replace(/\/+$/, "");
        if (normalizedOrig) dirty.add(normalizedOrig);
        i++;
      }
    }
  }
  return dirty;
}

function defaultResolvePath(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    try {
      const parent = realpathSync(dirname(filePath));
      return join(parent, basename(filePath));
    } catch {
      return resolve(filePath);
    }
  }
}

function defaultRunGit(args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<GitResult> {
  return new Promise((resolveResult) => {
    let stdout = "";
    let stderr = "";
    const child = spawnProcess("git", args, { stdio: "pipe", env: process.env });
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore kill race
      }
      resolveResult({ ok: false, stdout: "", stderr: "git timeout" });
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolveResult({ ok: false, stdout: "", stderr: err instanceof Error ? err.message : String(err) });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolveResult({ ok: code === 0, stdout, stderr });
    });
  });
}

async function defaultClearLabels(agentId: string): Promise<boolean> {
  const paseo = findPaseo(homedir(), process.env.PATH ?? "", { exists: (p) => existsSync(p) });
  if (!paseo) return false;
  const res = await runTool(paseo, ["agent", "update", agentId, "--label", "review_status=", "--label", "review_files="]);
  return res.ok;
}

function isRelDirty(rel: string, dirty: ReadonlySet<string>): boolean {
  if (dirty.has(rel)) return true;
  for (const d of dirty) {
    if (d.startsWith(`${rel}/`) || rel.startsWith(`${d}/`)) return true;
  }
  return false;
}

export function createReviewVerifier(deps: ReviewVerifyDeps = {}) {
  const runGit = deps.runGit ?? defaultRunGit;
  const resolvePath = deps.resolvePath ?? defaultResolvePath;
  const now = deps.now ?? (() => Date.now());
  const rootTtlMs = deps.rootTtlMs ?? ROOT_CACHE_TTL_MS;
  const statusTtlMs = deps.statusTtlMs ?? STATUS_CACHE_TTL_MS;
  const clearLabels = deps.clearLabels ?? defaultClearLabels;

  const rootCache = new Map<string, { root: string | null; at: number }>();
  const statusCache = new Map<string, { dirty: Set<string>; at: number }>();

  async function resolveRepoRoot(dir: string): Promise<string | null> {
    const t = now();
    const cached = rootCache.get(dir);
    if (cached && t - cached.at < rootTtlMs) return cached.root;

    const res = await runGit(["-C", dir, "rev-parse", "--show-toplevel"]);
    const root = res.ok && res.stdout.trim() ? resolvePath(res.stdout.trim()) : null;
    rootCache.set(dir, { root, at: now() });
    return root;
  }

  async function getDirtyPaths(repoRoot: string): Promise<Set<string> | null> {
    const t = now();
    const cached = statusCache.get(repoRoot);
    if (cached && t - cached.at < statusTtlMs) return cached.dirty;

    const res = await runGit(["-C", repoRoot, "status", "--porcelain", "-z", "--untracked-files=all"]);
    if (!res.ok) return null;
    const dirty = parsePorcelainZ(res.stdout);
    statusCache.set(repoRoot, { dirty, at: now() });
    return dirty;
  }

  async function verify(items: readonly ReviewVerifyItem[], clearCleanLabels = false): Promise<ReviewVerifyResult[]> {
    if (items.length === 0) return [];

    // 1. Collect unique parent directories and resolve git repo roots.
    const uniqueDirs = new Set<string>();
    for (const item of items) {
      for (const file of item.files) {
        const trimmed = file.trim();
        if (trimmed) uniqueDirs.add(dirname(trimmed));
      }
    }
    const dirToRoot = new Map<string, string | null>();
    await Promise.all(
      [...uniqueDirs].map(async (dir) => {
        dirToRoot.set(dir, await resolveRepoRoot(dir));
      }),
    );

    // 2. Run `git status` once per unique repo root (backed by TTL cache).
    const uniqueRoots = new Set<string>();
    for (const root of dirToRoot.values()) if (root) uniqueRoots.add(root);
    const rootToDirty = new Map<string, Set<string> | null>();
    await Promise.all(
      [...uniqueRoots].map(async (root) => {
        rootToDirty.set(root, await getDirtyPaths(root));
      }),
    );

    // 3. Evaluate each agent's review_files against its repo(s).
    const results: ReviewVerifyResult[] = [];
    for (const item of items) {
      const files = item.files.map((f) => f.trim()).filter(Boolean);
      if (files.length === 0) {
        results.push({ agentId: item.agentId, allClean: false, dirtyFiles: [] });
        continue;
      }
      const dirtyFiles: string[] = [];
      for (const file of files) {
        const root = dirToRoot.get(dirname(file)) ?? null;
        if (!root) {
          dirtyFiles.push(file);
          continue;
        }
        const dirty = rootToDirty.get(root) ?? null;
        if (!dirty) {
          dirtyFiles.push(file);
          continue;
        }
        const resolvedFile = resolvePath(file);
        const rel = relative(root, resolvedFile).replace(/\\/g, "/");
        if (!rel || rel.startsWith("..") || isRelDirty(rel, dirty)) {
          dirtyFiles.push(file);
        }
      }
      const allClean = dirtyFiles.length === 0;
      let labelsCleared: boolean | undefined;
      if (allClean && clearCleanLabels) {
        try {
          labelsCleared = await clearLabels(item.agentId);
        } catch {
          labelsCleared = false;
        }
      }
      results.push({
        agentId: item.agentId,
        allClean,
        dirtyFiles,
        ...(labelsCleared !== undefined ? { labelsCleared } : {}),
      });
    }
    return results;
  }

  return { verify };
}

export function registerReviewVerify(server: PluginServerContext, deps: ReviewVerifyDeps = {}) {
  const verifier = createReviewVerifier(deps);
  server.handle(verifyPendingReviews, async ({ items, clearCleanLabels }) => {
    const results = await verifier.verify(items, Boolean(clearCleanLabels));
    return { results };
  });
  return () => {};
}
