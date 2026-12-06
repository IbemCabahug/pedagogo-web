/**
 * Pedagogo Desk: Storage Quota Guard (M0 Fixed — Zero NaN Bug)
 *
 * Fixes PW-BUG-07: navigator.storage.estimate() returns a Promise, NOT a number.
 * Provides both a synchronous localStorage census helper and an async origin
 * quota estimator for IndexedDB storage.
 */

export const QUOTA_SAFE_HEADROOM_BYTES = 400 * 1024;
export const CEILING_BYTES = 5_000_000;
export const SLIM_PRIORITY = ['formattedHtml', 'rawText', 'units', 'base64Data', 'originalObjectUrl'];

/** Best-effort bytes currently used by localStorage keys (synchronous). */
export function localStorageUsageBytes() {
  try {
    if (typeof localStorage === 'undefined') return null;
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k === null) continue;
      total += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    return total;
  } catch {
    return null;
  }
}

/**
 * Synchronous remaining localStorage headroom estimate (in bytes).
 * Never calls Number(Promise); returns null when localStorage is unavailable.
 */
export function estimateRemainingBytes() {
  try {
    const local = localStorageUsageBytes();
    if (local === null || !Number.isFinite(local)) return null;
    return Math.max(0, CEILING_BYTES - local);
  } catch {
    return null;
  }
}

/**
 * Async origin storage quota estimate for IndexedDB & Cache API using StorageManager.
 * Returns { usage, quota, remaining } in bytes, or null when unsupported.
 */
export async function estimateOriginStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      const usage = Number.isFinite(est?.usage) ? est.usage : 0;
      const quota = Number.isFinite(est?.quota) ? est.quota : 0;
      if (quota > 0) {
        return { usage, quota, remaining: Math.max(0, quota - usage) };
      }
    }
  } catch {
    // Fall through to localStorage fallback.
  }
  const local = localStorageUsageBytes();
  if (local === null) return null;
  return { usage: local, quota: CEILING_BYTES, remaining: Math.max(0, CEILING_BYTES - local) };
}

/**
 * Pure: returns a copy of a session entry with heaviest doc fields deleted
 * in SLIM_PRIORITY order while preserving compact reviewer & metadata fields.
 */
export function slimEntry(entry) {
  let slimmed = entry;
  const dropped = [];
  try {
    slimmed = JSON.parse(JSON.stringify(entry));
  } catch {
    /* leave original */
  }
  if (slimmed && typeof slimmed === 'object') {
    const doc = slimmed.doc;
    if (doc && typeof doc === 'object') {
      for (const key of SLIM_PRIORITY) {
        if (key in doc) {
          delete doc[key];
          dropped.push('doc.' + key);
        }
      }
    }
  }
  return { slimmed, dropped };
}

/** Pure: serialize within a byte budget, slimming heaviest fields first if needed. */
export function serializeWithinBudget(obj, budgetBytes = CEILING_BYTES) {
  let json = JSON.stringify(obj);
  if (json && json.length * 2 <= budgetBytes) return { json, dropped: [] };
  const { slimmed, dropped } = slimEntry(obj);
  json = JSON.stringify(slimmed);
  return { json, dropped };
}
