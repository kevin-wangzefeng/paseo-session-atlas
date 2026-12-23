import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSidebarHost } from "../client/model/sidebar-host.ts";
import { loadSessionDataWith } from "../client/model/data-loader.ts";
import { resolveSessions } from "../client/model/session-data.ts";
import { EMPTY_RULES } from "../client/model/rules.ts";
import { OTHER } from "../client/model/model.ts";

const first = { serverId: "host-a", status: "online" };
const second = { serverId: "host-b", status: "online" };

test("sidebar follows the plugin daemon irrespective of app host order", () => {
  for (const hosts of [[first, second], [second, first]]) {
    assert.equal(resolveSidebarHost(hosts, second), second);
    assert.equal(resolveSidebarHost(hosts, first), first);
  }
});

test("a projectless workspace does not break the rest of the sidebar", async () => {
  const data = await loadSessionDataWith(
    { rpc: async () => { throw Error("unexpected RPC"); } },
    {
      agents: { list: async () => ({
        entries: ["one", "two"].map(id => ({ agent: { id, workspaceId: id } })),
        pageInfo: { hasMore: false, nextCursor: null },
      }) },
      workspaces: { list: async () => ({ entries: [
        { id: "one", name: "Standalone", projectDisplayName: null, projectRootPath: null },
        { id: "two", name: "Work", projectDisplayName: "Example", projectRootPath: "/example" },
      ] }) },
    },
    new AbortController().signal,
    { statics: { known: [], scratch: "" } },
  );
  assert.ok(data);
  assert.deepEqual(resolveSessions(data, EMPTY_RULES).map(s => s.group), [OTHER, "Example"]);
});

test("disconnected or unresolved daemon never leaks another host's list", () => {
  assert.equal(resolveSidebarHost([first], null), undefined);
  assert.equal(resolveSidebarHost([first], second), undefined);
  assert.equal(resolveSidebarHost([first, { ...second, status: "offline" }], second), undefined);
  assert.equal(resolveSidebarHost([second], second), second);
});
