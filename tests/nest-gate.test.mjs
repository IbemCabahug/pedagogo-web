import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PedagogoIdbStore } from '../src/v2/idb-store.js';
import { PedagogoCloudSync, OFFLINE_GRACE_TTL_MS } from '../src/v2/cloud-sync.js';
import { evaluateGateAccess, wipeBrowserData } from '../src/v2/gate-policy.js';
import { renderShowcaseMarkup, SHOWCASE_TABS } from '../src/v2/views/showcase-view.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('gate-policy: enforces all 7 access states accurately (online, offline grace, expired, 401 revoked wipe, 403 forbidden safe lock, unpaired)', () => {
  const nowMs = Date.parse('2026-12-06T12:00:00Z');
  const futureGrace = new Date(nowMs + 10 * 24 * 60 * 60 * 1000).toISOString();
  const expiredGrace = new Date(nowMs - 60_000).toISOString();

  // 1. Server verified online -> admit online
  const d1 = evaluateGateAccess({ refreshStatus: 'OK', syncMeta: null, nowMs });
  assert.deepEqual(d1, { admitted: true, mode: 'online', reason: 'verified', shouldWipeLocal: false });

  // 2. Unpaired stranger online (401) -> locked, no wipe needed
  const d2 = evaluateGateAccess({ refreshStatus: 'UNAUTHORIZED', syncMeta: { pairedAt: null }, nowMs });
  assert.deepEqual(d2, { admitted: false, mode: 'locked', reason: 'unpaired', shouldWipeLocal: false });

  // 3. Unpaired stranger offline / server unreachable -> MUST STAY LOCKED!
  const d3 = evaluateGateAccess({ refreshStatus: 'OFFLINE', syncMeta: { pairedAt: null }, nowMs });
  assert.deepEqual(d3, { admitted: false, mode: 'locked', reason: 'unpaired', shouldWipeLocal: false });

  // 4. Previously paired browser offline within 30-day grace -> admit offline
  const d4 = evaluateGateAccess({
    refreshStatus: 'OFFLINE',
    syncMeta: { pairedAt: '2026-12-01T00:00:00Z', offlineGraceUntil: futureGrace },
    nowMs,
  });
  assert.deepEqual(d4, { admitted: true, mode: 'offline', reason: 'offline_grace', shouldWipeLocal: false });

  // 5. Previously paired browser offline AFTER 30-day grace expired -> locked
  const d5 = evaluateGateAccess({
    refreshStatus: 'OFFLINE',
    syncMeta: { pairedAt: '2026-10-01T00:00:00Z', offlineGraceUntil: expiredGrace },
    nowMs,
  });
  assert.deepEqual(d5, { admitted: false, mode: 'locked', reason: 'grace_expired', shouldWipeLocal: false });

  // 6. Previously paired browser explicitly revoked (HTTP 401 -> UNAUTHORIZED) -> locked AND auto-wipe local data!
  const d6 = evaluateGateAccess({
    refreshStatus: 'UNAUTHORIZED',
    syncMeta: { pairedAt: '2026-12-01T00:00:00Z', offlineGraceUntil: futureGrace },
    nowMs,
  });
  assert.deepEqual(d6, { admitted: false, mode: 'locked', reason: 'revoked', shouldWipeLocal: true });

  // 7. Previously paired browser rejected by origin allowlist (HTTP 403 -> FORBIDDEN) -> locked WITHOUT wiping local data!
  const d7 = evaluateGateAccess({
    refreshStatus: 'FORBIDDEN',
    syncMeta: { pairedAt: '2026-12-01T00:00:00Z', offlineGraceUntil: futureGrace },
    nowMs,
  });
  assert.deepEqual(d7, { admitted: false, mode: 'locked', reason: 'origin_forbidden', shouldWipeLocal: false });
});

