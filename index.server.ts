import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerGuard } from "./server/guard.ts";
import { createProviderRenamers, registerAgentRename } from "./server/agent-rename.ts";
import { registerCodexProjects } from "./server/codex-projects.ts";
import { registerWorkspacePolicy } from "./server/workspace-policy.ts";
import { registerOrganization } from "./server/organization.ts";
import { registerCodexImport } from "./server/codex-import.ts";
import { registerReservoir } from "./server/reservoir.ts";
import { registerReviewVerify } from "./server/review-verify.ts";
import { registerTitleSync } from "./server/title-sync.ts";

export default function contribute(server: PluginServerContext) {
  const stopOrganization = registerOrganization(server);
  const stopProjects = registerCodexProjects(server);
  const guard = registerGuard(server);
  const renamers = createProviderRenamers(() => guard.codexCommand());
  const titleSync = registerTitleSync(server, renamers);
  const stopPolicy = registerWorkspacePolicy(server, { onPaseo: (paseo) => titleSync.ensure(paseo) });
  const stopImport = registerCodexImport(server, () => guard.codexCommand());
  const stopReservoir = registerReservoir(server);
  const stopReviewVerify = registerReviewVerify(server);
  const stopRename = registerAgentRename(server, () => guard.codexCommand(), {
    renamers,
    onBeforePaseoRename: (id, title) => titleSync.markSynced(id, title),
  });
  return () => {
    stopRename();
    stopReviewVerify();
    stopReservoir();
    stopPolicy();
    titleSync.stop();
    guard.stop();
    stopImport();
    stopProjects();
    stopOrganization();
  };
}
