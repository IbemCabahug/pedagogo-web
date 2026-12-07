/**
 * Pedagogo Desk V2 — Lightweight Private-Gate Entry Point
 *
 * Security invariants:
 * - NEVER statically imports `./app.js` (so unpaired visitors never download workspace logic).
 * - NEVER registers `./sw.js` (Service Worker precache is ONLY registered inside `app.js` post-unlock).
 * - Evaluates silent HttpOnly cookie refresh + 30-day offline grace via `evaluateGateAccess()`.
 * - Auto-wipes IndexedDB + SW caches ONLY on explicit HTTP 401 revocation ('UNAUTHORIZED');
 *   HTTP 403 ('FORBIDDEN') locks cleanly while preserving local browser study data.
 * - Public Showcase follows OS `prefers-color-scheme` automatically (no theme toggle chrome).
 */

import '../styles/nest-tokens.css';
import '../styles/nest-desk.css';

import { PedagogoIdbStore } from './idb-store.js';
import { PedagogoCloudSync } from './cloud-sync.js';
import { evaluateGateAccess, wipeBrowserData } from './gate-policy.js';
import { mountPublicShowcase } from './views/showcase-view.js';

function applyAutoTheme() {
  document.documentElement.removeAttribute('data-theme');
  const dark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', dark ? '#171613' : '#F5F2EB');
}

function renderCheckingScreen(rootEl, label = 'Checking Nest session...') {
  if (!rootEl) return;
  rootEl.innerHTML = `
    <div class="sc-checking">
      <div class="sc-checking-card">
        <div class="sc-brand" style="justify-content:center;">
          <span class="brand-dot" aria-hidden="true"></span>
          <span class="sc-brand-name">Pedagogo Desk</span>
        </div>
        <p class="muted" id="sc-checking-label">${label}</p>
      </div>
    </div>
  `;
}

function attachOfflineReverification(store, sync) {
  let verified = false;
  let running = false;

  const recheck = async () => {
    if (verified || running) return;
    if (sync.accessToken) {
      verified = true;
      window.removeEventListener('online', recheck);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    running = true;
    try {
      const prevMeta = await store.getSyncMeta().catch(() => null);
      const status = await sync.refreshAccessTokenWithStatus({ timeoutMs: 10_000 });
      if (status === 'OK') {
        verified = true;
        window.removeEventListener('online', recheck);
        const nextMeta = await store.getSyncMeta().catch(() => null);
        const switchedAccount =
          Boolean(prevMeta?.actorUserId && nextMeta?.actorUserId && prevMeta.actorUserId !== nextMeta.actorUserId) ||
          Boolean(prevMeta?.role && nextMeta?.role && prevMeta.role !== nextMeta.role);
        if (switchedAccount || sync.legacyOutboxHold) {
          window.location.reload();
          return;
        }
        void sync.syncNow();
      } else if (status === 'UNAUTHORIZED') {
        verified = true;
        window.removeEventListener('online', recheck);
        await wipeBrowserData(store);
        window.location.reload();
      } else if (status === 'FORBIDDEN') {
        verified = true;
        window.removeEventListener('online', recheck);
        // Lock cleanly WITHOUT wiping unsynced local study data on origin mismatch
        window.location.reload();
      }
    } finally {
      running = false;
    }
  };

  window.addEventListener('online', recheck);
  // Also recheck gently after 18s in case Render was simply cold-starting while online
  setTimeout(() => {
    void recheck();
  }, 18_000);
}

async function bootGate() {
  const rootEl = document.getElementById('pedagogo-v2-root');
  const modalRoot = document.getElementById('modal-root');

  applyAutoTheme();
  renderCheckingScreen(rootEl);

  const slowNoticeTimer = setTimeout(() => {
    const lbl = document.getElementById('sc-checking-label');
    if (lbl) lbl.textContent = 'Waking private Nest connection...';
  }, 2000);

  const store = new PedagogoIdbStore();
  const state = await store.init();
  const sync = new PedagogoCloudSync({ store });

  let refreshStatus = 'OFFLINE';
  try {
    refreshStatus = await sync.refreshAccessTokenWithStatus({ timeoutMs: 8000 });
  } finally {
    clearTimeout(slowNoticeTimer);
  }

  const decision = evaluateGateAccess({
    refreshStatus,
    syncMeta: state.syncMeta,
  });

  if (decision.admitted) {
    const { bootPedagogoApp } = await import('./app.js');
    await bootPedagogoApp({
      store,
      sync,
      initialMode: decision.mode,
    });
    if (decision.mode === 'offline') {
      attachOfflineReverification(store, sync);
    }
    return;
  }

  let notice = '';
  if (decision.shouldWipeLocal) {
    await wipeBrowserData(store);
    notice = 'Your Nest session ended. Local study data on this browser was cleared.';
  } else if (decision.reason === 'origin_forbidden') {
    notice =
      'Server origin access was blocked (HTTP 403). Local browser data was kept safe; check PEDAGOGO_WEB_ORIGINS on the Nest API.';
  } else if (decision.reason === 'grace_expired') {
    notice = 'Offline access expired after 30 days. Connect online and pair from The Nest to continue.';
  }

  let showcase = null;
  showcase = mountPublicShowcase({
    rootEl,
    modalRoot,
    notice,
    onConnect: async (code, deviceLabel) => {
      await store.init();
      await sync.pairWithCode(code, deviceLabel);
      showcase?.destroy();
      const { bootPedagogoApp } = await import('./app.js');
      await bootPedagogoApp({
        store,
        sync,
        initialMode: 'online',
        skipInitialSync: true,
      });
    },
  });
}

void bootGate();
