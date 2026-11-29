# 运行手册

## 1. 组件

| 组件 | 位置 | 说明 |
|---|---|---|
| MCP server | `dist/server.js` | stdio MCP server，45 个工具（含 `list_channels` 自动发现） |
| Node 中继 | `node-relay/socket.mjs` | 默认 `ws://127.0.0.1:3055`，HTTP 频道查询 `http://127.0.0.1:3055/channels` |
| Figma 插件 | `src/cursor_mcp_plugin/manifest.json` | 开发插件，Figma 直接加载本地代码 |
| 直连命令器 | `node-relay/send-command.mjs` | 调用 MCP 未暴露的命令（支持 `auto` 自动选频） |
| 批量替换 | `node-relay/batch-replace.mjs` | 跨页扫描 + 替换 + 复扫（支持 `auto` 自动选频） |

## 2. 启动顺序

顺序不能乱：**中继 → 插件 → MCP 客户端连接**。

1. 启动中继（保持运行）

   ```bash
   npm run relay
   # 或：node node-relay/socket.mjs
   # 如需落盘排障日志：node node-relay/socket.mjs > relay.log 2>&1 &
   ```

2. Figma 桌面版运行插件

   `Plugins → Development → Agent to Figma`

   （如果是第一次，先 `Plugins → Development → Import plugin from manifest…` 选择
   `src/cursor_mcp_plugin/manifest.json`）

3. 连接画布（自动发现为主，多画布兜底）

   - **只打开 1 个 Figma 文件（最常见）**：无需手动抄频道号，MCP 直接调用 `get_document_info` 即可自动发现并加入频道；CLI 传 `auto` 即可自动选频。
   - **同时打开多个 Figma 文件**：MCP 侧先调用 `list_channels` 列出所有活跃文档名与频道号，确认目标文档后再调用 `join_channel(<频道>)`；也可在插件「高级设置」里查看频道号，或用 `curl http://127.0.0.1:3055/channels` 查询（`relay.log` 仅作排障兜底）。
   - 插件每次连接都会随机生成频道号，不要硬编码。

4. 健康检查：`get_document_info` 能返回页面树 = 全链路通。若频道内无在线插件，中继会快速返回 `NO_PEER` 提示。

## 3. 安全写入流程

1. **先 `create_page`**，在独立页面上写，绝不直接在用户已有内容的页面上写。
2. 用 `create_frame` + `set_layout_mode(VERTICAL)` + `set_padding` 搭骨架。
3. `create_text` 写字，`set_fill_color` 上色。
4. 改已有节点前先 `get_node_info` 确认。
5. 删除/覆盖用户内容前必须显式确认。

推荐的直连命令（单画布直接传 `auto`，多画布传具体 `<channel>`）：

```bash
node node-relay/send-command.mjs auto create_page '{"name":"Draft"}'
node node-relay/send-command.mjs auto create_frame '{"x":0,"y":0,"width":414,"height":300,"name":"Card"}'
```

## 4. 跨页批量改文案

```bash
# 1. 先确认旧串分布（单画布用 auto，多画布替换为具体频道号）
node node-relay/send-command.mjs auto scan_all_text '{"contains":"old.example.com"}'

# 2. 批量替换（可传排除子串）
node node-relay/batch-replace.mjs auto "old.example.com" "new.example.com"

# 3. 脚本会自动复扫，确认剩余 0 条
```

改链接前先验证新地址可访问，避免把活链接改成死链。

## 5. 多客户端接入

- Claude Code：

  ```bash
  claude mcp add agent-to-figma -- node /absolute/path/to/agent-to-figma/dist/server.js
  ```

- Codex：见 [`../examples/codex-config.toml`](../examples/codex-config.toml)
- ZCode：见 [`../examples/zcode-mcp.json`](../examples/zcode-mcp.json)
- Cursor：见 [`../examples/cursor-mcp.json`](../examples/cursor-mcp.json)
- Antigravity App：见 [`../examples/antigravity-app-mcp.json`](../examples/antigravity-app-mcp.json)
- Antigravity CLI（`agy`）：见 [`../examples/antigravity-cli.md`](../examples/antigravity-cli.md)

同一时间只让一个 MCP 客户端 join 同一频道，避免命令和回包串台。

## 6. 健康检查（30 秒）

```bash
# 1) 中继在监听
netstat -ano | grep ":3055.*LISTEN"

# 2) 查看在线画布（文档名、页名与频道号）
curl -s http://127.0.0.1:3055/channels

# 3) 带内探活（单画布用 auto，多画布替换为具体频道号）
node node-relay/send-command.mjs auto get_document_info '{}'
```

MCP 侧：单画布直接调 `get_document_info` 返回页面树即通；多画布先 `list_channels` 确认目标文档，再 `join_channel` → `get_document_info`。

## 7. 端口

默认 3055。修改时四处要一致：

1. 启动中继：`FIGMA_RELAY_PORT=4000 npm run relay`
2. 插件面板的端口输入框
3. `src/cursor_mcp_plugin/manifest.json` 的 `networkAccess` 白名单
4. MCP server：在客户端配置里设 `env.FIGMA_RELAY_PORT=4000` 或传参 `--port=4000`（CLI 脚本同样读取 `FIGMA_RELAY_PORT`）

## 8. 常见现象速查

| 现象 | 先查 |
|---|---|
| 命令 20/30 秒超时 | 中继是否在跑、插件是否在线、频道是否一致 |
| `get_document_info` 只有 1 个页面 | 是否加载了本仓库的插件（旧插件不会加载全部页面） |
| MCP server 启动刷 `Socket error` | 中继没起；先起中继，server 会自动重连 |
| 插件显示已连接但命令全超时 | 看中继日志是否有 `broadcast to 1 peer(s)`；没有对端就是频道不一致 |
| 改名后文本节点 `name` 也变了 | Figma 默认行为（图层名跟随文本），需要固定名字就再调 `rename_node` |

更多见 [`PITFALLS.md`](PITFALLS.md)。
