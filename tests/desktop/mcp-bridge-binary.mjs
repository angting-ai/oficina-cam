// @ts-check
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHmac, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {homedir} from 'node:os';
import {isAbsolute, join, resolve} from 'node:path';
import {createInterface} from 'node:readline';

// Windows resolves the real roaming profile even with a redirected environment.
if (process.env.CI !== 'true') {
  console.error('Refusing to run outside CI.');
  process.exit(1);
}
assert.equal(process.argv.length, 3, 'Pass the release executable path.');
const binary = resolve(process.argv[2]);
const windows = process.platform === 'win32';
if (windows) {
  const pe = readFileSync(binary);
  assert.equal(pe.toString('ascii', 0, 2), 'MZ');
  const signature = pe.readUInt32LE(0x3c);
  assert.equal(pe.readUInt32LE(signature), 0x4550);
  const optionalHeader = signature + 24;
  assert.equal(pe.readUInt16LE(optionalHeader + 68), 2, 'Release must use the Windows GUI subsystem.');
}

function dataDirectory() {
  if (windows) {
    assert.ok(process.env.APPDATA && isAbsolute(process.env.APPDATA));
    return process.env.APPDATA;
  }
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  const xdg = process.env.XDG_DATA_HOME;
  return xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.local', 'share');
}

const token = randomBytes(32).toString('hex');
const text = 'Ação na peça nº 3 — furação';
const sessions = new Set();
const challenges = new Set();
const verified = new WeakSet();
const protocol = '2025-06-18';
const methods = [];
let port = 0;
let session = '';

function reply(res, status, value) {
  const body = value === undefined ? '' : JSON.stringify(value);
  res.writeHead(status, {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)});
  res.end(body);
}

let serverFailure;
const server = createServer((req, res) => {
  handle(req, res).catch(error => {
    serverFailure = error;
    res.destroy();
  });
});

async function handle(req, res) {
  assert.equal(req.headers.host, '127.0.0.1:' + port);
  if (req.method === 'GET') {
    assert.equal(req.url, '/mcp-identity');
    assert.ok(!req.headers.authorization && !req.headers['mcp-session-id']);
    const challenge = req.headers['x-oficina-challenge'];
    assert.equal(typeof challenge, 'string');
    assert.match(challenge, /^[a-f0-9]{64}$/);
    assert.ok(!challenges.has(challenge));
    challenges.add(challenge);
    verified.add(req.socket);
    const input = `oficina-cam:mcp-identity:v1\n${port}\n${challenge}`;
    const proof = createHmac('sha256', token).update(input).digest('hex');
    return reply(res, 200, {proof});
  }
  assert.equal(req.method, 'POST');
  assert.equal(req.url, '/mcp');
  assert.ok(verified.delete(req.socket), 'POST must use the verified socket.');
  assert.ok(req.headers.authorization === 'Bearer ' + token, 'Incorrect authorization.');
  assert.equal(req.headers.connection, 'close');
  req.setEncoding('utf8');
  let body = '';
  for await (const chunk of req) body += chunk;
  const {method, id, params} = JSON.parse(body);
  methods.push(method);
  if (method === 'initialize') {
    assert.ok(!req.headers['mcp-session-id']);
    assert.equal(params.protocolVersion, 'future');
    session = randomBytes(32).toString('hex');
    sessions.add(session);
    res.setHeader('Mcp-Session-Id', session);
    return reply(res, 200, {jsonrpc: '2.0', id, result: {protocolVersion: protocol}});
  }
  assert.ok(session && req.headers['mcp-session-id'] === session);
  assert.equal(req.headers['mcp-protocol-version'], protocol);
  if (method === 'notifications/initialized') return reply(res, 202, undefined);
  assert.equal(method, 'tools/call');
  assert.equal(params.arguments.label, text);
  if (sessions.size === 1) return reply(res, 401, {error: 'Expired credential'});
  return reply(res, 200, {jsonrpc: '2.0', id, result: {content: [{type: 'text', text: params.arguments.label}]}});
}

async function within(promise, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timeout waiting for ' + label)), 5000);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function exercise(extra) {
  const args = extra ? ['--mcp-bridge', '--extra'] : ['--mcp-bridge'];
  const child = spawn(binary, args, {stdio: 'pipe', windowsHide: true});
  const closed = once(child, 'close');
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const send = message => child.stdin.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');
  const receive = async () => {
    const line = await within(lines.next(), 'MCP response');
    if (serverFailure) throw serverFailure;
    assert.ok(!line.done);
    return JSON.parse(line.value);
  };
  try {
    if (!extra) {
      send({method: 'initialize', id: 1, params: {protocolVersion: 'future'}});
      const init = await receive();
      assert.equal(init.result.protocolVersion, protocol);
      send({method: 'notifications/initialized'});
      send({method: 'tools/call', id: 2, params: {name: 'get_status', arguments: {label: text}}});
      const result = await receive();
      assert.equal(result.id, 2);
      assert.equal(result.result.content[0].text, text);
      const sequence = ['initialize', 'notifications/initialized', 'tools/call'];
      assert.deepEqual(methods, [...sequence, ...sequence]);
      assert.equal(challenges.size, methods.length);
      await new Promise(resolveClose => server.close(resolveClose));
      send({method: 'ping', id: 3});
      const offline = await receive();
      assert.equal(offline.id, 3);
      assert.match(offline.error.message, /Open Oficina CAM and enable MCP/);
    }
    child.stdin.end();
    const [code] = await within(closed, 'exit after EOF');
    assert.equal(code, extra ? 2 : 0);
    for (const secret of [token, ...sessions]) {
      assert.ok(!stdout.includes(secret) && !stderr.includes(secret), 'Secret leaked through stdio.');
    }
    if (extra) {
      assert.ok(stdout === '' && stderr.includes('--mcp-bridge'));
    } else {
      assert.ok(stderr === '');
      assert.equal(stdout.trimEnd().split('\n').length, 3);
    }
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

const base = dataDirectory();
const root = join(base, 'com.alexcampos.oficinacam');
const files = [];
function write(name, value) {
  const file = join(root, name);
  writeFileSync(file, value, {flag: 'wx', mode: 0o600});
  files.push(file);
}

mkdirSync(base, {recursive: true});
// Exclusive creation before try prevents cleanup of a pre-existing profile.
try {
  mkdirSync(root, {mode: 0o700});
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  throw new Error('Refusing to use an existing Oficina CAM profile.');
}
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  port = address.port;
  write('mcp-token', token);
  write('mcp-settings.json', JSON.stringify({enabled: true, port, allowChanges: false}));
  await exercise(false);
  await exercise(true);
} finally {
  if (server.listening) server.close();
  server.closeAllConnections();
  for (const file of files) unlinkSync(file);
  rmdirSync(root);
}
console.log('PASS: release MCP bridge over stdio.');
