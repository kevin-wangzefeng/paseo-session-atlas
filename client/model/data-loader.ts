import type { PluginClientContext } from "@getpaseo/plugin/client";
import { codexProjects, type CodexProject } from "../../shared/codex-projects.ts";
import { scratchInfo } from "../../shared/scratch.ts";
import type { AgentLike } from "./model.ts";
import type { WorkspaceInfo } from "./resolve.ts";
import type { SessionData } from "./session-data.ts";

/** The most the host accepts per page; more sessions than this are read page after page. */
const PAGE = 200;

/** The parts of the data that hardly ever change, so a reload does not have to fetch them again. */
export interface Statics {
  known: CodexProject[];
  scratch: string;
}

export interface PaseoDataClient {
  workspaces: {
    list(input: Record<string, never>): Promise<{
      entries: Array<{
        id: string;
        projectDisplayName: string | null;
        projectRootPath: string | null;
        workspaceDirectory?: string | null;
        name: string;
        workspaceKind?: string;
        metadata?: Record<string, unknown> | null;
      }>;
    }>;
  };
  agents: {
    list(input: {
      filter: { includeArchived: boolean; excludeSubagents: boolean };
      sort: Array<{ key: "updated_at"; direction: "desc" }>;
      page: { limit: number; cursor?: string };
      signal: AbortSignal;
    }): Promise<{
      entries: Array<{ agent: AgentLike }>;
      pageInfo: { hasMore: boolean; nextCursor?: string | null };
    }>;
  };
}

export interface LoadOptions {
  statics?: Statics | null;
  /** Called with the active sessions as soon as they, the workspaces and the statics are in, before the full list. */
  onPartial?: (data: SessionData) => void;
  onTiming?: (step: string, ms: number) => void;
}

/** A trivial request to the plugin's own server side: how long one round trip takes when there is nothing to compute. */
export async function pingHost(client: Pick<PluginClientContext, "rpc">): Promise<number> {
  const started = Date.now();
  await client.rpc(scratchInfo, {}).catch(() => undefined);
  return Date.now() - started;
}

/** Workspace id to its Paseo project; an unreadable list only costs the workspace-based hint. */
async function loadWorkspaces(paseo: PaseoDataClient): Promise<[string, WorkspaceInfo][]> {
  try {
    const result = await paseo.workspaces.list({});
    return result.entries.map((w): [string, WorkspaceInfo] => [
      w.id,
      {
        projectName: w.projectDisplayName ?? "",
        projectRoot: w.projectRootPath ?? "",
        directory: w.workspaceDirectory ?? null,
        name: w.name,
        kind: w.workspaceKind,
        metadata: (w.metadata ?? null) as Record<string, unknown> | null,
      },
    ]);
  } catch {
    return [];
  }
}

async function loadStatics(client: Pick<PluginClientContext, "rpc">): Promise<Statics> {
  const [known, scratch] = await Promise.all([
    client.rpc(codexProjects, {}).then((r) => r.projects, (): CodexProject[] => []),
    client.rpc(scratchInfo, {}).then((r) => r.path, () => ""),
  ]);
  return { known, scratch };
}

async function listAgents(paseo: PaseoDataClient, includeArchived: boolean, signal: AbortSignal): Promise<AgentLike[]> {
  const agents: AgentLike[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const page = await paseo.agents.list({
      filter: { includeArchived, excludeSubagents: true },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: PAGE, ...(cursor ? { cursor } : {}) },
      signal,
    });
    for (const { agent } of page.entries) agents.push(agent);
    cursor = page.pageInfo.hasMore ? (page.pageInfo.nextCursor ?? undefined) : undefined;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return agents;
}

/**
 * Everything is requested at once, so the wait is one round trip and not five. The active sessions
 * are small and usually arrive first; they are handed over early so something can be drawn.
 */
export async function loadSessionDataWith(
  client: Pick<PluginClientContext, "rpc">,
  paseo: PaseoDataClient,
  signal: AbortSignal,
  options: LoadOptions = {},
): Promise<SessionData | null> {
  const timed = async <T>(step: string, work: Promise<T>): Promise<T> => {
    const started = Date.now();
    const result = await work;
    options.onTiming?.(step, Date.now() - started);
    return result;
  };
  const active = timed("活动会话", listAgents(paseo, false, signal));
  const everything = timed("全部会话", listAgents(paseo, true, signal));
  const workspaces = timed("workspace", loadWorkspaces(paseo));
  const statics = options.statics ? Promise.resolve(options.statics) : timed("项目清单", loadStatics(client));

  let finished = false;
  const early = Promise.all([active, workspaces, statics])
    .then(([agents, ws, st]) => {
      if (!finished && !signal.aborted) options.onPartial?.({ agents, workspaces: ws, known: st.known, scratch: st.scratch });
    })
    .catch(() => undefined);

  const [agents, ws, st] = await Promise.all([everything, workspaces, statics]);
  finished = true;
  await early;
  return signal.aborted ? null : { agents, workspaces: ws, known: st.known, scratch: st.scratch };
}
