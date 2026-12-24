# PI Desk

[English README](./README.md)

基于原生 Pi Coding Agent CLI（RPC 模式）的轻量 Windows 桌面客户端。

PI Desk 直接调用你本机安装的 `pi` CLI，模型、凭证、会话、项目规则、技能、MCP 和扩展全部继续由 Pi 管理，不另建第二套后端或重复的工具系统。

![PI Desk 浅色模式与分步卡片](./docs/screenshots/light-steps.png)

## 主要特性

- **清晰的输出层次**：你发的消息是右侧圆角气泡，AI 回复无气泡、无头像框直接铺在画布上，支持浅色 / 深色 / 跟随系统。
- **分步勾选卡 + 扁平执行流**：通过桌面端专用桥 `extensions/pi-bridge.ts` 提供轻量 `plan_steps` 工具，多步任务自动展示分步勾选卡；下方是带实时计时的单行状态头，展开后是无边框扁平活动流（带文件类型徽章、行号和 `+N -M` 增删行数统计）。
- **会话分支树**：接入 Pi 原生 `get_tree` 与 `navigateTree`，在右侧「分支树」面板里查看全部历史分叉节点，支持直接跳转、总结后跳转或分叉成新会话。
- **跨目录会话 + 自动同步**：侧边栏支持「当前 / 全部」切换（基于 `SessionManager.listAll()`）；自动监听 `sessions` 目录变化；超过 7 天未互动的会话自动归档（置顶、运行中、手动恢复的除外），7 天内超过 5 条自动折叠。
- **AI 一键重命名**：调用本机 Pi 无头模式（`pi -p --no-session --no-tools`）按当前对话内容生成标题，首轮结束后也会自动命名。
- **按能力兼容 Pi 1.x**：只要 Pi `>= 1.7.0` 且核心 RPC 握手通过即可使用，不会因为版本号高于某个固定值就反复弹窗提醒。
- **本地诊断日志**：自动将 stderr、超时/异常响应和主进程错误脱敏写入 `%APPDATA%\Pi\logs\pi-desktop.log`，设置页提供「打开日志目录」和「复制诊断信息」按钮。
- **中英文界面切换**：在「设置 → 外观与语言」或命令面板（`Ctrl+K`）中一键切换简体中文 / English，刷新或重启后自动记住。
- **配套 CLI 扩展（`/desk`）**：仓库内置 [`cli-extension/`](./cli-extension)，用于发布到 npm 并自动收录至 `pi.dev/packages`，在 Pi CLI 里输入 `/desk` 即可用 PI Desk 打开当前会话。
- **常用效率功能**：命令面板（`Ctrl+K`）、对话内搜索并高亮命中词（`Ctrl+F`）、斜杠命令按来源分组、粘贴截图/拖入文件路径、交接到 CLI 并实时跟随。

<p align="center">
  <img src="./docs/screenshots/dark-branch-tree.png" width="49%" alt="深色模式与分支树" />
  <img src="./docs/screenshots/settings-panel.png" width="49%" alt="设置面板" />
</p>

## 环境要求

- **Windows 10 / 11**（x64）
- **Pi Coding Agent** `>= 1.7.0`（1.x 系列），确保 `pi` 在 `PATH` 中，或在设置里指定自定义配置目录
- **Node.js** `>= 22.19.0`

## 使用方式

### 直接下载
1. 在 GitHub **Releases** 下载 `PI-Desk-Windows-x64.zip`。
2. 解压后运行里面的 `PI Desk.exe`。
3. 由于个人开源构建**未进行代码签名**，首次运行可能弹出 Windows SmartScreen，点击「更多信息 → 仍要运行」即可。

### 从源码构建
```powershell
pnpm install --no-frozen-lockfile
pnpm desktop:test
pnpm desktop:build
pnpm exec electron-builder --win dir
```

打包产物输出到 `release\win-unpacked\`。

## 隐私与本地数据

- 渲染进程启用 `contextIsolation` 与沙箱，关闭 Node 集成，限制 IPC 调用来源并拦截页面跳转。
- 断线重连或冷启动恢复时**不会自动重发 prompt**，必须由用户点击「继续任务」确认。
- API 密钥、模型配置和 `.jsonl` 会话文件全部由 Pi 管理；PI Desk 仅在系统应用数据目录保存界面状态和脱敏诊断日志。

## 配套 CLI 扩展（`/desk`）与收录到 `pi.dev/packages`

由于 `pi.dev/packages` 只索引 npm 上的 Pi 包（扩展 / 技能 / 提示词 / 主题），不直接收录独立桌面 `.exe`，仓库额外提供了零依赖的配套扩展 [`cli-extension/`](./cli-extension)（与 `pi-gpui` 做法一致）：

- 使用方法：把 `PI Desk.exe` 放到 `%LOCALAPPDATA%\Programs\PI Desk\`（或设置环境变量 `PI_DESK_PATH`），在 Pi CLI 中执行 `/desk` 即可通过 `--session <路径>` 用 PI Desk 打开当前会话。
- 发布到 npm（含 `"pi-package"` 关键词与 `"pi"` 字段，会被 `pi.dev/packages` 自动索引）：
  ```powershell
  cd cli-extension
  npm login
  npm publish
  ```
  如果 `pi-desk` 包名已被占用，可改成 `"@你的npm用户名/pi-desk"` 后执行 `npm publish --access public`。

## 当前限制

- 目前仅支持 Windows 免安装压缩包（暂无安装向导和自动更新）。
- 依赖纯终端交互（TUI）的 Pi 扩展仍需在 CLI 中使用，可在设置中一键「交接会话到 CLI」。

## 致谢与协议

采用 [MIT License](./LICENSE)。基于 `pi-durable-assistant-ui` 改造，并参考了 `pi-gpui` 的部分设计思路。
