# 坑位清单

按「症状 → 根因 → 修法」记录实际踩过的坑。新踩到的坑请追加，标日期。

## A1 · 官方 remote MCP 对非白名单客户端返回 403

- **症状**：配置 `https://mcp.figma.com/mcp` 后提示授权失败；日志里是
  `Dynamic Client Registration rejected (HTTP 403)`。
- **根因**：Figma 的 OAuth 动态注册只放行白名单客户端；官方 remote 也不支持 PAT。
- **修法**：不要修配置、不要换代理。用本仓库的本地桥（MCP server + 中继 + 开发插件）。

## A2 · manifest 的 `id` 撞社区插件 → 改代码不生效

- **症状**：改了本地 `code.js`，重跑插件后行为不变，报 `Unknown command: ...`。
- **根因**：manifest 带社区插件 `id` 时，Figma 会加载线上版本，忽略本地代码。
- **修法**：删掉 manifest 的 `id`，给插件一个独立名字（本仓库已改为
  `Agent to Figma`），重新 `Import plugin from manifest…`。

## A3 · `dynamic-page` 权限下不能同步切页

- **症状**：`Cannot call with documentAccess: dynamic-page. Use figma.setCurrentPageAsync instead.`
- **修法**：`create_page` 用 `await figma.setCurrentPageAsync(page)`；先切页再改名，
  非当前页直接改属性会受限。

## A4 · 插件每次连接都换随机频道名

- **症状**：手填旧频道号（如 `join_channel("abc123")`）后命令报 `NO_PEER` 或超时。
- **根因**：插件每次启动都会生成新的随机频道名，不能硬编码。
- **修法**：
  - **单画布**：直接调用 MCP 工具（如 `get_document_info`）或 CLI 传 `auto`，系统会通过中继自动发现当前活跃频道，无需手动抄频道号。
  - **多画布**：调用 `list_channels`（或查 `http://127.0.0.1:3055/channels`、点开插件「高级设置」查看），确认目标文档名后再显式 `join_channel(<频道>)`；不要硬编码或猜测。

## A5 · 中继是先决条件，且会随宿主进程退出

- **症状**：原来能用的链路突然全部超时；`netstat` 看不到 3055。
- **根因**：中继是独立进程，宿主终端/ZCode 会话/MCP 重启会被一起清掉。
- **修法**：① 重启链路时先起中继；② 长期使用让中继独立常驻
  （Windows 双击 `node-relay/start-figma-bridge.cmd`，或 `nohup`）。
  本仓库插件已带断线重连，重连前请先恢复中继。

## A6 · 不要在用户现有页面上直接写（最高优先级）

- **症状**：用户原有页面内容被新内容覆盖。
- **根因**：为省事把测试 frame 写在用户激活页上。
- **修法**：**任何写入前先 `create_page` 建独立页面**；只在指定目标页写；
  改已有节点前先 `get_node_info`；删改用户内容前显式确认。

## A7 · 自建直连脚本必须「先 join 再发消息」

- **症状**：`send-command.mjs` 超时，插件毫无反应，中继日志只有连接没有广播。
- **根因**：中继协议要求先 `{type:"join", channel}`，收到 `system.result` 后才允许
  `{type:"message"}`，否则回 `You must join the channel first`。
- **修法**：连接后先 join，等确认再发命令（本仓库脚本已处理）。

## A8 · 改完插件代码必须重跑插件

- **症状**：`code.js` / `ui.html` 改完，行为不变。
- **修法**：关闭插件窗口 → `Plugins → Development → Agent to Figma` 重新运行。
  开发插件每次运行都会重读磁盘代码，但运行中的实例不会热更新。

## A9 · 没有 Bun

- **症状**：`bun: command not found`，上游 README 的 `bun setup` / `bun socket` 全不可用。
- **修法**：本仓库的 Node 中继与 `npm` 脚本就是为此准备的；MCP server 也直接用
  `node dist/server.js`。不要为了跑中继去装 Bun。

## A10 · 中继协议要点

- `join` → 回两条 `system`（其中一条 `message.result = "Connected to channel: X"`），
  并通知同频道其他客户端。
- `message` → 以 `{type:"broadcast", sender:"peer", message, channel}` 转发给**同频道其他**
  客户端（不回显给自己，请求-响应靠 id 配对）。
- `progress_update` → 原样转发给其他客户端。
- 信封：外层 `{id, type, channel, message}`，内层 `message: {id, command, params}`；
  插件回包是 `message: {id, result}` 或 `{id, error, result:{}}`。

## A11 · 命令报 `NO_PEER` 或 30 秒超时

