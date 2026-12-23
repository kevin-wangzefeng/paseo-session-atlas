/** Keep the sidebar on the same daemon as the plugin's RPCs and settings. */
export function resolveSidebarHost<T extends { serverId: string; status: string }>(
  hosts: readonly T[],
  owner: { serverId: string } | null,
): T | undefined {
  return hosts.find((host) => host.serverId === owner?.serverId && host.status === "online");
}
