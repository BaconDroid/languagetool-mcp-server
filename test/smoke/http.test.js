import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../../dist/index.js', import.meta.url));

function pickPort() {
  return 20000 + Math.floor(Math.random() * 20001);
}

function startServer(port) {
  const child = spawn(process.execPath, [ENTRY], {
    env: { ...process.env, TRANSPORT: 'http', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  return { child, stderr: () => stderr };
}

async function waitForHealth(baseUrl, server, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let last = 'no attempt was made';

  while (Date.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new Error(
        `server exited with code ${server.child.exitCode} before /health answered\n${server.stderr()}`,
      );
    }
    try {
      const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200) return response;
      last = `GET /health returned ${response.status}`;
    } catch (err) {
      last = `GET /health failed: ${err.message}`;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`server never became healthy within ${timeoutMs}ms (${last})\n${server.stderr()}`);
}

test('http transport serves /health and answers MCP over POST /mcp', async (t) => {
  assert.ok(existsSync(ENTRY), `${ENTRY} is missing - run "npm run build" first`);

  const port = pickPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = startServer(port);
  t.after(() => {
    if (server.child.exitCode === null) server.child.kill('SIGKILL');
  });

  await t.test('GET /health reports the server as ready', async () => {
    const response = await waitForHealth(baseUrl, server);
    assert.deepEqual(await response.json(), { status: 'ok', server: 'languagetool-mcp-server' });
  });

  await t.test('POST /mcp answers initialize with a JSON-RPC result', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'smoke-http', version: '1.0.0' },
        },
      }),
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.jsonrpc, '2.0');
    assert.ok(payload.result.protocolVersion, 'initialize must negotiate a protocolVersion');
    assert.equal(payload.result.serverInfo.name, 'languagetool-mcp-server');
  });

  await t.test('GET /mcp falls through to 404 rather than a spec 405', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      headers: { Accept: 'application/json, text/event-stream' },
    });
    assert.equal(response.status, 404, `GET /mcp returned ${response.status}`);
  });
});