- **症状**：调用返回 `NO_PEER` 快速失败，或长时间无返回（30 秒超时）。
- **根因**：几乎都是「目标频道内无在线插件」（插件被关闭、切文件重开换号，或连错频道）。当前版本中继在无对端时会直接快速返回 `NO_PEER`；若仍出现 30 秒超时，通常是命令本身耗时过长或运行了旧版中继。
- **修法**：先调 `list_channels`（或查 `http://127.0.0.1:3055/channels`）确认在线画布与频道，再核对插件是否在运行。

## A12 · 字体

- `create_text` 的字体要在 Figma 端可用（中文建议 PingFang SC / 思源黑体 / 系统已装字体）。
- 本机安装的字体不保证 Figma 插件可用；自定义字体需要先上传到 Figma 账户。

## A13 · TEXT 节点的 `name` 跟着 `characters` 走

- **现象**：`set_text_content` 改完文字，`get_nodes_info` 里节点的 `name` 也变了。
- **原因**：图层名与文本内容一致时（默认命名），Figma 会同步更新 name，属正常行为。
- **修法**：需要固定图层名时，改完显式调 `rename_node`。
- 批量改地址：先 `scan_text_nodes` 或 `scan_all_text` 拉全量，正则匹配旧串 →
  `set_text_content` 逐条替换 → 复扫确认残留 0。

## A14 · `dynamic-page` 模式下只看到 1 个页面

- **症状**：Figma 左侧有十几个页面，但 `get_document_info` 的 `pages` 只返回当前页。
- **根因**：`documentAccess: "dynamic-page"` 下非当前页默认不加载；上游实现又把
  `pages` 写死成 `[当前页]`。
- **修法（本仓库已修）**：`get_document_info` 先 `await figma.loadAllPagesAsync()`，
  `pages` 改为 `figma.root.children.map(...)`；新增 `scan_all_text` 支持跨页扫描。
  任何遍历全部页面的新命令，第一行都要 `await figma.loadAllPagesAsync()`。

## A15 · 批量改文案用 `batch-replace.mjs`

- **行为**：一次连接 → `scan_all_text(contains 旧串)` → 逐条 `set_text_content` →
  再扫一遍确认残留 → 输出前后对照。比逐条调 MCP 工具快，且不会漏页。
- **改地址前必做**：对每种域名/路径形态先做一次可访问性验证（HTTP 200），再批量写。

## A16 · 本机代理会劫持 DNS，测线上地址要绕开

- **症状**：某些域名 `curl` 全超时，`nslookup` 解析到 `198.18.x.x` 之类的假 IP。
- **根因**：本地 TUN 代理的 fake-IP 模式接管 DNS；同 IP 指定 `Host` 头仍超时，
  通常是该 vhost 后端实例没在跑，不是网络问题。
- **判据**：`curl --noproxy '*' -H "Host: <域名>" http://<IP>/` 绕过本地 DNS；
  纯 IP 能 200、换 Host 头挂住 → 服务端站点问题，别改 DNS。
- 结论：**改 Figma 里的链接前，用两种方式都验一遍**。

## A17 · 插件开两条 WS，UI 显示的是「空壳」那条

- **症状**：插件面板显示已连接，中继日志也有对端、广播也送达，但所有命令超时。
- **根因（上游版本）**：`ui.html` 在启动路径上连接了两次，UI 显示的是后连上的那条，
  而真正处理命令、回包的是先连上的那条；回包发到了另一个频道。
- **判据**：中继日志里插件启动时出现连续两条 `joined channel "A"` / `joined channel "B"`。
- **本仓库处理**：`connectToServer` 增加 OPEN/CONNECTING 守卫、旧 socket 的
  `onclose` 不再清空新连接状态，并把端口保存在 `state.serverPort`，重连不会变成
  `ws://localhost:undefined`。若仍复现，先看日志是否有两条连续 join。

## A18 · `export_node_as_image` 只出 PNG

- **现象**：工具参数写了 `format:"SVG"/"PDF"`，实际仍返回 PNG。
- **根因**：插件端 `exportNodeAsImage()` 把 `format` 硬编码为 `"PNG"`，只认 `nodeId` 和 `scale`。
- **行为**：返回 `{imageData: <base64>, mimeType}`，不写本地文件；需要落盘就自行解码
  base64 成 `.png`。
- **修法/边界**：要 SVG/PDF/JPG，走 Figma 界面 Export 面板或 REST API `/v1/images`。
  桥导出只当 PNG 用；`scale` 参数有效。

## A19 · WorkBuddy 每个新任务重开 MCP 进程，频道不跨轮次（2026-11-20）

- **症状**：上一个任务里 `join_channel` 成功、`get_document_info` 正常；在同一会话里发第二个任务，
  旧版第一条写操作直接报 `Must join a channel before sending commands`。
