import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run = promisify(execFile);
const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));

test('direct Actions preserves scalar JSON and isolates the validated session', async (t) => {
  const calls = [];
  let supportsActionsPointerPolicy = false;
  let stopped = false;
  const sessionId = '12345678-1234-4321-8321-123456789012';
  const sessionPath = '/session/' + sessionId;
  const actionsPath = sessionPath + '/actions';
  const server = createServer(async (req, res) => {
    if (stopped) {
      req.socket.destroy();
      return;
    }
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const route = req.method + ' ' + req.url;
    calls.push([route, Buffer.concat(chunks).toString('utf8')]);
    const responses = {
      'GET /status': {
        ready: true,
        supportsActionsPointerPolicy,
        message: 'UiAutomator2 Server is ready to accept commands',
        build: {version: 'mock', versionCode: 1},
      },
      'GET /sessions': [],
      'POST /session': {sessionId},
      ['POST ' + actionsPath]: {error: 'invalid argument', message: 'mock', stacktrace: 'mock'},
      ['DELETE ' + actionsPath]: null,
      ['DELETE ' + sessionPath]: null,
    };
    res.statusCode = route === 'POST ' + actionsPath ? 400 : 200;
    res.end(JSON.stringify({sessionId, value: responses[route]}));
    stopped = route === 'DELETE ' + sessionPath;
  });
  t.after(() => {
    server.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const env = {
    ...process.env,
    APPIUM_ACTIONS_URL: 'http://127.0.0.1:' + server.address().port,
    APPIUM_ACTIONS_START: '',
  };
  const replay = (options = env) => run(process.execPath, [runner, 'T-V-001'], {env: options});
  const verified = await run(process.execPath, [runner, '--verify'], {env});
  assert.match(verified.stdout, /Verified 53 HTTP cases/);

  const temp = mkdtempSync(join(tmpdir(), 'actions-runner-'));
  t.after(() => rmSync(temp, {recursive: true, force: true}));
  const wrongReader = join(temp, 'reader.mjs');
  writeFileSync(wrongReader, '// SHA-256 should fail before opening an HTTP connection.\n');
  await assert.rejects(replay({...env, APPIUM_ACTIONS_READER: wrongReader}), {code: 2});
  assert.deepEqual(calls, []);

  await assert.rejects(replay(), {code: 2});
  assert.deepEqual(calls.splice(0), [['GET /status', '']]);

  supportsActionsPointerPolicy = true;
  const result = await replay();
  assert.match(result.stdout, /Direct server HTTP matches: 1\/1/);
  assert.deepEqual(calls, [
    ['GET /status', ''],
    ['GET /sessions', ''],
    [
      'POST /session',
      JSON.stringify({
        capabilities: {alwaysMatch: {platformName: 'Android', 'appium:useNativePointerTypes': false}},
      }),
    ],
    ['POST ' + actionsPath, '7'],
    ['DELETE ' + actionsPath, ''],
    ['DELETE ' + sessionPath, ''],
  ]);
});
