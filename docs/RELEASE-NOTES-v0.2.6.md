# v0.2.6 — 插件内置版本检测、一键升级提示与暗色滚动条修复

发布日期：2026-12-11

## 亮点变更

### 1. 插件内置版本检查与一键升级引导
- **启动静默检测 + 手动重查**：打开 Figma 插件后延迟 0.6s 静默检测一次 GitHub 最新版本（零阻塞、不打扰首屏）；在**「关于」**页版本号旁展示状态胶囊（`检查中…` / `已是最新` / `有新版 V...` / `检查失败`）与手动**「检查更新」**按钮。
- **发现新版即时提醒**：检测到新版本时，「连接状态」页顶部自动显示紧凑蓝色提示条（含**「复制升级指令」**发送给你的 Agent 一键安全拉取升级、**「查看更新内容」**直达 GitHub Release 页面、以及 `×` 本次会话关闭），同时「关于」Tab 亮起蓝点。已是最新或断网时首屏零打扰。
- **双源高可用 + 零埋点隐私边界**：优先请求 `https://api.github.com/repos/DeepVite/agent-to-figma/releases/latest`，遇到共享出口 IP 限流或异常时自动无缝兜底读取 `https://raw.githubusercontent.com/DeepVite/agent-to-figma/main/package.json`；6 秒超时保护，仅匿名只读 `GET`，不发送任何画布名、账号或埋点信息（详见 [`docs/SECURITY.md`](SECURITY.md)）。
- **排障信息与双语同步**：「异常排查」提示词快照同步附带当前插件版本号，中英文全量同步。

### 2. 修复 Windows Figma Desktop 右侧白底滚动条
- 固定顶栏与三页签、仅内容区 `.tab-body` 独立滚动，并将滚动条轨道背景显式设为 `#1e1e1e`（文本框 `#1d1d1d`），彻底消除外层透明轨道透出 Figma iframe 白色底板的问题。

## 真机与自动化验证

- **Figma Desktop 真机实测通过**：已实测验证模拟旧版（`V0.2.4` → 检出线上 `V0.2.5` 更新条、蓝点、复制升级指令与跳转 Release 页）与最新版（`V0.2.5` 首屏零打扰、「关于」页 `已是最新` 胶囊及手动检查），并确认右侧白底滚动条彻底修复。
- **自动化回归通过**：`npm run build`、`npm test`（12/12 中继协议 + MCP/CLI 端到端测试）与 `npm pack --dry-run` 全部通过。

## 升级说明

1. 在本地 `agent-to-figma` 目录执行 `git pull`（如有依赖变化可执行 `npm install --omit=dev`）。
2. 本次更新调整了 `src/cursor_mcp_plugin/manifest.json` 的 `networkAccess.allowedDomains`（新增 `https://api.github.com` 与 `https://raw.githubusercontent.com`），升级后请在 Figma Desktop 中关闭旧插件窗口再重新运行；如发现仍加载旧路径，请按 [`docs/PITFALLS.md`](PITFALLS.md) A23 检查开发插件导入路径，并在「关于」页确认版本为 **`V0.2.6`**。

完整变更日志见 [`CHANGELOG.md`](../CHANGELOG.md)。
