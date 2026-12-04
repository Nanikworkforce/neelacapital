#!/usr/bin/env node
/**
 * Local test runner — does not push or deploy.
 * Usage: node tests/run-all.mjs
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];

function run(name, command, args, opts = {}) {
  console.log(`\n======== ${name} ========`);
  const res = spawnSync(command, args, {
    cwd: opts.cwd || root,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...(opts.env || {}) },
  });
  const ok = res.status === 0;
  results.push({ name, ok, status: res.status });
  console.log(ok ? `OK  ${name}` : `FAIL  ${name} (exit ${res.status})`);
  return ok;
}

run('Unit — portal (vitest)', 'npm', ['test'], { cwd: path.join(root, 'portal') });

run('Unit/API — backend (Django)', 'python', ['manage.py', 'test', 'api.tests', '-v', '1'], {
  cwd: path.join(root, 'backend'),
  env: {
    DJANGO_TEST: '1',
    SECRET_KEY: 'test-secret-key',
    DEBUG: '1',
  },
});

run('Smoke — live site + API', 'node', ['tests/smoke/live-smoke.mjs']);

const e2e = spawnSync('npx', ['playwright', 'test', '-c', 'e2e/playwright.config.ts', '--project=chromium'], {
  cwd: path.join(root, 'tests'),
  stdio: 'inherit',
  shell: true,
});
results.push({ name: 'E2E — Playwright chromium', ok: e2e.status === 0, status: e2e.status });
console.log(e2e.status === 0 ? 'OK  E2E — Playwright chromium' : `FAIL  E2E — Playwright chromium (exit ${e2e.status})`);

console.log('\n======== SUMMARY ========');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);
}
process.exit(results.some((r) => !r.ok) ? 1 : 0);
