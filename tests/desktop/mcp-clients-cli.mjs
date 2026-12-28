// @ts-check
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, rmSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';

if (process.env.CI !== 'true') {
  console.error('Refusing to run outside CI.');
  process.exit(1);
}

const temp = process.env.RUNNER_TEMP;
const target = process.argv[2];
assert.ok(temp && isAbsolute(temp));
assert.ok(target && /^[a-z0-9_]+-(apple-darwin|unknown-linux-gnu|pc-windows-msvc)$/.test(target));
const root = mkdtempSync(join(temp, 'oficina-mcp-'));
try {
  const binary = target.endsWith('-windows-msvc') ? 'oficina-cam.exe' : 'oficina-cam';
  copyFileSync(join('src-tauri', 'target', target, 'release', binary), join(root, 'Oficina peça 1.exe'));
  const env = {
    ...process.env,
    OFICINA_MCP_TEST: root,
    CODEX_HOME: join(root, 'codex'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
  };
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) {
    delete env[key];
  }
  const result = spawnSync('cargo', [
    'test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--lib', '--target', target,
    'mcp_clients::tests::real_cli', '--', '--ignored', '--exact',
  ], {env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']});
  if (result.error) throw result.error;
  process.stdout.write(result.stdout);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /test result: ok\. 1 passed;/);
} finally {
  rmSync(root, {recursive: true, force: true, maxRetries: 3});
}
