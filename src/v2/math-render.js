/**
 * Pedagogo Desk V2: Offline Science Notation & Equation Renderer (~4 KB, 100% XSS-Safe)
 *
 * Tailored for BSEd Major in Science (Biology, Chemistry, Physics, Earth & Space):
 * - Chemical equations, subscripts (2H2O, H2SO4, CO2), ionic charges (SO4^2-, Fe^3+, NH4^+),
 *   phase states ((aq), (s), (l), (g)), reaction/equilibrium arrows (->, <=>)
 * - Scientific notation (6.022e23 -> 6.022 × 10²³)
 * - Physics & Chemistry equations (\frac{a}{b}, \sqrt{x}, x^2, Greek/SI symbols Δ, λ, μ, Ω, °C)
 * - Biology taxonomy binomial italics (*Homo sapiens*, *Escherichia coli*) via safe Markdown
 */

import { escapeHtml } from '../utils/sanitize.js';

export const SCIENCE_SYMBOL_TOOLBAR = [
  { label: '→', insert: ' -> ', title: 'Chemical reaction arrow' },
  { label: '⇌', insert: ' <=> ', title: 'Equilibrium arrow' },
  { label: 'xₙ', insert: '_2', title: 'Subscript (chemical / physics index)' },
  { label: 'x²', insert: '^2', title: 'Superscript / exponent' },
  { label: '²⁻', insert: '^2-', title: 'Ion charge (e.g., SO4^2-)' },
  { label: '⁺', insert: '^+', title: 'Cation charge (e.g., Na^+)' },
  { label: '(aq)', insert: '(aq)', title: 'Aqueous phase state' },
  { label: '°C', insert: '°C', title: 'Degrees Celsius' },
  { label: 'Δ', insert: 'Δ', title: 'Delta / heat / change' },
  { label: 'λ', insert: 'λ', title: 'Wavelength (lambda)' },
  { label: 'μ', insert: 'μ', title: 'Micro / friction coefficient (mu)' },
  { label: 'Ω', insert: 'Ω', title: 'Ohm (resistance)' },
  { label: '×10ⁿ', insert: ' × 10^23', title: 'Scientific notation' },
  { label: 'a/b', insert: '\\frac{a}{b}', title: 'Fraction (Physics / Chem equation)' },
  { label: '√', insert: '\\sqrt{x}', title: 'Square root' },
  { label: '±', insert: '±', title: 'Plus-minus / lab uncertainty' },
  { label: 'π', insert: 'π', title: 'Pi' },
  { label: 'θ', insert: 'θ', title: 'Angle (theta)' },
];

// Alias kept for backwards compatibility with existing imports
export const MATH_SYMBOL_TOOLBAR = SCIENCE_SYMBOL_TOOLBAR;

const LATEX_SYMBOLS = [
  [/\\alpha(?![A-Za-z])/g, 'α'],
  [/\\beta(?![A-Za-z])/g, 'β'],
  [/\\gamma(?![A-Za-z])/g, 'γ'],
  [/\\delta(?![A-Za-z])/g, 'δ'],
  [/\\Delta(?![A-Za-z])/g, 'Δ'],
  [/\\theta(?![A-Za-z])/g, 'θ'],
  [/\\lambda(?![A-Za-z])/g, 'λ'],
  [/\\mu(?![A-Za-z])/g, 'μ'],
  [/\\pi(?![A-Za-z])/g, 'π'],
  [/\\rho(?![A-Za-z])/g, 'ρ'],
  [/\\sigma(?![A-Za-z])/g, 'σ'],
  [/\\Sigma(?![A-Za-z])/g, '∑'],
  [/\\omega(?![A-Za-z])/g, 'ω'],
  [/\\Omega(?![A-Za-z])/g, 'Ω'],
  [/\\pm(?![A-Za-z])/g, '±'],
  [/\\times(?![A-Za-z])/g, '×'],
  [/\\cdot(?![A-Za-z])/g, '·'],
  [/\\div(?![A-Za-z])/g, '÷'],
  [/\\leq?(?![A-Za-z])/g, '≤'],
  [/\\geq?(?![A-Za-z])/g, '≥'],
  [/\\neq(?![A-Za-z])/g, '≠'],
  [/\\approx(?![A-Za-z])/g, '≈'],
  [/\\infty(?![A-Za-z])/g, '∞'],
  [/\\int(?![A-Za-z])/g, '∫'],
  [/\\sum(?![A-Za-z])/g, '∑'],
  [/\\prod(?![A-Za-z])/g, '∏'],
  [/\\partial(?![A-Za-z])/g, '∂'],
  [/\\rightarrow|\\to(?![A-Za-z])/g, '→'],
  [/\\rightleftharpoons(?![A-Za-z])/g, '⇌'],
];

