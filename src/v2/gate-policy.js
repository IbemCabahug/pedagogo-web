/**
 * Pedagogo Desk V2 — Pure Nest-Only Private Gate Policy & Browser Wipe Helper
 *
 * Security invariants:
 * - Unpaired visitors stay strictly locked on the Public Showcase both online AND offline.
 * - Already-paired browsers open offline within the 30-day offlineGraceUntil window when
 *   Render is sleeping or unreachable, and re-verify once back online.
 * - Explicit HTTP 401 ('UNAUTHORIZED') on a previously paired browser triggers an immediate
 *   local IndexedDB + Service Worker cache wipe (`shouldWipeLocal: true`).
 * - Explicit HTTP 403 ('FORBIDDEN', e.g., csrf_origin_mismatch) locks safely WITHOUT wiping
 *   unsynced local study data (`shouldWipeLocal: false`).
 */

export function evaluateGateAccess({ refreshStatus, syncMeta = null, nowMs = Date.now() } = {}) {
  const wasPaired = Boolean(syncMeta && syncMeta.pairedAt);
  const graceMs = syncMeta?.offlineGraceUntil ? Date.parse(syncMeta.offlineGraceUntil) : NaN;
  const withinOfflineGrace = wasPaired && Number.isFinite(graceMs) && graceMs > nowMs;

  if (refreshStatus === 'OK') {
    return {
      admitted: true,
      mode: 'online',
      reason: 'verified',
      shouldWipeLocal: false,
    };
  }

  if (refreshStatus === 'UNAUTHORIZED') {
    return {
      admitted: false,
      mode: 'locked',
      reason: wasPaired ? 'revoked' : 'unpaired',
      shouldWipeLocal: wasPaired,
    };
  }

  if (refreshStatus === 'FORBIDDEN') {
    return {
      admitted: false,
      mode: 'locked',
      reason: 'origin_forbidden',
      shouldWipeLocal: false,
    };
  }

  if (refreshStatus === 'OFFLINE' && withinOfflineGrace) {
    return {
      admitted: true,
      mode: 'offline',
      reason: 'offline_grace',
      shouldWipeLocal: false,
    };
  }

  return {
    admitted: false,
    mode: 'locked',
    reason: wasPaired ? 'grace_expired' : 'unpaired',
    shouldWipeLocal: false,
  };
}

/**
 * Wipe all local Pedagogo study records, Service Worker registrations, and Cache Storage
 * on this browser. Safe to call in both browser and Node test environments.
 */
export async function wipeBrowserData(
  store,
  {
    navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
    cachesObj = typeof caches !== 'undefined' ? caches : null,
    storageObj = typeof localStorage !== 'undefined' ? localStorage : null,
  } = {},
) {
  if (store && typeof store.clearAllData === 'function') {
    await store.clearAllData();
  }

  if (storageObj) {
    try {
      storageObj.removeItem('pedagogo_tasks');
      storageObj.removeItem('pedagogo_lp_plans');
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  if (navigatorObj?.serviceWorker && typeof navigatorObj.serviceWorker.getRegistrations === 'function') {
    try {
      const regs = await navigatorObj.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    } catch {
      // Best-effort Service Worker unregister
    }
  }

  if (cachesObj && typeof cachesObj.keys === 'function') {
    try {
      const keys = await cachesObj.keys();
      await Promise.all(keys.map((k) => cachesObj.delete(k).catch(() => false)));
    } catch {
      // Best-effort Cache Storage clear
    }
  }

  return { cleared: true };
}

/**
 * Pure UI + handler capability matrix for Violet ('main') vs Green ('helper').
 * Note: Backup export/restore is a UI control (Helper already reads the workspace),
 * while Profile edits & Leitner mastery are strictly enforced server-side.
 */
export function getDeskCapabilities(role = 'main') {
  const isMain = role !== 'helper';
  return {
    role: isMain ? 'main' : 'helper',
    isMain,
    isHelper: !isMain,
    canEditProfile: isMain,
    canShowOnboarding: isMain,
    canToggleLightDay: isMain,
    canUpdateLastResume: isMain,
    canManageBackup: isMain,
    canRateStudyItems: isMain,
    canEditStudyContent: true,
    canSendCheer: !isMain,
  };
}