test('cloud-sync: refreshAccessTokenWithStatus separates 200 OK, 401 UNAUTHORIZED, 403 FORBIDDEN, 5xx OFFLINE, and timeout OFFLINE', async () => {
  const store = new PedagogoIdbStore();
  await store.init();

  // 200 OK sets accessToken and 30-day offlineGraceUntil
  const okSync = new PedagogoCloudSync({
    store,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        accessToken: 'jwt-ok',
        accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
      }),
    }),
  });
  assert.equal(await okSync.refreshAccessTokenWithStatus(), 'OK');
  assert.equal(okSync.accessToken, 'jwt-ok');
  const afterOk = await store.loadAll();
  assert.ok(afterOk.syncMeta.pairedAt);
  assert.ok(afterOk.syncMeta.lastVerifiedAt);
  const graceDelta = Date.parse(afterOk.syncMeta.offlineGraceUntil) - Date.parse(afterOk.syncMeta.lastVerifiedAt);
  assert.ok(Math.abs(graceDelta - OFFLINE_GRACE_TTL_MS) < 5000);

  // 401 -> UNAUTHORIZED & clears accessToken
  const unauthSync = new PedagogoCloudSync({
    store,
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: 'invalid_refresh_token' }) }),
  });
  unauthSync.accessToken = 'stale-token';
  assert.equal(await unauthSync.refreshAccessTokenWithStatus(), 'UNAUTHORIZED');
  assert.equal(unauthSync.accessToken, null);

  // 403 -> FORBIDDEN (clears in-memory token, MUST NOT trigger onRevoked or wipe!)
  let revokedOn403 = 0;
  const forbidSync = new PedagogoCloudSync({
    store,
    onRevoked: () => { revokedOn403 += 1; },
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: 'csrf_origin_mismatch' }) }),
  });
  forbidSync.accessToken = 'stale-token';
  assert.equal(await forbidSync.refreshAccessTokenWithStatus(), 'FORBIDDEN');
  assert.equal(forbidSync.accessToken, null);
  const sync403Res = await forbidSync.syncNow();
  assert.equal(sync403Res.forbidden, true);
  assert.equal(revokedOn403, 0, 'HTTP 403 must never trigger onRevoked local data wipe');

  // Mid-session 401 -> MUST trigger onRevoked
  let revokedOn401 = 0;
  const unauthSyncNow = new PedagogoCloudSync({
    store,
    onRevoked: () => { revokedOn401 += 1; },
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) }),
  });
  const sync401Res = await unauthSyncNow.syncNow();
  assert.equal(sync401Res.revoked, true);
  assert.equal(revokedOn401, 1, 'HTTP 401 must trigger onRevoked');

  // 502 / 504 (Render sleeping) -> OFFLINE (never wipes paired laptop!)
  const sleepingSync = new PedagogoCloudSync({
    store,
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({ error: 'bad_gateway' }) }),
  });
  assert.equal(await sleepingSync.refreshAccessTokenWithStatus(), 'OFFLINE');

  // Timeout abort -> OFFLINE
  const timeoutSync = new PedagogoCloudSync({
    store,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  });
  assert.equal(await timeoutSync.refreshAccessTokenWithStatus({ timeoutMs: 25 }), 'OFFLINE');

  // Single-flight refresh mutex: 5 concurrent refresh calls MUST issue exactly 1 HTTP request
  // (prevents RFC 9700 duplicate-cookie reuse revocation on reconnect/cold-start!)
  let refreshHttpCount = 0;
  const dedupSync = new PedagogoCloudSync({
    store,
    fetchImpl: async () => {
      refreshHttpCount += 1;
      await new Promise((r) => setTimeout(r, 25));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          accessToken: 'jwt-single-flight',
          accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
        }),
      };
    },
  });
  const results = await Promise.all([
    dedupSync.refreshAccessTokenWithStatus(),
    dedupSync.refreshAccessTokenWithStatus(),
    dedupSync.refreshAccessTokenWithStatus(),
    dedupSync.refreshAccessTokenWithStatus(),
    dedupSync.refreshAccessTokenWithStatus(),
  ]);
  assert.deepEqual(results, ['OK', 'OK', 'OK', 'OK', 'OK']);
  assert.equal(refreshHttpCount, 1, 'Concurrent refreshes must collapse into exactly one POST /refresh');
});

