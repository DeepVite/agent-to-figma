# Claude Code

```bash
claude mcp add agent-to-figma -- node /absolute/path/to/agent-to-figma/dist/server.js
```

或者写进项目根目录的 `.mcp.json`（`bash scripts/setup.sh` 会自动生成）：

```json
{
  "mcpServers": {
    "agent-to-figma": {
      "command": "node",
      "args": ["/absolute/path/to/agent-to-figma/dist/server.js"]
    }
  }
}
```

把 `/absolute/path/to/agent-to-figma` 换成你 clone 的仓库路径。不要用上游 npx 包：它没有本仓库的插件补丁和 4 个重建工具。

启动后：

1. 确认中继已运行（`npm run relay`）
2. 在 Figma 桌面版运行 **Agent to Figma** 插件
3. 在 Claude Code 里直接调用 `get_document_info` 验证（单画布自动发现并连入；若同时打开多个 Figma 文件，先调用 `list_channels` 确认目标文档名，再调用 `join_channel(<频道>)`）
