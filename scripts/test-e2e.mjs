#!/usr/bin/env node
// End-to-end test suite for Agent to Figma:
//   Phase 1: Relay protocol self-test (node-relay/test-relay.mjs) on an isolated random port
//   Phase 2: Real MCP server (dist/server.js) + CLI (send-command.mjs / batch-replace.mjs)
//            against mock Figma plugin peers over an isolated random-port relay
//
// Usage:
//   node scripts/test-e2e.mjs              # Run Phase 1 + Phase 2 (default for `npm test`)
//   node scripts/test-e2e.mjs --e2e-only   # Run Phase 2 only

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RELAY_SCRIPT = path.join(ROOT, "node-relay", "socket.mjs");
const RELAY_TEST_SCRIPT = path.join(ROOT, "node-relay", "test-relay.mjs");
const SEND_CMD_SCRIPT = path.join(ROOT, "node-relay", "send-command.mjs");
const BATCH_REPLACE_SCRIPT = path.join(ROOT, "node-relay", "batch-replace.mjs");
const MCP_SERVER_SCRIPT = path.join(ROOT, "dist", "server.js");

const E2E_ONLY = process.argv.includes("--e2e-only");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForRelay(port, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) return;
    } catch {
      // Relay still starting
    }
    await sleep(80);
  }
  throw new Error(`Relay on 127.0.0.1:${port} did not become ready within ${timeoutMs}ms`);
}

