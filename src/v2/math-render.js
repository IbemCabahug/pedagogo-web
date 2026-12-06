/**
 * Pedagogo Desk V2: Lightweight Offline Math & Science Formula Renderer (~4 KB, 100% XSS-Safe)
 *
 * Renders fractions (\frac{a}{b}), exponents (x^2, x^{n+1}), subscripts (H_2O, a_{n}),
 * roots (\sqrt{x}), Greek letters, calculus/algebra operators, and chemical arrows (->, <=>)
 * directly into crisp semantic HTML without requiring a 300 KB+ external font bundle.
 */

import { escapeHtml } from '../utils/sanitize.js';

export const MATH_SYMBOL_TOOLBAR = [
  { label: 'a/b', insert: '\\frac{a}{b}', title: 'Fraction' },
  { label: 'x²', insert: '^2', title: 'Squared / superscript' },
  { label: 'xₙ', insert: '_n', title: 'Subscript (math / chemistry)' },
  { label: '√', insert: '\\sqrt{x}', title: 'Square root' },
  { label: '±', insert: '±', title: 'Plus-minus' },
  { label: '≤', insert: '≤', title: 'Less than or equal' },
  { label: '≥', insert: '≥', title: 'Greater than or equal' },
  { label: '≠', insert: '≠', title: 'Not equal' },
  { label: '≈', insert: '≈', title: 'Approximately equal' },
  { label: 'π', insert: 'π', title: 'Pi' },
  { label: 'θ', insert: 'θ', title: 'Theta' },
  { label: 'Δ', insert: 'Δ', title: 'Delta (change)' },
  { label: 'λ', insert: 'λ', title: 'Lambda (wavelength)' },
  { label: '∑', insert: '∑', title: 'Summation' },
  { label: '∫', insert: '∫', title: 'Integral' },
  { label: '→', insert: '→', title: 'Reaction arrow / approaches' },
  { label: '⇌', insert: '⇌', title: 'Equilibrium arrow' },
  { label: '°C', insert: '°C', title: 'Degrees Celsius' },
];

const LATEX_SYMBOLS = [
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\theta\b/g, 'θ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\pi\b/g, 'π'],
  [/\\sigma\b/g, 'σ'],
  [/\\Sigma\b/g, '∑'],
  [/\\omega\b/g, 'ω'],
  [/\\Omega\b/g, 'Ω'],
  [/\\pm\b/g, '±'],
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\div\b/g, '÷'],
  [/\\leq?\b/g, '≤'],
  [/\\geq?\b/g, '≥'],
  [/\\neq\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\infty\b/g, '∞'],
  [/\\int\b/g, '∫'],
  [/\\sum\b/g, '∑'],
  [/\\partial\b/g, '∂'],
  [/\\rightarrow|\\to\b/g, '→'],
  [/\\rightleftharpoons/g, '⇌'],
];

/** Render a single math/chemistry expression safely into semantic HTML. */
export function renderFormulaHtml(rawExpr) {
  let safe = escapeHtml(String(rawExpr || '').trim());
  if (!safe) return '';

  // Chemical & math arrows (after HTML escaping: -> is -&gt;, <=> is &lt;=&gt;)
  safe = safe
    .replace(/&lt;=&gt;|<->/g, '⇌')
    .replace(/-&gt;/g, '→');

  for (const [re, sym] of LATEX_SYMBOLS) {
    safe = safe.replace(re, sym);
  }

  // Common chemistry subscripts written naturally like 2H2O, CO2, H2SO4 (run before HTML spans so tag names aren't touched)
  safe = safe.replace(/(?<![A-Za-z])(\d*)([A-Z][a-z]?)(\d+)(?=[A-Z\s+\-→⇌.,;)]|$)/g, '$1$2<sub>$3</sub>');

  // Superscripts & subscripts inside inner groups first so nested \frac{... \sqrt{x^2} ...}{...} resolves cleanly
  safe = safe.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>');
  safe = safe.replace(/\^([A-Za-z0-9+\-]+)/g, '<sup>$1</sup>');
  safe = safe.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>');
  safe = safe.replace(/_([A-Za-z0-9]+)/g, '<sub>$1</sub>');

  // \sqrt{expr} before \frac so \frac{-b ± \sqrt{b^2 - 4ac}}{2a} has no inner braces left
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

/**
 * Render reviewer Markdown containing inline `$...$`, block `$$...$$`, inline code formulas,
 * bold, lists, headings, and `[Slide X]` / `[Page X]` citations safely (100% XSS-safe).
 */
export function renderRichStudyMarkdown(rawMd) {
  if (!rawMd) return '';
  const blocks = [];

  // Stash display blocks $$...$$ before escaping so formulas render crisply inside callout boxes
  let text = String(rawMd).replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) => {
    const idx = blocks.length;
    blocks.push(`<div class="formula-callout">${renderFormulaHtml(expr)}</div>`);
    return `@@MATHBLOCK_${idx}@@`;
  });

  // Escape all raw HTML first
  let safe = escapeHtml(text);

  // Inline $...$ formulas
  safe = safe.replace(/\$([^$\n]{1,160})\$/g, (_m, expr) => renderFormulaHtml(expr));

  // Inline backtick code spans — render formulas cleanly if they look like math/chem
  safe = safe.replace(/`([^`]+)`/g, (_m, code) => {
    if (/[=^_√∫∑→⇌]|\\frac|\\sqrt/.test(code)) {
      return `<span class="formula-inline">${renderFormulaHtml(code)}</span>`;
    }
    return `<code class="inline-code">${code}</code>`;
  });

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
      out.push(line);
    }
  }
  if (inList) out.push('</ul>');

  let html = out.join('\n').replace(/\n{2,}/g, '<br><br>');
  html = html.replace(/@@MATHBLOCK_(\d+)@@/g, (_m, idx) => blocks[Number(idx)] || '');
  return html;
}
