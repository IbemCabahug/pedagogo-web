/**
 * Pedagogo Desk: per-chunk quick check (plan §8.4) ⚡🌿
 *
 * One client-side fill-in derived from a Term Bank term, with immediate
 * reveal — "test at chunk level with feedback" at zero extra token cost.
 * Pure functions only — no DOM, no storage — so the logic is verifiable
 * headlessly (scratch/verify_reviewer_deepening.mjs).
 */

/** Loosens a typed answer: lowercase, collapse all non-alphanumerics to spaces. */
export function normalizeAnswer(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** True when a and b differ by at most one single-character edit. */
export function withinOneEdit(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    edits++;
    if (edits > 1) return false;
    if (la > lb) i++;        // deletion in a
    else if (la < lb) j++;   // insertion in a
    else { i++; j++; }       // substitution
  }
  // Trailing insert/delete counts as the one edit.
  if (i < la || j < lb) edits++;
  return edits <= 1;
}

/**
 * Judges a typed term against the expected Term Bank term.
 * Exact-normalized answers are correct; a single-character typo on a word of
 * >= 4 chars is also accepted (typed retrieval, not spelling bees). Empty
 * guesses are never correct.
 */
export function checkTermAnswer(guess, expected) {
  const g = normalizeAnswer(guess);
  if (!g) return { correct: false, empty: true };
  const e = normalizeAnswer(expected);
  if (g === e) return { correct: true, empty: false };
  if (g.length >= 4 && e.length >= 4 && withinOneEdit(g, e)) {
    return { correct: true, typo: true, empty: false };
  }
  return { correct: false, empty: false };
}