import { NO_PROJECT, OTHER } from "./model.ts";
import type { CodexProject } from "../../shared/codex-projects.ts";

export interface WorkspaceInfo {
  projectName: string;
  projectRoot: string;
  directory?: string | null;
  name?: string;
  kind?: string;
  metadata?: Record<string, unknown> | null;
}

export interface ResolveInput {
  labels?: Readonly<Record<string, string>> | null;
  cwd?: string | null;
  workspace?: WorkspaceInfo | null;
  /** Where projectless sessions are started; anything that ran there belongs to no project. */
  scratch?: string | null;
}

export interface Registry {
  names: ReadonlyMap<string, string>;
  roots: readonly { path: string; name: string }[];
}

export const EMPTY_REGISTRY: Registry = { names: new Map(), roots: [] };

/** `PT-002`, `pt_002` and `pt 002` are the same project. */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[\s_-]+/g, "");
}

function trimPath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function baseName(path: string): string {
  const parts = trimPath(path).split("/");
  return parts[parts.length - 1] ?? "";
}

function labelGroup(labels: ResolveInput["labels"]): string {
  return labels?.codexGroup || labels?.codexProject || "";
}

/** Projects known from explicit labels: each label value is a canonical name, its sessions' working directories are its roots. */
export function buildRegistry(inputs: readonly ResolveInput[], known: readonly CodexProject[] = []): Registry {
  const names = new Map<string, string>();
  const roots = new Map<string, string>();
  for (const project of known) {
    const key = normalizeName(project.name);
    if (!key) continue;
    if (!names.has(key)) names.set(key, project.name);
    for (const root of project.roots) {
      const path = trimPath(root);
      if (path && !roots.has(path)) roots.set(path, names.get(key) as string);
    }
  }
  for (const input of inputs) {
    const group = labelGroup(input.labels);
    if (!group) continue;
    const key = normalizeName(group);
    if (!names.has(key)) names.set(key, group);
    const cwd = input.cwd ? trimPath(input.cwd) : "";
    if (cwd && !roots.has(cwd)) roots.set(cwd, names.get(key) as string);
  }
  return { names, roots: [...roots].map(([path, name]) => ({ path, name })) };
}

export function isUnder(path: string, root: string): boolean {
  const p = trimPath(path);
  const r = trimPath(root);
  return p === r || p.startsWith(r + "/");
}

function underRoot(path: string, registry: Registry): string | null {
  const target = trimPath(path);
  let best: { path: string; name: string } | null = null;
  for (const root of registry.roots) {
    if (target === root.path || target.startsWith(root.path + "/")) {
      if (!best || root.path.length > best.path.length) best = root;
    }
  }
  return best ? best.name : null;
}

function byName(name: string, registry: Registry): string | null {
  const key = normalizeName(name);
  return key ? (registry.names.get(key) ?? null) : null;
}

/**
 * Where a session belongs, in priority order: its own label, the project of the Paseo workspace it
 * lives in, its working directory, then the directory's name. A workspace whose project the
 * registry does not know keeps the Paseo project name.
 */
export function resolveGroup(input: ResolveInput, registry: Registry): string {
  const labeled = labelGroup(input.labels);
  if (labeled) return labeled;

  if (input.scratch) {
    const dirs = [input.cwd, input.workspace?.directory].filter((d): d is string => Boolean(d));
    if (dirs.some((d) => isUnder(d, input.scratch as string))) return NO_PROJECT;
  }

  const ws = input.workspace;
  if (ws) {
    const known =
      (ws.projectName ? byName(ws.projectName, registry) : null) ??
      (ws.projectRoot ? (underRoot(ws.projectRoot, registry) ?? byName(baseName(ws.projectRoot), registry)) : null);
    if (known) return known;
  }

  if (input.cwd) {
    const known = underRoot(input.cwd, registry) ?? byName(baseName(input.cwd), registry);
    if (known) return known;
  }

  return ws?.projectName?.trim() || OTHER;
}
