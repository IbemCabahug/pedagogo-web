/**
 * Pedagogo Desk V2: 100% Offline Deterministic Source-Anchored Extractor & TextRank Engine
 *
 * Security & Cost Decisions (DEC-18):
 * - ZERO client-side API keys (bundled cloud API keys, localStorage BYOK keys, and direct
 *   cloud AI fetches removed completely).
 * - Preserves §13 optimized TextRank graph algorithm (400-sentence cap + pre-factored
 *   invDegrees row-major PageRank) for <50ms execution on >100-page documents.
 * - Produces Source-Anchored Reviewers where every heading, definition, detected formula,
 *   and key point cites its exact [Page X] / [Slide X] / [Section X] — never inventing
 *   formulas or hiding partial/scanned extraction warnings.
 * - Provides 1-click "Copy Study Prompt" bridge ($0/mo forever) for optional external use.
 */

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'nor', 'so', 'yet', 'of', 'in', 'to',
  'with', 'on', 'at', 'by', 'from', 'up', 'about', 'into', 'over', 'after', 'beneath',
  'under', 'above', 'is', 'am', 'are', 'was', 'were', 'be', 'being', 'been', 'have',
  'has', 'had', 'do', 'does', 'did', 'shall', 'will', 'should', 'would', 'may',
  'might', 'must', 'can', 'could', 'that', 'which', 'who', 'whom', 'this', 'these',
  'those', 'then', 'there', 'here', 'when', 'where', 'why', 'how', 'all', 'any',
  'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'not',
  'only', 'own', 'same', 'than', 'too', 'very', 'page', 'slide', 'section', 'unit',
  'figure', 'table', 'chapter', 'module', 'text', 'document', 'reading', 'also',
]);

function singularUnitLabel(unitLabel) {
  const lower = String(unitLabel || 'Pages').toLowerCase();
  if (lower.startsWith('slide')) return 'Slide';
  if (lower.startsWith('section')) return 'Section';
  if (lower.startsWith('para')) return 'Section';
  return 'Page';
}

