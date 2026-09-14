/**
 * Pedagogo Desk: local-storage quota guard (plan §12) 🔒
 *
 * Large PDF base64 / transcript text can brush localStorage ceilings. The
 * guard keeps the SMALL things that matter for continuity — analysis
 * markdown, term misses, pushed timestamps — and drops heavy doc text
 * fields first when the origin approaches the ceiling. Pure helpers so the
 * headless loop (scratch/verify_continuity.mjs) can pin the drop-order
 * contract and the "never crash the desk" fallback.
 */

/** When remaining headroom falls under this, pre-emptively slim a session. */
export const QUOTA_SAFE_HEADROOM_BYTES = 400 * 1024;
/** Best-effort ceiling for localStorage-backed APIs (Chrome ≈ 5 MB / origin). */
export const CEILING_BYTES = 5_000_000;
/** Dropped in this order: heaviest render/text blobs before small meta. */
export const SLIM_PRIORITY = ['formattedHtml', 'rawText', 'units', 'base64Data', 'originalObjectUrl'];

/** Best-effort bytes currently used by localStorage keys. */
export function localStorageUsageBytes() {
  try {
    if (typeof localStorage === 'undefined') return null;
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      total += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    return total;
  } catch (e) { return null; }
}

/**
 * Estimated remaining origin budget, in bytes. Uses navigator.storage.estimate()
 * when the browser offers it (Chrome), else the localStorage census. Returns
 * null when nothing is measurable — callers then skip pre-emptive slimming.
 */
export function estimateRemainingBytes() {
  try {
    let usage = null;
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      usage = Number(navigator.storage.estimate());
    }
    const local = localStorageUsageBytes();
    if (usage === null && (local === null || local === 0)) return null; // nothing measurable
    usage = Number.isFinite(usage) ? Math.max(usage, local || 0) : (local || 0);
    return Math.max(0, CEILING_BYTES - usage);
  } catch (e) { return null; }
}

/**
 * Pure: returns a copy of a session entry with the heaviest doc fields deleted
 * (SLIM_PRIORITY order). The small analysis/meta always survive. Non-JSON-safe
 * values are ignored defensively.
 */
export function slimEntry(entry) {
  let slimmed = entry;
  const dropped = [];
  try { slimmed = JSON.parse(JSON.stringify(entry)); } catch (e) { /* leave original */ }
  if (slimmed && typeof slimmed === 'object') {
    const doc = slimmed.doc;
    if (doc && typeof doc === 'object') {
      for (const key of SLIM_PRIORITY) {
        if (key in doc) { delete doc[key]; dropped.push('doc.' + key); }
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