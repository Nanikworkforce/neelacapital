#!/usr/bin/env node
/**
 * Live smoke + regression checks against production.
 * Run: node tests/smoke/live-smoke.mjs
 * Does not deploy or push.
 */

const SITE = process.env.SMOKE_SITE_URL || 'https://neelacapital.com';
const API = process.env.SMOKE_API_URL || 'https://neela-backend-96ia.onrender.com';

const results = [];

function pass(name, detail = '') {
  results.push({ ok: true, name, detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}

function fail(name, detail = '') {
  results.push({ ok: false, name, detail });
  console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function fetchText(url, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs || 45_000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    return { res, text };
  } finally {
    clearTimeout(timer);
  }
}

async function checkPage(path, expectJsIncludes) {
  const url = `${SITE}${path}`;
  const { res, text } = await fetchText(url);
  if (!res.ok) {
    fail(`HTTP ${path}`, `status ${res.status}`);
    return null;
  }
  if (!text.includes('<!DOCTYPE html') && !text.includes('<!doctype html')) {
    fail(`HTML ${path}`, 'not HTML');
    return null;
  }
  const jsMatch = text.match(/src="([^"]+\.js)"/);
  if (!jsMatch) {
    fail(`Script ${path}`, 'no JS entry');
    return null;
  }
  const jsPath = jsMatch[1].startsWith('http') ? jsMatch[1] : `${SITE}${jsMatch[1]}`;
  if (expectJsIncludes && !jsPath.includes(expectJsIncludes)) {
    fail(`Script path ${path}`, jsPath);
    return null;
  }
  pass(`Page ${path}`, jsPath.replace(SITE, ''));
  return { html: text, jsPath };
}

async function checkJsIsNotHtml(jsPath) {
  const { res, text } = await fetchText(jsPath);
  if (!res.ok) {
    fail('Portal JS fetch', `status ${res.status}`);
    return null;
  }
  const ct = res.headers.get('content-type') || '';
  if (text.trimStart().startsWith('<!') || ct.includes('text/html')) {
    fail('Portal JS content-type', `got HTML/poisoned CDN (${ct})`);
    return null;
  }
  if (text.length < 50_000) {
    fail('Portal JS size', `only ${text.length} bytes`);
    return null;
  }
  pass('Portal JS is real bundle', `${text.length} bytes`);
  return text;
}

async function checkRegressionStrings(bundle, chunkUrls) {
  const needles = [
    'Lease questions',
    'without signing',
    'View lease PDF only',
    'e.g. NC',
    'send_note',
    'IN_LINE',
    'at least 2 most recent',
    'Attention Needed',
  ];
  let haystack = bundle;
  for (const url of chunkUrls) {
    try {
      const { text } = await fetchText(url);
      if (text && !text.trimStart().startsWith('<!')) haystack += `\n${text}`;
    } catch {
      /* ignore */
    }
  }
  for (const n of needles) {
    if (haystack.includes(n)) pass(`Regression string: ${n}`);
    else fail(`Regression string: ${n}`, 'missing from live bundles');
  }
  if (haystack.includes('cdn.tailwindcss.com')) {
    fail('Tailwind CDN removed', 'cdn.tailwindcss.com still referenced');
  } else {
    pass('Tailwind CDN removed');
  }
}

async function checkApi() {
  const { res, text } = await fetchText(`${API}/api/`);
  if (!res.ok) {
    fail('API root', `status ${res.status}`);
    return;
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    fail('API root JSON', 'invalid JSON');
    return;
  }
  for (const key of ['tenants', 'listings', 'payments']) {
    if (key in body) pass(`API root has ${key}`);
    else fail(`API root has ${key}`);
  }

  const bad = await fetchText(`${API}/api/sign-lease/`);
  if (bad.res.status === 400) pass('API sign-lease requires token');
  else fail('API sign-lease requires token', `status ${bad.res.status}`);
}

async function main() {
  console.log(`Smoke target site=${SITE} api=${API}\n`);

  await checkPage('/', '/assets/');
  const portal = await checkPage('/portal/', '/portal/assets/');
  await checkPage('/admin/', '/portal/assets/');
  await checkPage('/manager/', '/portal/assets/');
  await checkPage('/manager/login', '/portal/assets/');

  let bundle = '';
  const chunkUrls = [];
  if (portal?.jsPath) {
    bundle = (await checkJsIsNotHtml(portal.jsPath)) || '';
    const chunkNames = [...bundle.matchAll(/(PublicPortal|PaymentsView)-[A-Za-z0-9_-]+\.js/g)].map(
      (m) => m[0],
    );
    for (const name of new Set(chunkNames)) {
      chunkUrls.push(`${SITE}/portal/assets/${name}`);
    }
    if (bundle) await checkRegressionStrings(bundle, chunkUrls);
  }

  await checkApi();

  const failed = results.filter((r) => !r.ok).length;
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nSmoke summary: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