function cleanLine(line) {
  return String(line || '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^[•\-*]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic formula detector — matches explicit equations, math symbols, or chemical reactions
 * verbatim from source text. Never fabricates or rewrites equations.
 */
export function isFormulaLine(line) {
  const s = cleanLine(line);
  if (s.length < 3 || s.length > 180) return false;
  if (/^https?:\/\//i.test(s)) return false;
  if (/^(?:formula|equation|law|identity|rule)\s*:/i.test(s)) return true;
  // Chemical arrow, equilibrium, or phase reaction (e.g., 2H2(g) + O2(g) -> 2H2O(l), SO4^2-)
  if (/[→⇌⇄]|-->|->|<->|<=>|\((?:aq|s|l|g)\)/.test(s) && /[A-Z][a-z]?\d*/.test(s)) return true;
  // Algebraic / physics / calculus equation: lhs = rhs with math operators or variables/numbers
  if (/(?:^|\s)[A-Za-zΔΣπαβθλμρΩ][\w()₀-₉⁰-⁹']*\s*=\s*[^=\s].+/.test(s)) {
    const rhs = s.split('=').slice(1).join('=').trim();
    if (/[+\-*/^√∫∑∂÷×±≤≥≠≈()0-9]/.test(rhs) || /^[A-Za-z]{1,4}\s*[A-Za-z0-9()^₀-₉⁰-⁹/*+\-]+/.test(rhs)) {
      return true;
    }
  }
  // High density of explicit math unicode symbols
  if (/[∫∑∏√∂∇±≤≥≠≈∞θλμπΔΩ]/.test(s) && /[=+\-*/^0-9()]/.test(s)) return true;
  return false;
}

/**
 * Deterministic definition detector — extracts "Term — definition" / "Term is defined as ..."
 * directly from professor slides or PDFs.
 */
export function extractDefinitionFromLine(line) {
  const s = cleanLine(line);
  if (s.length < 18 || s.length > 320) return null;
  if (isFormulaLine(s)) return null;

  const patterns = [
    /^([A-Z][A-Za-z0-9\s\-()\/']{2,55}?)\s+(?:is defined as|refers to|means|is the process of|is a|is an|are)\s+(.{12,240})$/,
    /^([A-Z][A-Za-z0-9\s\-()\/']{2,50}?)\s*(?::|—|–)\s+(.{14,240})$/,
  ];

  for (const re of patterns) {
    const m = s.match(re);
    if (!m) continue;
    const term = m[1].trim();
    const definition = m[2].trim().replace(/\.$/, '');
    if (
      term.split(/\s+/).length <= 7 &&
      !/^(page|slide|section|note|speaker note|example|step|formula|equation|figure|table)\b/i.test(term)
    ) {
      return { term, definition };
    }
  }
  return null;
}

/**
 * Preserved §13 optimized TextRank graph algorithm:
 * Caps candidate sentences at top 400 and runs row-major PageRank with pre-factored invDegrees (<50ms).
 */
export function rankSentencesTextRank(sentenceEntries) {
  const valid = (sentenceEntries || []).filter(
    (entry) => entry && typeof entry.text === 'string' && entry.text.length >= 28 && entry.text.length <= 420,
  );
  if (valid.length === 0) return [];

  let candidates = valid;
  if (valid.length > 400) {
    const indexed = valid.map((entry, idx) => ({ entry, idx, len: entry.text.length }));
    indexed.sort((a, b) => b.len - a.len);
    const topSet = new Set(indexed.slice(0, 400).map((it) => it.idx));
    candidates = valid.filter((_, idx) => topSet.has(idx));
  }

  const wordSets = candidates.map((entry) => {
    const words = (entry.text.toLowerCase().match(/\b[a-z]{3,}\b/g) || []).filter((w) => !STOP_WORDS.has(w));
    return new Set(words);
  });

  const n = candidates.length;
  let scores = new Array(n).fill(1.0);

  if (n > 1) {
    const weights = Array.from({ length: n }, () => new Float32Array(n));
    const degrees = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const setA = wordSets[i];
        const setB = wordSets[j];
        if (setA.size === 0 || setB.size === 0) continue;

        let intersection = 0;
        const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
        for (const word of smaller) {
          if (larger.has(word)) intersection++;
        }

        if (intersection > 0) {
          const denom = Math.log(setA.size + 1) + Math.log(setB.size + 1) || 1;
          const sim = intersection / denom;
          weights[i][j] = sim;
          weights[j][i] = sim;
          degrees[i] += sim;
          degrees[j] += sim;
        }
      }
    }

    const d = 0.85;
    const invDegrees = degrees.map((deg) => (deg > 0 ? 1 / deg : 0));
    for (let iter = 0; iter < 15; iter++) {
      const nextScores = new Array(n).fill(1 - d);
      for (let j = 0; j < n; j++) {
        const invDeg = invDegrees[j];
        if (invDeg === 0) continue;
        const factor = d * invDeg * scores[j];
        const wRow = weights[j];
        for (let i = 0; i < n; i++) {
          const w = wRow[i];
          if (w > 0 && i !== j) {
            nextScores[i] += factor * w;
          }
        }
      }
      scores = nextScores;
    }
  }

  return candidates
    .map((entry, idx) => ({
      ...entry,
      score: scores[idx] || 0,
      orderIdx: idx,
    }))
    .sort((a, b) => b.score - a.score);
}

export class DocumentSummarizer {
  // Always offline deterministic in Release 1 (zero client API keys, zero surprise costs).
  static hasApiKey() {
    return false;
  }

  static getApiKey() {
    return '';
  }

  /**
   * Smart Offline Source-Anchored Reviewer Extractor (V2 Primary Engine).
   * Extracts headings, definitions, verbatim formulas, and §13 TextRank key sentences,
   * preserving exact [Page X] / [Slide X] / [Section X] citations and explicit warnings.
   */
  static extractSourceAnchoredReviewer(extractedDoc) {
    const filename = extractedDoc?.filename || 'Untitled Document';
    const title = filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Study Reviewer';
    const unitKind = singularUnitLabel(extractedDoc?.unitLabel);
    const units = Array.isArray(extractedDoc?.units) ? extractedDoc.units : [];
    const extractionWarnings = Array.isArray(extractedDoc?.extractionWarnings)
      ? [...extractedDoc.extractionWarnings]
      : [];
    const completeness = extractedDoc?.completeness || (extractionWarnings.length > 0 ? 'partial' : 'complete');

    const headings = [];
    const definitions = [];
    const formulas = [];
    const seenTerms = new Set();
    const seenFormulas = new Set();
    const sentenceEntries = [];

    for (const unit of units) {
      const unitNumber = unit.unitNumber || 1;
      const citation = `[${unitKind} ${unitNumber}]`;
      const unitTitle = cleanLine(unit.title || '');
      if (unitTitle && !/^(page|section)\s+\d+$/i.test(unitTitle)) {
        headings.push({ unitNumber, citation, text: unitTitle });
      }

      // Include explicit Office Math XML equations detected by DocumentParser
      if (Array.isArray(unit.equations)) {
        for (const eq of unit.equations) {
          const normalized = cleanLine(eq);
          if (normalized && !seenFormulas.has(normalized.toLowerCase())) {
            seenFormulas.add(normalized.toLowerCase());
            formulas.push({ expression: normalized, context: unitTitle || `${unitKind} ${unitNumber}`, unitNumber, citation });
          }
        }
      }

      const rawLines = String(unit.text || '').split(/\r?\n/);
      for (const rawLine of rawLines) {
        const line = cleanLine(rawLine);
        if (!line || line.startsWith('-- [') || line.startsWith('(Visual / diagram')) continue;

        if (isFormulaLine(line)) {
          const expr = line.replace(/^(?:formula|equation)\s*:\s*/i, '').trim();
          const key = expr.toLowerCase();
          if (expr && !seenFormulas.has(key)) {
            seenFormulas.add(key);
            formulas.push({ expression: expr, context: unitTitle || `${unitKind} ${unitNumber}`, unitNumber, citation });
          }
          continue;
        }

        const def = extractDefinitionFromLine(line);
        if (def && !seenTerms.has(def.term.toLowerCase())) {
          seenTerms.add(def.term.toLowerCase());
          definitions.push({ ...def, unitNumber, citation });
        }

        // Split line into sentences for §13 TextRank
        const splitSentences = line
          .split(/(?<=[.?!])\s+(?=[A-Z0-9"“])/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 28 && s.length <= 420);
        for (const s of splitSentences) {
          sentenceEntries.push({ text: s, unitNumber, citation });
        }
      }
    }

    const ranked = rankSentencesTextRank(sentenceEntries);
    const keyPoints = ranked
      .slice(0, 10)
      .sort((a, b) => a.unitNumber - b.unitNumber || a.orderIdx - b.orderIdx);

    // Build compact, clean Markdown reviewer ready to edit & sync in KB to The Nest phone.
    const mdLines = [`## ${title}`];
    if (extractionWarnings.length > 0) {
      mdLines.push('');
      mdLines.push('### Extraction Notes (Check Original File)');
      for (const w of extractionWarnings.slice(0, 8)) {
        mdLines.push(`- ${w.message}`);
      }
    }

    if (headings.length > 0) {
      mdLines.push('');
      mdLines.push('### Outline & Topics');
      for (const h of headings.slice(0, 20)) {
        mdLines.push(`- **${h.text}** ${h.citation}`);
      }
    }

    if (formulas.length > 0) {
      mdLines.push('');
      mdLines.push('### Detected Science Equations, Laws & Reactions');
      for (const f of formulas.slice(0, 25)) {
        mdLines.push(`- \`${f.expression}\` — ${f.context} ${f.citation}`);
      }
    }

    if (definitions.length > 0) {
      mdLines.push('');
      mdLines.push('### Key Science Terms, Processes & Definitions');
      for (const d of definitions.slice(0, 20)) {
        mdLines.push(`- **${d.term}:** ${d.definition} ${d.citation}`);
      }
    }

    if (keyPoints.length > 0) {
      mdLines.push('');
      mdLines.push('### Key Source Excerpts');
      for (const kp of keyPoints) {
        mdLines.push(`- ${kp.text} ${kp.citation}`);
      }
    } else if (formulas.length === 0 && definitions.length === 0 && headings.length === 0) {
      mdLines.push('');
      mdLines.push('- No selectable text could be extracted offline from this file. Check the warnings above or add your own summary bullets below.');
    }

    // Generate deterministic candidate Study Deck items (zero invented answers).
    const suggestedCards = [];
    for (const f of formulas.slice(0, 12)) {
      suggestedCards.push({
        itemType: 'formula',
        prompt: `Write the formula for: ${f.context}`,
        answer: f.expression,
        sourceSlideRef: f.citation,
      });
    }
    for (const d of definitions.slice(0, 12)) {
      suggestedCards.push({
        itemType: 'recall',
        prompt: `What is ${d.term}?`,
        answer: d.definition,
        sourceSlideRef: d.citation,
      });
    }

    return {
      source: 'OFFLINE_SOURCE_ANCHORED_ENGINE',
      modelName: 'Deterministic Source-Anchored Extractor + TextRank (§13 Offline)',
      title,
      filename,
      fileType: extractedDoc?.fileType || 'TXT',
      totalUnits: extractedDoc?.totalUnits || units.length,
      unitLabel: extractedDoc?.unitLabel || 'Pages',
      completeness,
      extractionWarnings,
      headings,
      definitions,
      formulas,
      keyPoints,
      suggestedCards,
      markdown: mdLines.join('\n').trim(),
      analyzedAt: new Date().toISOString(),
    };
  }

  /** Legacy compatibility wrapper used by older callers. */
  static extractPedagogicalAnalysis(extractedDoc) {
    return this.extractSourceAnchoredReviewer(extractedDoc);
  }

  /**
   * 1-Click "Copy Study Prompt" Bridge (DEC-18, $0/mo forever).
   * Packages an excerpt or tough Math/Science problem with strict verification instructions
   * so the student can optionally paste into free web AI tools without API keys or billing.
   */
  static buildCopyStudyPrompt({ title = '', subjectName = '', excerpt = '', goal = 'explain_step_by_step' } = {}) {
    const cleanExcerpt = String(excerpt || '').trim().slice(0, 4000);
    const header = [
      'I am a BSEd Major in Science college student studying from my Science lecture notes.',
      subjectName ? `Science Subject: ${subjectName}` : '',
      title ? `Topic / File: ${title}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const goalInstructions = {
      explain_step_by_step:
        'Task: Explain this Science concept step-by-step in plain, calm language. Verify chemical formulas, stoichiometry, biological mechanisms, or physics units, double-check every sign and arithmetic step, point out 1 common student misconception, and give 1 relatable high-school classroom analogy I can use as a future Science teacher.',
      worked_example:
        'Task: Create 2 practice Science worked examples based strictly on the material below (e.g., stoichiometry, genetics cross, or physics calculation). Break each into numbered steps (Step 1, Step 2, ...) and verify units and significant figures.',
      simplify_reviewer:
        'Task: Turn the Science lecture excerpt below into a concise, accurate reviewer bullet list (Laws/Principles, Reactions/Equations, Processes/Cycles, and Key Terms) without inventing facts not supported by the excerpt.',
    };

    const task = goalInstructions[goal] || goalInstructions.explain_step_by_step;

    return [
      header,
      '',
      task,
      'Accuracy check: Flag any step where information is missing from my excerpt instead of guessing.',
      '',
      '--- MY LECTURE EXCERPT ---',
      cleanExcerpt || '(Paste your formula, paragraph, or slide excerpt here)',
    ].join('\n');
  }
}