- **根因**：WorkBuddy 的任务轮次会重建 MCP server 进程，上一轮的 WebSocket join 状态不会继承。
- **修法**：单画布场景下当前版本会自动发现并重新加入频道；**同时打开多个 Figma 文件时**，每个新任务仍需先 `list_channels` 确认目标文档并重新 `join_channel`，不要把「上一轮已 join」当前提。
  其它每次会话重开 server 的 harness 行为相同。
- 已实测：join → `get_document_info`（只读）→ `create_frame`（15:949）→ `delete_node` → 复核节点数回到原状。

## A20 · Trae / Trae CN 的 MCP 配置不是 Claude 兼容路径（2026-11-20）

- **症状**：把 `agent-to-figma` 写进 `%APPDATA%\Trae CN\User\Claude\claude_desktop_config.json` 后，
  Trae 的 MCP 面板看不到、Agent 也不会拉起 node 进程。
- **根因**：Trae 用户级 MCP 实际读取 `%APPDATA%\Trae CN\User\mcp.json`；
  `User\Claude\claude_desktop_config.json` 是 Claude Code 扩展的配置，不是 Trae 的 MCP 入口。
- **修法**：写 `User\mcp.json`，结构为
  `{"mcpServers":{"agent-to-figma":{"command":"node","args":["..."],"env":{},"type":"stdio"}}}`；
  改完重启 Trae。工作区级另有 `.trae/mcp.json`。
- **实测（Trae CN 3.4.22）**：Agent 任务里 `join_channel` → `get_document_info` →
  `create_frame`（nodeId 28:994）→ `delete_node` 全链路通过，复核页面节点数回到原状。

## A21 · dsh 的 MCP client 条目可能不激活（2026-11-20）

- **症状**：`cordis.patch.yml` 里配置了 `@deepseek-ai/dsh-mcp-client`，但 dsh agent 说工具清单里
  没有 `mcp__agent-to-figma__*`（旧名 `mcp__talk-to-figma__*`），插件页也不显示该 MCP。
- **根因**：DeepSeek Harness 0.2.1-rc.5 的 desktop profile 没有把该条目激活；配置格式本身正确，
  同一份 server 配置在 Claude Code / Codex / Cursor 等 harness 可用。
- **修法**：dsh 有 shell 时直接用 `node-relay/send-command.mjs`；已实测可完成建 Frame、矩形、
  文本、圆角、导出。若必须走 MCP，检查该 dsh 版本是否把 `dsh-mcp-client` 放进 profile 依赖
  并由插件页加载。
- **实测**：2026-11-20，dsh 用 CLI 在页面 `21:1000` 写入 Frame `25:1001`（1440×900，20 个子节点），
  共 21 个节点，其它页面零改动。

## A22 · PowerShell 内联 JSON 会吃掉双引号（2026-11-20）

- **症状**：`node send-command.mjs <channel> <command> '{"name":"x"}'` 在 PowerShell 里报
  `Invalid params JSON ... position 1`。
- **根因**：PowerShell 把内联 JSON 的双引号当字符串边界处理，传给 Node 时引号已丢失。
- **修法**：把 JSON 写成 UTF-8 文件，用 `@params.json` 传：
  `node node-relay/send-command.mjs <channel> <command> @params.json`。

## A23 · 更新插件代码后界面或版本没变化（Figma 仍指向旧目录 `manifest.json`）（2026-11-22）

- **症状**：已经拉取了最新代码或修改了 `src/cursor_mcp_plugin/ui.html` / `code.js`，重新运行插件后界面仍是旧版、「关于」页版本号未更新，或新功能不生效。
- **根因**：
  1. 机器上曾经从另一个目录（例如旧 clone、旧工具目录或上游仓库）导入过同名开发插件。Figma 桌面版会把第一次导入的 `manifest.json` 绝对路径持久记录在本地设置中（Windows 为 `%APPDATA%\Figma\settings.json`，macOS 为 `~/Library/Application Support/Figma/settings.json` 中的 `localFileExtensions[].manifestPath`），即使你在新目录更新了代码，Figma 实际加载的仍是旧路径。
  2. 插件窗口一直开着没有关闭——开发插件每次**重新运行**才会从磁盘重读代码，运行中的窗口不会热更新。
- **修法**：
  1. 首次使用或切换仓库目录时，先在 Figma 桌面版 **`Plugins → Development`** 移除（Remove）所有旧的 `Agent to Figma` / 同名插件条目；
  2. 再点击 **`Plugins → Development → Import plugin from manifest…`**，明确选择**当前工作仓库**里的 `src/cursor_mcp_plugin/manifest.json`；
  3. 每次 `git pull` 更新插件代码后，关闭当前插件窗口再重新运行（快捷键 `Ctrl + Alt + P` / `Cmd + Option + P`），在「关于」页核对版本号与 `package.json` 一致；
  4. 若仍怀疑路径不对，可只读检查上述 Figma `settings.json` 中的 `localFileExtensions[].manifestPath` 确认实际指向目录。
