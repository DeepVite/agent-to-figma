# v0.2.5 — 插件 UI 重设计、频道自动发现防误写与纯连通定位收口

发布日期：2026-12-10

## 亮点变更

### 1. Figma 插件界面重设计（`V0.2.5`）与暗色细滚动条
- **全新三页签布局（`src/cursor_mcp_plugin/ui.html`）**：重构为 **「连接状态」/「快捷指令」/「关于」**，全局替换 Windows 灰白默认滚动条为暗色细滚动条。
- **首屏去噪与清晰引导**：端口与频道号折叠进「高级设置」，首屏突出当前连接状态、4 步「使用流程」、去重后的 3 条「注意事项」以及一键跳转到「快捷指令」的入口。
- **6 场景手风琴快捷指令**：按当前连接态自动推荐并展开对应场景（`首次接入` / `冷启动（启动中继）` / `热启动（断后重连）` / `开始干活` / `异常排查（含 GitHub 版本对比）` / `退出指令（关闭后台中继）`）。
- **准确断开状态（R6）**：手动点「断开」后显示独立红色状态「已手动断开，点击连接恢复」，不再误提示「请先启动中继」。

### 2. 频道自动发现、零拷贝握手与防跨文件误写（R2 / R7–R9）
- **单画布零拷贝直连**：中继新增 `GET /channels` 与 WebSocket `list_channels`，MCP Server 新增 `list_channels` 工具（工具总数增至 **45**）；仅打开一个 Figma 文件时，Agent 直接调用 `get_document_info` 即可自动发现并加入频道，无需手动抄频道号。
- **多画布防盲猜**：同时打开多个画布时，MCP 与 CLI `auto` 模式均拒绝猜测，列出所有活跃文档名与频道号供用户确认。
- **同名自愈、跨文件拒切（R2）**：无插件对端时中继立即返回 `NO_PEER` 快速失败；插件在同一文档重开时自动切换并重试，若活跃画布已变成另一份文档或文档名未知则拒绝静默切换并阻止误写。
- **体验细节打磨**：首次自动连入后在第一条写类工具返回中一次性提示已连接的文档名（R7）；旧版无身份标记客户端兜底收敛避免误判（R8）；`get_document_info` 实时刷新当前页名（R9）；CLI `send-command.mjs` / `batch-replace.mjs` 支持 `auto` 频道。

### 3. 主仓定位回归纯连通桥（样式模板外迁 `agent-to-figma-skills`）
- 明确本仓只提供写入能力本身（连通、安全红线、排障），不干涉 Agent 写入 Figma 的内容、布局、质量、视觉效果与文案。
- 样式/排版模板预设（`style-a` / `style-b` / `TYPOGRAPHY-PRESETS.md`）已迁出至独立公开仓库 [`DeepVite/agent-to-figma-skills`](https://github.com/DeepVite/agent-to-figma-skills)（严格可选安装）。
- 全仓 12 份文档与示例提示词已同步对齐至 45 MCP 工具与自动发现流程（R3）。

### 4. 隔离端口自动化 E2E 测试入仓（R4）
- 新增 [`scripts/test-e2e.mjs`](../scripts/test-e2e.mjs) 与 `npm test`，使用动态随机端口隔离运行中继协议自测及真实 `dist/server.js` MCP + CLI 端到端回归（**12/12 通过**），不干扰本机正在运行的 `3055` 端口。
- 同步统一 `package.json`、`src/talk_to_figma_mcp/package.json`、`server.ts`（并重建 `dist/`）、`README.md`、`CHANGELOG.md` 与插件「关于」页版本号为 **`0.2.5`**。

## 升级说明

1. **拉取代码并安装依赖**：`git pull` 后如 `dist/` 或依赖有变化可执行 `npm install --omit=dev`。
2. **清理旧版全局 Skill 模板**（此前执行过 `npm run setup:skill -- --write` 的用户）：重跑一次 `npm run setup:skill -- --write`，脚本会自动备份并清掉旧版 `style-a.md` / `style-b.md`，只保留精简连通版 Skill。
3. **更新 Figma 桌面插件**：确认 Figma Desktop `Plugins → Development` 中指向当前仓库的 `src/cursor_mcp_plugin/manifest.json`（参见 `docs/PITFALLS.md` A23），关闭旧插件窗口并重新运行，在「关于」页确认版本为 **`V0.2.5`**。
4. **后续预告（`v0.3.0`）**：下一版将补齐中继来源/Host 安全门禁（R1）与 Figma Desktop 完整真机联调验收。

完整变更日志见 [`CHANGELOG.md`](../CHANGELOG.md)。