/** Render a single Science / Physics / Chemistry formula safely into semantic HTML. */
export function renderFormulaHtml(rawExpr) {
  let safe = escapeHtml(String(rawExpr || '').trim());
  if (!safe) return '';

  // Chemical & math arrows (after HTML escaping: -> is -&gt;, <=> is &lt;=&gt;)
  safe = safe
    .replace(/&lt;=&gt;|&lt;-&gt;/g, '⇌')
    .replace(/-&gt;/g, '→');

  for (const [re, sym] of LATEX_SYMBOLS) {
    safe = safe.replace(re, sym);
  }

  // Scientific notation shorthand: e.g., 6.022e23 or 6.626e-34 -> 6.022 × 10<sup>23</sup>
  safe = safe.replace(/\b(\d+(?:\.\d+)?)[eE]([+-]?\d+)\b/g, '$1 × 10<sup>$2</sup>');

  // Common chemistry subscripts written naturally like 2H2O, CO2, H2SO4, CaSO4, C6H12O6, SO4^2-
  // Run BEFORE creating <sup>/<sub> tags so element symbols ([A-Z][a-z]?) match cleanly across multi-element compounds
  safe = safe.replace(/(?<![a-z])(\d*)([A-Z][a-z]?)(\d+)(?=[A-Z\s+\-→⇌.,;)^(<]|$)/g, '$1$2<sub>$3</sub>');

  // Chemical ionic charges BEFORE generic superscripts so SO4^2-, Fe^3+, NH4^+, Cl^- stay crisp
  safe = safe.replace(/\^\{?(\d*[+-])\}?/g, (_m, charge) => `<sup>${charge.replace(/-/g, '−')}</sup>`);

  // Chemical physical phase tags: (aq), (s), (l), (g)
  safe = safe.replace(/\((aq|s|l|g)\)/g, '<sub class="chem-phase">($1)</sub>');

  // Generic superscripts & subscripts inside inner groups first so nested \frac{... \sqrt{x^2} ...}{...} resolves cleanly
  safe = safe.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>');
  safe = safe.replace(/\^([A-Za-z0-9+\-]+)/g, '<sup>$1</sup>');
  safe = safe.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>');
  safe = safe.replace(/_([A-Za-z0-9]+)/g, '<sub>$1</sub>');

  // \sqrt{expr} before \frac so nested radicals resolve cleanly
  for (let pass = 0; pass < 3; pass++) {
    const next = safe.replace(
      /\\sqrt\{([^{}]+)\}/g,
      '<span class="math-sqrt"><span class="math-rad">√</span><span class="math-radicand">$1</span></span>',
    );
    if (next === safe) break;
    safe = next;
  }

  // \frac{num}{den} (up to 3 nested passes cleanly)
  for (let pass = 0; pass < 3; pass++) {
    const next = safe.replace(
      /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
      '<span class="math-frac"><span class="math-num">$1</span><span class="math-den">$2</span></span>',
    );
    if (next === safe) break;
    safe = next;
  }

  return `<span class="math-expr">${safe}</span>`;
}

/** Heuristic: does an inline backtick span look like a chem/physics formula? */
const FORMULA_LIKE_RE = /[=^√∫∑→⇌]|->|\\frac|\\sqrt|\((?:aq|s|l|g)\)/;

/**
 * Render Science reviewer Markdown containing display `$$...$$`, inline `$...$`,
 * chemical equations, physics formulas, Biology taxonomy italics (`*Homo sapiens*`),
 * headings, lists, and `[Slide X]` / `[Page X]` citations safely (100% XSS-safe).
 */
export function renderRichStudyMarkdown(rawMd) {
  if (!rawMd) return '';
  const blocks = [];
  const displayBlocks = new Set();
  const stash = (html, { display = false } = {}) => {
    const idx = blocks.length;
    blocks.push(html);
    if (display) displayBlocks.add(idx);
    return `\u0000MB${idx}\u0000`;
  };

  // Strip NUL bytes so control-char sentinels are collision-free with arbitrary text.
  let text = String(rawMd).replace(/\0/g, '');

  // Tokenize inline backtick spans BEFORE $$...$$ and $...$ so:
  // - $ inside backticks (e.g. `x = $a$`) never gets hijacked by $...$
  // - non-formula code spans (`**bold**`, `*italic*`, `[Slide 1]`, `pH_meter`) are shielded from Markdown transforms
  text = text.replace(/`([^`\n]+)`/g, (_m, code) => {
    if (FORMULA_LIKE_RE.test(code)) {
      return stash(`<span class="formula-inline">${renderFormulaHtml(code)}</span>`);
    }
    return stash(`<code class="inline-code">${escapeHtml(code)}</code>`);
  });

  // Stash display $$...$$ and inline $...$ BEFORE escapeHtml so formulas are never double-escaped
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) =>
    stash(`<div class="formula-callout">${renderFormulaHtml(expr)}</div>`, { display: true }),
  );
  text = text.replace(/\$([^$\n]{1,180})\$/g, (_m, expr) => stash(renderFormulaHtml(expr)));

  // Escape all remaining raw HTML
  let safe = escapeHtml(text);

  safe = safe
    .replace(/^#### (.+)$/gm, '<h4>$1</h4>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(
      /\[((?:Page|Slide|Section)\s+\d+)\]/gi,
      '<span class="source-pill">$1</span>',
    );

  // Bullet lists
  const lines = safe.split('\n');
  const out = [];
  let inList = false;
  for (const line of lines) {
    const bm = line.match(/^(?:-|•)\s+(.*)$/);
    if (bm) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${bm[1]}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const trimmed = line.trim();
      if (trimmed) {
        const dispMatch = trimmed.match(/^\u0000MB(\d+)\u0000$/);
        const isBlockEl = trimmed.startsWith('<h') || (dispMatch && displayBlocks.has(Number(dispMatch[1])));
        out.push(isBlockEl ? trimmed : `<p>${line}</p>`);
      }
    }
  }
  if (inList) out.push('</ul>');

  let finalHtml = out.join('\n');
  // Restore in reverse order so nested sentinels (e.g., backtick spans inside $$...$$) resolve cleanly.
  for (let idx = blocks.length - 1; idx >= 0; idx--) {
    finalHtml = finalHtml.replace(`\u0000MB${idx}\u0000`, () => blocks[idx]);
  }
  return finalHtml;
}
