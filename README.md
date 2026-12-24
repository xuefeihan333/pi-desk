# PI Desk

[中文文档](./README.zh-CN.md)

A lightweight Windows desktop client for the native [Pi Coding Agent](https://pi.dev) CLI.

PI Desk runs your installed `pi` CLI over its official RPC mode and keeps Pi in charge of models, credentials, sessions, project instructions, skills, MCP servers, and extensions. It does not add a second backend or duplicate tool layer.

![PI Desk light mode](./docs/screenshots/light-steps.png)

## Features

- **Editorial, bubble-free AI output** — Your prompts appear as right-aligned bubbles; AI responses sit flush-left directly on the canvas with warm light and dark themes.
- **Live step checklist & flat activity feed** — Multi-step tasks display a bordered checklist card (via the lightweight `plan_steps` tool in `extensions/pi-bridge.ts`) above a single quiet status line with an elapsed timer. Expanding reveals a borderless activity stream with file-type badges, line numbers, and `+N -M` edit/write diff counts.
- **Session branch tree** — Inspect the native Pi session tree (`get_tree`), jump directly to any historical node with or without context summarization (`navigateTree`), or fork user messages into a new session.
- **Cross-workspace session list & live sync** — Switch between `Current` and `All` directories (`SessionManager.listAll()`), watch `sessions/*.jsonl` for external CLI updates, auto-archive inactive sessions older than 7 days, and fold recent lists beyond 5 items.
- **AI session naming** — Generates concise session titles using your configured Pi model via headless `pi -p --no-session --no-tools`.
- **Capability-based Pi 1.x compatibility** — Accepts Pi `1.x` (`>= 1.7.0`) after verifying the live RPC handshake instead of nagging on newer minor releases.
- **Local diagnostics** — Rolling secret-redacted logs under `%APPDATA%\Pi\logs\pi-desktop.log` with quick **Open log folder** and **Copy diagnostics** buttons in Settings.
- **Power-user essentials** — Command palette (`Ctrl+K`), in-thread search with keyword highlighting (`Ctrl+F`), slash command grouping, image paste/drop, file-path drag-and-drop, and CLI handoff with live file follow.

<p align="center">
  <img src="./docs/screenshots/dark-branch-tree.png" width="49%" alt="Dark mode and branch tree" />
  <img src="./docs/screenshots/settings-panel.png" width="49%" alt="Settings panel" />
</p>

## Requirements

- **Windows 10 or 11** (x64)
- **Pi Coding Agent** `>= 1.7.0` (1.x line) available on `PATH`, or a custom Pi agent directory selected in Settings
- **Node.js** `>= 22.19.0` on `PATH`

## Download & Run

1. Download `PI-Desk-Windows-x64.zip` from **Releases**.
2. Extract it to a folder of your choice and run `PI Desk.exe`.
3. Because this community build is **unsigned**, Windows SmartScreen may show a prompt on first launch — click **More info → Run anyway** if you trust the build.

## Build from source

```powershell
pnpm install --no-frozen-lockfile
pnpm desktop:test
pnpm desktop:build
pnpm exec electron-builder --win dir
```

The unpacked app is written to `release\win-unpacked\`.

## Security & Local Data

- Uses Electron `contextIsolation`, sandboxed renderer, no Node integration in the renderer, restricted IPC sender validation, and blocked in-app navigation.
- Never auto-resumes interrupted tasks with an automatic prompt after reconnect or restart — asks for confirmation first.
- Pi owns your API credentials, models, and session `.jsonl` files. PI Desk only stores UI preferences and redacted diagnostics logs in your OS app-data directory.

## Current Limitations

- Windows only (unpacked `dir` build; no installer or auto-updater yet).
- Desktop UI is currently Chinese-only.
- Extensions that draw interactive terminal-only TUIs still need the CLI (use **Handoff to CLI** in Settings).

## Credits & License

MIT License — see [LICENSE](./LICENSE).

Built on work from `pi-durable-assistant-ui` and inspired by `pi-gpui`.
