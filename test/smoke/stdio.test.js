import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../../dist/index.js', import.meta.url));

function startServer() {
  const child = spawn(process.execPath, [ENTRY], {
    env: { ...process.env, TRANSPORT: 'stdio' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const rawLines = [];
  const messages = [];
  const unparseable = [];
  let pending = '';

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    pending += chunk;
    let newline;
    while ((newline = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      if (line.length === 0) continue;
      rawLines.push(line);
      try {
        messages.push(JSON.parse(line));
      } catch {
        unparseable.push(line);
      }
    }
  });

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  return { child, rawLines, messages, unparseable, stderr: () => stderr };
}

function waitForMessage(server, id, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = () => {
      const hit = server.messages.find((message) => message.id === id);
      if (hit) return resolve(hit);
      if (server.child.exitCode !== null) {
        return reject(
          new Error(
            `server exited with code ${server.child.exitCode} before answering id=${id}\n${server.stderr()}`,
          ),
        );
      }
      if (Date.now() > deadline) {
        return reject(
          new Error(
            `no response to id=${id} within ${timeoutMs}ms; stdout carried ${JSON.stringify(server.rawLines)}\n${server.stderr()}`,
          ),
        );
      }
      setTimeout(poll, 25);
    };
    poll();
  });
}

test('stdio transport answers JSON-RPC over newline-delimited stdout', async (t) => {
  assert.ok(existsSync(ENTRY), `${ENTRY} is missing - run "npm run build" first`);

  const server = startServer();
  t.after(() => {
    if (server.child.exitCode === null) server.child.kill('SIGKILL');
  });

  const send = (message) => server.child.stdin.write(`${JSON.stringify(message)}\n`);

  await t.test('initialize reports the protocol version and server name', async () => {
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'smoke-stdio', version: '1.0.0' },
      },
    });

    const response = await waitForMessage(server, 1);
    assert.equal(response.jsonrpc, '2.0');
    assert.ok(response.result.protocolVersion, 'initialize must negotiate a protocolVersion');
    assert.equal(response.result.serverInfo.name, 'languagetool-mcp-server');
  });

  await t.test('tools/list advertises the three LanguageTool tools', async () => {
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });

    const { result } = await waitForMessage(server, 2);
    assert.deepEqual(
      result.tools.map((tool) => tool.name).sort(),
      ['lt_check_text', 'lt_check_text_summary', 'lt_list_languages'],
    );
  });

  await t.test('stdout carries only JSON-RPC, one message per line', async () => {
    assert.ok(server.rawLines.length >= 2, `expected both responses, saw ${server.rawLines.length} line(s)`);
    assert.deepEqual(server.unparseable, [], 'every stdout line must parse as JSON');
    for (const message of server.messages) assert.equal(message.jsonrpc, '2.0');
  });
});
