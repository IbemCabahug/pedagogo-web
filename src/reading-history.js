/**
 * Pedagogo Desk: reading history for cross-device continuity (plan §12) 🔒
 *
 * A compact, per-doc record — { id, filename, analyzedAt, termMisses,
 * drillsPushedAt, drills, mcqs } — persisted under pedagogo_reading_history
 * and exported by the Unified Backup Hub so a new device can
 * "Continue studying" instead of restarting.
 *
 * Pure functions only — no DOM, no storage access — so the logic is verifiable
 * headlessly (scratch/verify_continuity.mjs). Callers in document-desk.js read
 * localStorage and pass plain data in.
 */

export const READING_HISTORY_KEY = 'pedagogo_reading_history';
/** Bound like reading sessions + study set: keep only the N most recent docs. */
export const READING_HISTORY_CAP = 12;

/**
 * Upserts one document into the history list.
 * - Dedupes by stable id (re-analysis refreshes, does not duplicate).
 * - A freshly-recorded drillsPushedAt is kept; a re-analysis that does not
 *   push again preserves the original pushed timestamp (that's the
 *   "it WAS pushed" signal for a new device).
 * - Bounds by most recent analyzedAt, coerces counts to non-negative numbers.
 */
export function upsertReadingHistory(list, entry) {
  if (!list || typeof list !== 'object' || !Array.isArray(list)) list = [];
  if (!entry || typeof entry !== 'object') return list;
  const id = entry.id || entry.filename;
  if (!id) return list;
  const prev = list.find((e) => e && (e.id || e.filename) === id);
  const next = list.filter((e) => e && (e.id || e.filename) !== id);
  next.push({
    id,
    filename: String(entry.filename || 'document'),
    analyzedAt: entry.analyzedAt || new Date().toISOString(),
    termMisses: Math.max(0, Number(entry.termMisses) || 0),
    drillsPushedAt: entry.drillsPushedAt || (prev && prev.drillsPushedAt) || null,
    drills: Math.max(0, Number(entry.drills) || 0),
    mcqs: Math.max(0, Number(entry.mcqs) || 0)
  });
  next.sort((a, b) => new Date(b.analyzedAt).getTime() - new Date(a.analyzedAt).getTime());
  if (next.length > READING_HISTORY_CAP) next.length = READING_HISTORY_CAP;
  return next;
}