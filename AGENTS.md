# AGENTS.md

Repository guide for AI coding agents and human contributors working on **Session Atlas** (`paseo-session-atlas`, Paseo plugin ID: `session-atlas`).

## Project Overview

- **Plugin ID**: `session-atlas` (legacy ID: `codex-sidebar` — keep backward-compatible reads where noted below)
- **Runtime**: Paseo plugin (`>= 0.21.2`) with TypeScript ESM (`"type": "module"`)
- **Test runner**: Native Node.js test runner (`node:test`) with Node `>= 22.17` (`--experimental-strip-types`), zero external test framework

## Directory Layout & Layering Rules

```text
├── index.client.tsx          # Client entry: registers sidebar view + 3 settings screens
├── index.server.ts           # Server entry: registers host settings, hooks, and RPC handlers
├── paseo-plugin.json         # Plugin manifest (en default + translations["zh-CN"])
├── OVERVIEW.md               # Marketplace overview (English)
├── OVERVIEW.zh-CN.md         # Marketplace overview (Simplified Chinese, auto-detected by Paseo)
├── README.md / README.zh-CN.md
├── client/
│   ├── i18n-resources.ts     # Pure en / zh-CN dictionaries (NO @getpaseo/plugin runtime import)
│   ├── i18n.ts               # Paseo defineTranslations / useTranslation wrapper + displayGroup()
│   ├── model/                # Pure data models, rules, resolvers, and data-loader (unit-testable in Node)
│   ├── hooks/                # React hooks (e.g. use-sessions.ts)
│   ├── components/           # Sidebar view, rows, controls, menus, search, Codex import dialogs
│   └── screens/              # Settings screens (Appearance / New Workspace / Archive Guard)
├── server/                   # Server-side hooks, RPC handlers, Codex SQLite/RPC & rename sync
├── shared/                   # Shared RPC contracts, Zod settings schemas, and pure helpers
├── tests/                    # Unit tests (*.test.ts)
└── docs/                     # Design & implementation records
```

### Hard Architecture Boundaries

1. **Keep `client/model/`, `client/i18n-resources.ts`, and `shared/` free of `@getpaseo/plugin/client` runtime imports** (use `import type` only). `@getpaseo/plugin/client` does not expose browser/RN runtime exports under plain Node ESM; isolating SDK calls in thin wrappers (like `client/model/data.ts` wrapping `client/model/data-loader.ts`) keeps unit tests fast and 100% runnable in Node.
2. **Keep `sessions.tsx` focused on orchestration**: put reusable UI primitives in `client/components/session-controls.tsx`, row/zone rendering in `client/components/session-rows.tsx`, data hooks in `client/hooks/`, and pure logic in `client/model/`.
3. **Prefer dependency injection for server glue**: `register*` functions in `server/` should accept optional `deps` with production defaults so RPC handlers and hooks can be unit-tested without touching real user files or spawning external CLIs.

## Internationalization (i18n) Rules

- All user-visible strings in `index.client.tsx`, `client/components/`, and `client/screens/` must go through `useT()` / `messages.message(...)` from `client/i18n.ts`.
- Keep `en` and `zhCN` in `client/i18n-resources.ts` strictly in sync (keys and `{{placeholder}}` names). `tests/i18n.test.ts` enforces parity automatically.
- **Do NOT change internal sentinel group keys**: `NO_PROJECT = "(无项目)"` and `OTHER = "其他"` in `client/model/model.ts` are persisted in host settings (`organization.json` / `registry.json`). Always keep internal values unchanged and use `displayGroup(name, t)` in UI rendering.
- When adding or changing major features, update `OVERVIEW.md`, `OVERVIEW.zh-CN.md`, `README.md`, and `README.zh-CN.md` together.

## Data & Compatibility Guardrails

- **Legacy compatibility**:
  - `client/model/default-workspace.ts` writes `session-atlas` metadata and still recognizes legacy `codex-sidebar` default markers.
  - `server/codex-import.ts` writes `plugin-data/session-atlas/import-log.json` and falls back to reading legacy `plugin-data/codex-sidebar/import-log.json` if the new file does not exist yet.
- **Codex files are strictly read-only**: never write to Codex's `state_*.sqlite` or `.codex-global-state.json`. Validate SQLite columns before querying so Codex schema changes degrade cleanly.
- **Worktrees are never blocked** by duplicate workspace policies.
- **Switching plugin sources for local dev/debugging (`paseo plugin remove` wipes settings)**: During local development or debugging, switching `session-atlas` between a Git/registry source and a local directory checkout (in either direction) typically requires `paseo plugin remove session-atlas` + `paseo plugin install ...`. Because `paseo plugin remove` **deletes `~/.paseo/plugin-settings/session-atlas/`** (`organization.json`, `reservoir.json`, `archive-guard.json`, `registry.json`), always back up that directory first, reinstall, restore the backup, and reload:
  ```bash
  cp -a ~/.paseo/plugin-settings/session-atlas /tmp/session-atlas-settings-bak
  paseo plugin remove session-atlas && paseo plugin install <new-source>
  cp -a /tmp/session-atlas-settings-bak/. ~/.paseo/plugin-settings/session-atlas/
  paseo plugin reload session-atlas
  ```
  When updating within the same Git/npm source without switching source type, prefer `paseo plugin update session-atlas` instead of `remove` + `install`.

## Verification Before Committing

Run both checks after every change:

```bash
npm run typecheck
npm test
```

For coverage checks:

```bash
npm run test:coverage
```

When developing locally with Paseo running, reload the plugin to verify runtime loading:

```bash
paseo plugin reload session-atlas
```