test('idb-store & wipeBrowserData: clearAllData clears all 8 stores and unregisters SW + caches', async () => {
  const store = new PedagogoIdbStore();
  await store.init();
  await store.saveEntity('subjects', { id: 's1', code: 'CHEM 101', title: 'Chemistry' }, { entityType: 'subject' });
  await store.saveEntity('reviewers', { id: 'r1', title: 'Gas Laws', contentMarkdown: '$PV=nRT$' });
  await store.saveSyncMeta({ pairedAt: new Date().toISOString(), pairedLabel: 'Shared PC' });

  let unregistered = 0;
  const deletedCaches = [];
  const mockNav = {
    serviceWorker: {
      async getRegistrations() {
        return [{ async unregister() { unregistered += 1; return true; } }];
      },
    },
  };
  const mockCaches = {
    async keys() { return ['pedagogo-desk-v2-old']; },
    async delete(k) { deletedCaches.push(k); return true; },
  };

  await wipeBrowserData(store, { navigatorObj: mockNav, cachesObj: mockCaches, storageObj: null });
  assert.equal(unregistered, 1);
  assert.deepEqual(deletedCaches, ['pedagogo-desk-v2-old']);

  const afterWipe = await store.loadAll();
  assert.equal(afterWipe.subjects.length, 0);
  assert.equal(afterWipe.reviewers.length, 0);
  assert.equal(afterWipe.outbox.length, 0);
  assert.equal(afterWipe.syncMeta.pairedAt, null);
});

test('showcase-view & entry hygiene: zero personal names, zero AI-slop copy/dark-toggle, no static app.js/SW in entry, noindex & vercel proxy present', () => {
  for (const tab of SHOWCASE_TABS) {
    const html = renderShowcaseMarkup({ activeTab: tab.id });
    assert.match(html, /Sign in with The Nest/);
    assert.match(html, /Connect your phone/);
    assert.equal(/thea|nhovem|mabolo/i.test(html), false, `Personal or school leakage in showcase tab ${tab.id}`);
    assert.equal(/guest mode|continue offline without/i.test(html), false, 'Must not expose any guest/local bypass');
    assert.equal(/switch color theme|dark mode|light mode/i.test(html), false, 'Showcase header must not render a dark-mode toggle button');
    const unlockMatches = html.match(/\bunlock\b/gi) || [];
    assert.equal(unlockMatches.length, 0, `Avoid repeated "unlock" filler in showcase tab ${tab.id}`);
    assert.equal(html.includes('—'), false, `Avoid em-dashes in showcase tab ${tab.id}`);
  }

  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(indexHtml, /name="robots"\s+content="noindex,\s*nofollow"/i);
  assert.match(indexHtml, /src="\.\/src\/v2\/entry\.js"/);

  const entryJs = fs.readFileSync(path.join(rootDir, 'src', 'v2', 'entry.js'), 'utf8');
  assert.equal(/import\s+.*from\s+['"]\.\/app\.js['"]/.test(entryJs), false, 'entry.js must NOT statically import app.js');
  assert.match(entryJs, /import\(['"]\.\/app\.js['"]\)/, 'entry.js must lazy-import app.js after gate admission');
  assert.equal(/serviceWorker\.register/.test(entryJs), false, 'entry.js must NEVER register ./sw.js before unlock');

  const vercelJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  assert.equal(vercelJson.rewrites.length, 1);
  assert.equal(vercelJson.rewrites[0].source, '/pedagogo/:path*');
  assert.equal(vercelJson.rewrites[0].destination, 'https://the-nest-api-w3ll.onrender.com/pedagogo/:path*');

  const robotsTxt = fs.readFileSync(path.join(rootDir, 'public', 'robots.txt'), 'utf8');
  assert.match(robotsTxt, /Disallow:\s*\//);
});
