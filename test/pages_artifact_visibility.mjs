import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/wait-for-pages-artifact.mjs', import.meta.url));
const expectedPath = '/repos/example/gamecast/actions/runs/123/artifacts?name=github-pages';
const pageArtifact = { id: 456, name: 'github-pages', expired: false };

async function withApi(t, reply, overrides = {}) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push([request.method, request.url, request.headers.authorization]);
    const { status = 200, body } = reply(requests.length);
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const result = exec(process.execPath, [script], {
    env: {
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
      GITHUB_REPOSITORY: 'example/gamecast',
      GITHUB_RUN_ID: '123',
      GH_TOKEN: 'test-token',
      PAGES_ARTIFACT_ID: '456',
      ...overrides,
    },
    timeout: 20_000,
  });
  return { requests, result };
}

test('waits for the exact current artifact after a successful upload', async t => {
  const { requests, result } = await withApi(t, n => ({
    body: { artifacts: n === 1 ? [] : n === 2 ? [{ ...pageArtifact, id: 999 }] : [pageArtifact] },
  }));
  const { stdout } = await result;
  assert.match(stdout, /artifact 456 is visible for run 123/);
  assert.deepEqual(requests, Array.from({ length: 3 }, () => ['GET', expectedPath, 'Bearer test-token']));
});

test('fails closed without selecting a different, expired, or duplicate artifact', async t => {
  const { requests, result } = await withApi(t, n => ({
    body: { artifacts: n <= 2 ? [{ ...pageArtifact, id: 999 }] :
      n <= 4 ? [{ ...pageArtifact, expired: true }] : [pageArtifact, { ...pageArtifact, id: 999 }] },
  }));
  await assert.rejects(result, error => error.code === 1 && /after 6 checks; deployment was not started/.test(error.stderr));
  assert.equal(requests.length, 6);
});

test('fails immediately for a missing upload ID or unauthorized listing', async t => {
  const absent = await withApi(t, () => ({ body: { artifacts: [pageArtifact] } }), { PAGES_ARTIFACT_ID: '' });
  await assert.rejects(absent.result, error => error.code === 1 && /artifact ID from the Pages upload/.test(error.stderr));
  assert.equal(absent.requests.length, 0);

  const denied = await withApi(t, () => ({ status: 403, body: { message: 'Forbidden' } }));
  await assert.rejects(denied.result, error => error.code === 1 && /HTTP 403/.test(error.stderr));
  assert.equal(denied.requests.length, 1);
});
