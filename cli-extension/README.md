# pi-desk

Companion [Pi Coding Agent](https://pi.dev) CLI extension that adds a `/desk` command to launch **[PI Desk](https://github.com/xuefeihan333/pi-desk)** (the lightweight Windows desktop client) and open the current session directly.

> This is how PI Desk integrates with `pi.dev/packages` — the desktop app itself is distributed on [GitHub Releases](https://github.com/xuefeihan333/pi-desk/releases).

## Install

```bash
pi install npm:pi-desk
```

## Usage

1. Download and extract `PI-Desk-Windows-x64.zip` from [GitHub Releases](https://github.com/xuefeihan333/pi-desk/releases).
2. Place `PI Desk.exe` in `%LOCALAPPDATA%\Programs\PI Desk\PI Desk.exe`, **or** set the `PI_DESK_PATH` environment variable to the full path of `PI Desk.exe`.
3. Inside any Pi CLI session, run:

```text
/desk
```

PI Desk opens with `--session <current-session.jsonl>` so you can continue the same conversation in the desktop UI.

## 中文说明

- 安装：`pi install npm:pi-desk`
- 将 `PI Desk.exe` 放到 `%LOCALAPPDATA%\Programs\PI Desk\PI Desk.exe`，或设置环境变量 `PI_DESK_PATH` 指向 `PI Desk.exe` 完整路径。
- 在 Pi CLI 会话里输入 `/desk`，即可直接用 PI Desk 打开当前会话。

## Publishing to npm & pi.dev/packages

`pi.dev/packages` automatically indexes npm packages with `"pi-package"` in `keywords` and a `"pi"` manifest field.

```bash
cd cli-extension
npm login
npm publish
```

If the unscoped name `pi-desk` is already taken on npm, change `"name"` in `package.json` to `"@<your-npm-user>/pi-desk"` and run `npm publish --access public`.