async function startRelay(port) {
  const logs = [];
  const proc = spawn(process.execPath, [RELAY_SCRIPT], {
    cwd: ROOT,
    env: { ...process.env, FIGMA_RELAY_PORT: String(port), FIGMA_RELAY_HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => logs.push(d.toString()));
  proc.stderr.on("data", (d) => logs.push(d.toString()));

  try {
    await waitForRelay(port);
  } catch (err) {
    proc.kill();
    throw new Error(`${err.message}\nRelay logs:\n${logs.join("")}`);
  }

  return {
    port,
    proc,
    logs,
    async stop() {
      if (proc.exitCode !== null) return;
      proc.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        proc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

function runNodeScript(scriptPath, args = [], envExtra = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [scriptPath, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...envExtra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Script ${path.basename(scriptPath)} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    proc.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function connectMockPlugin(port, { channel, docName, pageName = "Page 1", role = "plugin" }) {
  const state = {
    channel,
    docName,
    pageName,
    pages: [
      { id: "0:1", name: pageName, childCount: 1 },
      { id: "0:2", name: "Assets", childCount: 0 },
    ],
    texts: [
      { id: "10:1", pageName, characters: "Visit https://old.example.com/docs" },
      { id: "10:2", pageName: "Assets", characters: "Keep https://keep.example.com" },
    ],
    receivedCommands: [],
  };

  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  const joinedPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Mock plugin join timed out (${channel})`)), 3000);
    const onMsg = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "system" && msg.message?.result === `Connected to channel: ${channel}`) {
        clearTimeout(timer);
        ws.off("message", onMsg);
        resolve();
      }
    };
    ws.on("message", onMsg);
  });

  ws.on("message", (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (data.type !== "broadcast" || data.sender !== "peer" || !data.message?.command) {
      return;
    }

    const { id, command, params = {} } = data.message;
    state.receivedCommands.push({ command, params });

    let result;
    if (command === "get_document_info") {
      result = {
        name: state.pageName,
        id: "0:1",
        type: "PAGE",
        children: [{ id: "1:1", name: "Hero Frame", type: "FRAME" }],
        currentPage: { id: "0:1", name: state.pageName, childCount: 1 },
        pages: state.pages,
      };
    } else if (command === "get_selection") {
      result = {
        selectionCount: 0,
        selection: [],
      };
    } else if (command === "create_page") {
      const name = params.name || "Untitled";
      const page = { id: `0:${state.pages.length + 1}`, name, childCount: 0 };
      state.pages.push(page);
      state.pageName = name;
      result = { id: page.id, name: page.name, currentPage: true };
    } else if (command === "create_frame") {
      result = {
        id: "99:1",
        name: params.name || "Frame",
        x: params.x ?? 0,
        y: params.y ?? 0,
        width: params.width ?? 100,
        height: params.height ?? 100,
      };
    } else if (command === "scan_all_text") {
      const needle = params.contains || "";
      const matches = state.texts.filter((t) => !needle || t.characters.includes(needle));
      result = { matchCount: matches.length, matches };
    } else if (command === "set_text_content") {
      const target = state.texts.find((t) => t.id === params.nodeId);
      if (target) target.characters = params.text;
      result = { id: params.nodeId, name: target?.id || params.nodeId, characters: params.text };
    } else {
      result = { ok: true, command, params };
    }

    ws.send(
      JSON.stringify({
        id,
        type: "message",
        channel,
        message: { id, result },
      })
    );
  });

  const joinPayload = { type: "join", channel, id: `join-${channel}` };
  if (role) joinPayload.role = role;
  if (docName !== undefined || pageName !== undefined) {
    joinPayload.meta = {};
    if (docName !== undefined) joinPayload.meta.docName = docName;
    if (pageName !== undefined) joinPayload.meta.pageName = pageName;
  }
  ws.send(JSON.stringify(joinPayload));
  await joinedPromise;

  return {
    ws,
    state,
    updateMeta(meta) {
      if (meta.docName !== undefined) state.docName = meta.docName;
      if (meta.pageName !== undefined) state.pageName = meta.pageName;
      ws.send(JSON.stringify({ type: "update_meta", channel, meta }));
    },
    async close() {
      if (ws.readyState === WebSocket.CLOSED) return;
      await new Promise((resolve) => {
        ws.once("close", resolve);
        ws.close();
      });
      await sleep(60);
    },
  };
}

async function createMcpClient(port) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_SERVER_SCRIPT, `--port=${port}`],
    env: { ...process.env, FIGMA_RELAY_PORT: String(port) },
    stderr: "pipe",
  });
  const stderrChunks = [];
  if (transport.stderr) {
    transport.stderr.on("data", (d) => stderrChunks.push(d.toString()));
  }
  const client = new Client({ name: "agent-to-figma-e2e", version: "1.0.0" }, { capabilities: {} });
  await client.connect(transport);

  return {
    client,
    transport,
    stderrChunks,
    async callToolText(name, args = {}) {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content || [])
        .filter((item) => item.type === "text")
        .map((item) => item.text)
        .join("\n");
      return { res, text };
    },
    async close() {
      await client.close();
    },
  };
}

const results = [];
async function test(label, fn) {
  const t0 = Date.now();
  try {
    await fn();
    const ms = Date.now() - t0;
    results.push({ label, ok: true, ms });
    console.log(`[e2e] PASS (${ms}ms): ${label}`);
  } catch (err) {
    const ms = Date.now() - t0;
    results.push({ label, ok: false, ms, err });
    console.error(`[e2e] FAIL (${ms}ms): ${label}`);
    console.error(`      ${err instanceof Error ? err.stack || err.message : String(err)}`);
  }
}

async function main() {
  if (!fs.existsSync(MCP_SERVER_SCRIPT)) {
    throw new Error(`Missing ${MCP_SERVER_SCRIPT}. Run "npm run build" first.`);
  }

  // Phase 1: Relay protocol self-test on an isolated random port
  if (!E2E_ONLY) {
    await test("Phase 1: Relay self-test (node-relay/test-relay.mjs)", async () => {
      const relayPort = await getFreePort();
      const relay = await startRelay(relayPort);
      try {
        const res = await runNodeScript(RELAY_TEST_SCRIPT, [], {
          FIGMA_RELAY_PORT: String(relayPort),
        });
        assert.equal(
          res.code,
          0,
          `test-relay.mjs exited with ${res.code}\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
        );
        assert.match(res.stdout, /=== PASS ===/);
      } finally {
        await relay.stop();
      }
    });
  }

  // Phase 2: MCP + CLI end-to-end scenarios against an isolated random-port relay
  const port = await getFreePort();
  const relay = await startRelay(port);
  const cleanupHandles = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-to-figma-e2e-"));

  try {
    const mcp = await createMcpClient(port);
    cleanupHandles.push(() => mcp.close());

    await test("MCP: exposes 45 tools including list_channels & rebuilt tools", async () => {
      const { tools } = await mcp.client.listTools();
      const names = new Set(tools.map((t) => t.name));
      assert.equal(tools.length, 45, `Expected 45 MCP tools, got ${tools.length}`);
      for (const required of [
        "list_channels",
        "join_channel",
        "get_document_info",
        "set_image_fill",
        "rename_node",
        "create_section",
        "set_parent",
      ]) {
        assert.ok(names.has(required), `Missing expected MCP tool: ${required}`);
      }
    });

    await test("0 canvases: MCP & CLI fail fast without hanging", async () => {
      const ls = await mcp.callToolText("list_channels");
      const parsed = JSON.parse(ls.text);
      assert.equal(parsed.activeCanvasCount, 0);

      const doc = await mcp.callToolText("get_document_info");
      assert.match(doc.text, /no active Figma plugin canvas/i);

      const cli = await runNodeScript(
        SEND_CMD_SCRIPT,
        ["auto", "get_document_info", "{}"],
        { FIGMA_RELAY_PORT: String(port) }
      );
      assert.equal(cli.code, 2);
      assert.match(cli.stderr, /no active Figma plugin canvas/i);
    });

    const pluginAlpha = await connectMockPlugin(port, {
      channel: "alpha001",
      docName: "Doc Alpha",
      pageName: "Home",
    });
    cleanupHandles.push(() => pluginAlpha.close());

    await test("Single canvas: MCP auto-discovers & joins on get_document_info", async () => {
      const ls = await mcp.callToolText("list_channels");
      const lsData = JSON.parse(ls.text);
      assert.equal(lsData.activeCanvasCount, 1);
      assert.equal(lsData.activeCanvases[0].channel, "alpha001");
      assert.equal(lsData.activeCanvases[0].docName, "Doc Alpha");

      const doc = await mcp.callToolText("get_document_info");
      const docData = JSON.parse(doc.text);
      assert.equal(docData.channel, "alpha001");
      assert.equal(docData.documentName, "Doc Alpha");
      assert.equal(docData.name, "Home");
      assert.equal(docData.pages.length, 2);

      pluginAlpha.updateMeta({ pageName: "Detail" });
      await sleep(80);
      const ls2 = JSON.parse((await mcp.callToolText("list_channels")).text);
      assert.equal(ls2.activeCanvases[0].pageName, "Detail");
    });

    await test("Single canvas: CLI send-command (auto + @params.json) & batch-replace", async () => {
      const resInfo = await runNodeScript(
        SEND_CMD_SCRIPT,
        ["auto", "get_document_info", "{}"],
        { FIGMA_RELAY_PORT: String(port) }
      );
      assert.equal(resInfo.code, 0, resInfo.stderr);
      const parsedInfo = JSON.parse(resInfo.stdout);
      assert.equal(parsedInfo.name, "Detail");

      const paramsFile = path.join(tmpDir, "create-page.json");
      fs.writeFileSync(paramsFile, JSON.stringify({ name: "中文测试页" }), "utf8");
      const resPage = await runNodeScript(
        SEND_CMD_SCRIPT,
        ["auto", "create_page", `@${paramsFile}`],
        { FIGMA_RELAY_PORT: String(port) }
      );
      assert.equal(resPage.code, 0, resPage.stderr);
      const parsedPage = JSON.parse(resPage.stdout);
      assert.equal(parsedPage.name, "中文测试页");

      const resBatch = await runNodeScript(
        BATCH_REPLACE_SCRIPT,
        ["auto", "old.example.com", "new.example.com"],
        { FIGMA_RELAY_PORT: String(port) }
      );
      assert.equal(resBatch.code, 0, resBatch.stderr);
      assert.match(resBatch.stdout, /Remaining matches: 0/);
      assert.equal(pluginAlpha.state.texts[0].characters, "Visit https://new.example.com/docs");
    });

    let pluginAlphaReopen = null;
    await test("NO_PEER self-heal (R2): same-document plugin restart switches automatically", async () => {
      await pluginAlpha.close();
      pluginAlphaReopen = await connectMockPlugin(port, {
        channel: "alpha002",
        docName: "Doc Alpha",
        pageName: "Reopened Page",
      });
      cleanupHandles.push(() => pluginAlphaReopen.close());

      const t0 = Date.now();
      const doc = await mcp.callToolText("get_document_info");
      const elapsed = Date.now() - t0;
      const docData = JSON.parse(doc.text);
      assert.equal(docData.channel, "alpha002");
      assert.equal(docData.documentName, "Doc Alpha");
      assert.equal(docData.name, "Reopened Page");
      assert.ok(elapsed < 4000, `Expected fast self-heal (<4s), took ${elapsed}ms`);
    });

    const pluginBeta = await connectMockPlugin(port, {
      channel: "beta001",
      docName: "Doc Beta",
      pageName: "Cover",
    });
    cleanupHandles.push(() => pluginBeta.close());

    await test("Multi-canvas: fresh MCP & CLI auto refuse to guess; explicit channel succeeds", async () => {
      const mcp2 = await createMcpClient(port);
      cleanupHandles.push(() => mcp2.close());

      const refused = await mcp2.callToolText("get_document_info");
      assert.match(refused.text, /Multiple Figma canvases/i);
      assert.match(refused.text, /Doc Alpha/);
      assert.match(refused.text, /Doc Beta/);

      const cliAuto = await runNodeScript(
        SEND_CMD_SCRIPT,
        ["auto", "get_document_info", "{}"],
        { FIGMA_RELAY_PORT: String(port) }
      );
      assert.equal(cliAuto.code, 2);
      assert.match(cliAuto.stderr, /Multiple active Figma canvases/i);
      assert.match(cliAuto.stderr, /Doc Alpha/);
      assert.match(cliAuto.stderr, /Doc Beta/);

      const joinBeta = await mcp2.callToolText("join_channel", { channel: "beta001" });
      assert.match(joinBeta.text, /Successfully joined channel: beta001/);
      assert.match(joinBeta.text, /Doc Beta/);

      const betaDoc = JSON.parse((await mcp2.callToolText("get_document_info")).text);
      assert.equal(betaDoc.channel, "beta001");
      assert.equal(betaDoc.documentName, "Doc Beta");
      assert.equal(betaDoc.name, "Cover");

      const cliExplicit = await runNodeScript(
        SEND_CMD_SCRIPT,
        ["beta001", "get_document_info", "{}"],
        { FIGMA_RELAY_PORT: String(port) }
      );
      assert.equal(cliExplicit.code, 0, cliExplicit.stderr);
      assert.equal(JSON.parse(cliExplicit.stdout).name, "Cover");
    });

    await test("Explicit join_channel on empty channel returns warning with active canvases", async () => {
      const mcp3 = await createMcpClient(port);
      cleanupHandles.push(() => mcp3.close());

      const res = await mcp3.callToolText("join_channel", { channel: "ghost999" });
      assert.match(res.text, /WARNING: no Figma plugin is currently connected/i);
      assert.match(res.text, /Doc Alpha/);
      assert.match(res.text, /Doc Beta/);
    });

    await test("NO_PEER self-heal (R2): different document refuses silent switch & blocks write", async () => {
      // mcp is currently joined to alpha002 ("Doc Alpha"); close alpha002 so ONLY beta001 ("Doc Beta") remains.
      await pluginAlphaReopen.close();
      const betaCountBefore = pluginBeta.state.receivedCommands.length;

      const blocked = await mcp.callToolText("create_frame", {
        x: 0,
        y: 0,
        width: 120,
        height: 80,
        name: "Must Not Write To Beta",
      });
      assert.match(blocked.text, /Doc Alpha/);
      assert.match(blocked.text, /Doc Beta/);
      assert.match(blocked.text, /join_channel\("beta001"\)/);
      assert.equal(
        pluginBeta.state.receivedCommands.length,
        betaCountBefore,
        "Doc Beta must receive ZERO commands when R2 blocks cross-document self-heal"
      );
    });

    await test("NO_PEER self-heal (R2): unknown next document refuses silent switch", async () => {
      const mcpUnknown = await createMcpClient(port);
      cleanupHandles.push(() => mcpUnknown.close());

      const joined = await mcpUnknown.callToolText("join_channel", { channel: "beta001" });
      assert.match(joined.text, /Successfully joined channel: beta001/);

      await pluginBeta.close();
      const pluginUnnamed = await connectMockPlugin(port, {
        channel: "anon001",
        docName: "",
        pageName: "Scratch",
      });
      cleanupHandles.push(() => pluginUnnamed.close());

      const blocked = await mcpUnknown.callToolText("create_frame", {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        name: "Must Not Write To Unnamed",
      });
      assert.match(blocked.text, /Doc Beta/);
      assert.match(blocked.text, /join_channel\("anon001"\)/);
      assert.equal(
        pluginUnnamed.state.receivedCommands.length,
        0,
        "Unnamed canvas must receive ZERO commands when R2 blocks unknown-doc self-heal"
      );
      await pluginUnnamed.close();
    });

    await test("R7 & R9: first write tool reports auto-connected doc once; get_document_info uses live page", async () => {
      const pluginGamma = await connectMockPlugin(port, {
        channel: "gamma001",
        docName: "Doc Gamma",
        pageName: "Initial Page",
      });
      cleanupHandles.push(() => pluginGamma.close());

      const mcpFresh = await createMcpClient(port);
      cleanupHandles.push(() => mcpFresh.close());

      // R7: Very first tool is a write tool (create_frame) -> must report auto-connected document
      const firstWrite = await mcpFresh.callToolText("create_frame", {
        x: 0,
        y: 0,
        width: 240,
        height: 120,
        name: "First Card",
      });
      assert.match(firstWrite.text, /Created frame "First Card"/);
      assert.match(firstWrite.text, /已自动连接 《Doc Gamma》/);
      assert.match(firstWrite.text, /gamma001/);

      // Second write tool should NOT repeat the one-shot auto-join notice
      const secondWrite = await mcpFresh.callToolText("create_frame", {
        x: 0,
        y: 160,
        width: 240,
        height: 120,
        name: "Second Card",
      });
      assert.match(secondWrite.text, /Created frame "Second Card"/);
      assert.doesNotMatch(secondWrite.text, /已自动连接/);

      // R9: Switch page inside plugin WITHOUT sending update_meta -> get_document_info must still return live page
      const docBefore = JSON.parse((await mcpFresh.callToolText("get_document_info")).text);
      assert.equal(docBefore.name, "Initial Page");
      assert.equal(docBefore.currentPage.name, "Initial Page");

      pluginGamma.state.pageName = "Live Switched Page";
      const docAfter = JSON.parse((await mcpFresh.callToolText("get_document_info")).text);
      assert.equal(docAfter.name, "Live Switched Page");
      assert.equal(docAfter.currentPage.name, "Live Switched Page");

      await pluginGamma.close();
    });
  } finally {
    for (const fn of cleanupHandles.reverse()) {
      try {
        await fn();
      } catch {
        // Ignore cleanup errors
      }
    }
    await relay.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Phase 3: R8 isolated relay test (stale untagged old MCP vs genuine legacy-only plugin)
  const portR8 = await getFreePort();
  const relayR8 = await startRelay(portR8);
  const cleanupR8 = [];
  try {
    await test("R8: untagged stale client ignored when any tagged client exists; legacy-only plugin still works", async () => {
      // 1) Stale untagged client (e.g. old MCP) + a tagged MCP client on another channel, 0 plugins
      const staleLegacy = await connectMockPlugin(portR8, {
        channel: "staleold",
        docName: undefined,
        pageName: undefined,
        role: null,
      });
      cleanupR8.push(() => staleLegacy.close());

      const taggedMcpSocket = new WebSocket(`ws://127.0.0.1:${portR8}`);
      await new Promise((resolve, reject) => {
        taggedMcpSocket.once("open", resolve);
        taggedMcpSocket.once("error", reject);
      });
      cleanupR8.push(async () => {
        if (taggedMcpSocket.readyState !== WebSocket.CLOSED) {
          await new Promise((resolve) => {
            taggedMcpSocket.once("close", resolve);
            taggedMcpSocket.close();
          });
        }
      });
      taggedMcpSocket.send(
        JSON.stringify({ type: "join", channel: "mcp-only-ch", id: "j-mcp", role: "mcp" })
      );
      await sleep(100);

      const mcpR8 = await createMcpClient(portR8);
      cleanupR8.push(() => mcpR8.close());

      const lsWithTagged = JSON.parse((await mcpR8.callToolText("list_channels")).text);
      assert.equal(
        lsWithTagged.activeCanvasCount,
        0,
        "Stale untagged client must NOT be treated as a canvas when tagged clients exist on relay"
      );

      const docBlocked = await mcpR8.callToolText("get_document_info");
      assert.match(docBlocked.text, /no active Figma plugin canvas/i);

      const cliBlocked = await runNodeScript(
        SEND_CMD_SCRIPT,
        ["auto", "get_document_info", "{}"],
        { FIGMA_RELAY_PORT: String(portR8) }
      );
      assert.equal(cliBlocked.code, 2);
      assert.match(cliBlocked.stderr, /no active Figma plugin canvas/i);

      // 2) Close the tagged MCP socket so ONLY the untagged legacy plugin remains -> fallback activates
      await new Promise((resolve) => {
        taggedMcpSocket.once("close", resolve);
        taggedMcpSocket.close();
      });
      await sleep(100);

      const lsLegacyOnly = JSON.parse((await mcpR8.callToolText("list_channels")).text);
      assert.equal(lsLegacyOnly.activeCanvasCount, 1);
      assert.equal(lsLegacyOnly.activeCanvases[0].channel, "staleold");
    });
  } finally {
    for (const fn of cleanupR8.reverse()) {
      try {
        await fn();
      } catch {
        // Ignore cleanup errors
      }
    }
    await relayR8.stop();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\n=== E2E SUMMARY: ${passed}/${results.length} passed, ${failed} failed ===`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("[e2e] FATAL:", err);
  process.exit(1);
});
