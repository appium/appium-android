import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {request} from 'node:http';
import {isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {inspect, isDeepStrictEqual, promisify} from 'node:util';

const DISTRIBUTION = 'd7b0d38b3d4fe444be5ee6a93882cf94f0ff4512';
const LOCK_SHA256 = '03d8b2361918cd5287ad9f00328dcb99b14e4d4e08e71b3409b921574aff1d84';
const READER_SHA256 = 'e652c0d5c9c06474d1dfb9afc615d2d9a532104231d1fa950a6ce9291c377862';

const ids = (group, numbers) => numbers.map((number) => 'T-' + group + '-' + String(number).padStart(3, '0'));
const range = (first, last) => Array.from({length: last - first + 1}, (_, index) => first + index);
// The strict HTTP selection from appium-uiautomator2-driver at ed5b3003a9e3abe518231b3d095f5835ef3a9d12.
const FRESH = ['T-S-001', ...ids('V', range(1, 11))];
const STRICT = [
  ...FRESH,
  ...ids('V', [...range(12, 25), 27, 28, 29, 33]),
  ...ids('W', range(1, 9)),
  ...ids('K', [1, 3, 5, 6, 8, 9]),
  ...ids('M', range(1, 6)),
  ...ids('X', [4, 16]),
];
const FRONT_END_CASES = new Set(ids('V', [1, 2, 3, 4, 9, 10, 11]));
const SERVER_UNREACHABLE = new Set(['ECONNREFUSED', 'ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE']);
const runExecutable = promisify(execFile);

async function main([selection, ...extra]) {
  const verify = selection === '--verify';
  const list = selection === '--list';
  const fetch = selection === '--fetch';
  assert(
    extra.length === 0 && (!selection || verify || list || fetch || STRICT.includes(selection)),
    'Usage: node run.mjs [--verify | --list | --fetch | T-CASE-ID]',
  );

  const {vectors, identity} = await loadCorpus(fetch);
  const cases = selectCases(vectors, selection && STRICT.includes(selection) ? [selection] : STRICT);
  process.stdout.write(identity + '\n');
  if (list) {
    process.stdout.write(cases.map(({id}) => id).join('\n') + '\n');
    return;
  }
  if (fetch || verify) {
    process.stdout.write('Verified ' + cases.length + ' HTTP cases.\n');
    return;
  }

  const {APPIUM_ACTIONS_URL: url, APPIUM_ACTIONS_START: start} = process.env;
  const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(url ?? '');
  assert(match && Number(match[1]) <= 65535, 'Set APPIUM_ACTIONS_URL to the disposable loopback forward');
  assert(
    start ? isAbsolute(start) : cases.length === 1,
    'Set APPIUM_ACTIONS_START to an absolute executable path for a suite run',
  );
  const http = (method, path, body, timeout) => send(Number(match[1]), method, path, body, timeout);

  let matched = 0;
  for (const actionCase of cases) {
    if (start) {
      await waitForServer(http, false);
      await runExecutable(start, [actionCase.id], {timeout: 30_000});
      await waitForServer(http, true);
    }
    await checkServer(http);
    if (await runCase(http, actionCase)) {
      matched += 1;
    }
    await waitForServer(http, false);
  }
  process.stdout.write('Direct server HTTP matches: ' + matched + '/' + cases.length + '\n');
  process.exitCode = matched === cases.length ? 0 : 1;
}

async function loadCorpus(fetch) {
  const {APPIUM_ACTIONS_EXPORT: directory, APPIUM_ACTIONS_READER: readerPath} = process.env;
  assert(directory && readerPath, 'Set APPIUM_ACTIONS_EXPORT and APPIUM_ACTIONS_READER');
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const lockBytes = readFileSync(new URL('./actions.lock.json', import.meta.url));
  assert.equal(digest(lockBytes), LOCK_SHA256, 'Pinned Actions lock SHA-256 mismatch');
  const lock = JSON.parse(lockBytes.toString('utf8'));
  const bytes = readFileSync(readerPath);
  assert.equal(digest(bytes), READER_SHA256, 'Pinned Actions reader SHA-256 mismatch');
  const source = Buffer.concat([bytes, Buffer.from('\n//# sourceURL=appium-actions-consumer.mjs')]);
  const reader = await import('data:text/javascript;base64,' + source.toString('base64'));
  const result = fetch ? reader.fetchActions(DISTRIBUTION, directory, lock) : reader.loadActions(directory, lock);
  const provenance = fetch ? 'fetched distribution' : 'configured distribution (Git provenance unchecked)';
  const identity = [
    lock.corpusRevision,
    provenance + ' ' + DISTRIBUTION,
    'acceptance ' + lock.acceptanceCommit,
    'corpus SHA-256 ' + lock.corpusSha256,
    'review ledger SHA-256 ' + lock.ledgerSha256,
    result.specification.url + ' SHA-256 ' + lock.specificationSha256,
  ].join(' | ');
  return {...result, identity};
}

function selectCases(vectors, selected) {
  const byId = new Map(vectors.map((vector) => [vector.id, vector]));
  return selected.map((id) => {
    const vector = byId.get(id);
    assert(
      vector?.status === 'accepted' && vector.scope === 'command' && vector.context === 'open',
      id + ': expected an accepted open-context command',
    );
    assert(!Object.hasOwn(vector, 'localCase'), id + ': linked algorithm cannot supply an HTTP verdict');
    const conditions =
      id === 'T-V-019'
        ? 'Open context, no prompt, idle queue. Assume "ab" consists of two code points and two separate grapheme clusters.'
        : /^(First use in an open|Open) context, no prompt, idle queue\.$/;
    if (typeof conditions === 'string') {
      assert.equal(vector.conditions, conditions, id);
    } else {
      assert.match(vector.conditions, conditions, id);
    }
    const {sources, cancel} = vector.initial;
    const initialSources = Object.entries(sources);
    assert.deepEqual(cancel, [], id + ': expected no held input');
    assert.equal(initialSources.length === 0, FRESH.includes(id), id + ': unexpected initial sources');
    const setup = initialSources.map(([sourceId, source]) => {
      const {type} = source;
      assert(['key', 'none', 'wheel'].includes(type), id + ': unsupported setup type');
      const idle = type === 'key' ? {type, pressed: [], alt: false, ctrl: false, shift: false, meta: false} : {type};
      assert.deepEqual(source, idle, id + ': expected an idle source');
      return {id: sourceId, type, actions: []};
    });
    assert(vector.steps.length > 0, id + ': missing steps');
    for (const {request, response} of vector.steps) {
      assert(request?.method === 'POST' && Object.hasOwn(request, 'body'), id + ': unsupported request');
      assert(response && Number.isInteger(response.status), id + ': missing HTTP status');
      assert(
        (response.kind === 'success' && Object.hasOwn(response, 'value')) ||
          (response.kind === 'error' &&
            typeof response.error === 'string' &&
            Array.isArray(response.stringFields) &&
            response.stringFields.every((field) => typeof field === 'string')),
        id + ': missing resolved response',
      );
    }
    return {id, setup, steps: vector.steps};
  });
}

async function checkServer(http) {
  const status = await http('GET', '/status');
  const value = status.body?.value;
  assert(
    status.status === 200 &&
      value?.ready === true &&
      value.supportsActionsPointerPolicy === true &&
      value.message === 'UiAutomator2 Server is ready to accept commands' &&
      typeof value.build?.version === 'string' &&
      Number.isInteger(value.build.versionCode),
    'Expected ready UiAutomator2 instrumentation with Actions pointer policy',
  );
  const sessions = await http('GET', '/sessions');
  assert.equal(sessions.status, 200, 'GET /sessions failed');
  assert.deepEqual(sessions.body?.value, [], 'Expected a fresh instrumentation server without a session');
}

async function runCase(http, {id, setup, steps}) {
  process.stdout.write(id + (FRONT_END_CASES.has(id) ? ' (Appium front-end validation can differ)' : '') + '\n');
  const creation = await http('POST', '/session', {
    capabilities: {alwaysMatch: {platformName: 'Android', 'appium:useNativePointerTypes': false}},
  });
  const sessionId = creation.body?.value?.sessionId;
  assert(
    creation.status === 200 &&
      typeof sessionId === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sessionId) &&
      creation.body.sessionId === sessionId,
    id + ': direct session creation is unconfirmed. Stop the instrumentation before retrying',
  );
  const session = '/session/' + sessionId;
  const endpoint = session + '/actions';
  let failure;
  let matched = true;
  try {
    if (setup.length) {
      expectEmpty(await http('POST', endpoint, {actions: setup}), id + ': idle setup');
    }
    for (const [index, {request, response}] of steps.entries()) {
      const actual = await http(request.method, endpoint, request.body);
      const result = id + ' step ' + (index + 1) + ': HTTP ' + actual.status + ' ' + outcome(actual.body);
      const difference = compareResponse(response, actual);
      if (difference) {
        process.stderr.write(result + ' | ' + difference + '\n');
        matched = false;
        break;
      }
      process.stdout.write(result + ' | match\n');
    }
  } catch (error) {
    failure = error;
  }
  const errors = failure ? [failure] : [];
  for (const [path, operation] of [
    [endpoint, 'release actions'],
    [session, 'delete session'],
  ]) {
    try {
      expectEmpty(await http('DELETE', path), id + ': ' + operation);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) {
    throw new AggregateError(errors, id + ': stopped after an operation failed. Check instrumentation before retrying');
  }
  return matched;
}

function compareResponse(expected, {status, body}) {
  if (expected.status !== status) {
    return (
      'expected HTTP ' + expected.status + ' ' + (expected.kind === 'error' ? expected.error : inspect(expected.value))
    );
  }
  if (!body || !Object.hasOwn(body, 'value')) {
    return 'missing response value';
  }
  const {value} = body;
  if (expected.kind === 'success') {
    return isDeepStrictEqual(value, expected.value) ? undefined : 'expected value ' + inspect(expected.value);
  }
  if (!value || !Object.hasOwn(value, 'error') || value.error !== expected.error) {
    return 'expected value.error ' + expected.error;
  }
  const field = expected.stringFields.find((name) => !Object.hasOwn(value, name) || typeof value[name] !== 'string');
  return field === undefined ? undefined : 'expected value.' + field + ' to be a string';
}

function outcome(body) {
  return typeof body?.value?.error === 'string' ? body.value.error : inspect(body?.value, {depth: 0});
}

function expectEmpty(response, operation) {
  assert(
    response.status === 200 && response.body?.value === null,
    operation + ': expected HTTP 200 null, received HTTP ' + response.status + ' ' + outcome(response.body),
  );
}

async function waitForServer(http, running) {
  const deadline = Date.now() + (running ? 45_000 : 15_000);
  while (Date.now() < deadline) {
    try {
      await http('GET', '/status', undefined, 1000);
      if (running) {
        return;
      }
    } catch (error) {
      if (SERVER_UNREACHABLE.has(error.cause?.code)) {
        if (!running) {
          return;
        }
      } else if (error.cause?.code !== 'ABORT_ERR') {
        throw error;
      }
    }
    await delay(200);
  }
  throw new Error('Timed out waiting for the direct HTTP server to ' + (running ? 'start' : 'stop'));
}

function send(port, method, path, body, timeout = 20_000) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers =
    payload === undefined
      ? undefined
      : {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(payload),
        };
  return new Promise((resolve, reject) => {
    const fail = (cause) => reject(new Error(method + ' ' + path + ': transport failed', {cause}));
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers,
        agent: false,
        signal: AbortSignal.timeout(timeout),
      },
      async (response) => {
        let text = '';
        response.setEncoding('utf8');
        try {
          for await (const chunk of response) {
            text += chunk;
          }
        } catch (cause) {
          fail(cause);
          return;
        }
        try {
          resolve({status: response.statusCode, body: JSON.parse(text)});
        } catch (cause) {
          reject(new Error(method + ' ' + path + ': invalid JSON at HTTP ' + response.statusCode, {cause}));
        }
      },
    );
    req.on('error', fail);
    req.end(payload);
  });
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(inspect(error, {depth: 4}) + '\n');
  process.exitCode = 2;
}
