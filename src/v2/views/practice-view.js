/**
 * Pedagogo Desk V2 — Gentle 3-Mode Math/Science Study Deck & Future LET/Teaching Question Bank
 * Mode 1: Formula & Concept Cheat Sheet
 * Mode 2: Step-by-Step Worked Examples ("Reveal Next Step" + hint tracking)
 * Mode 3: Low-Pressure 5-Min Recall / Quiz (Got it / Shaky / Review again)
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { computeQuietGrowth } from '../companion-engine.js';
import { renderFormulaHtml, renderRichStudyMarkdown } from '../math-render.js';

function confidencePill(conf) {
  if (conf === 'solid') return '<span class="pill pill-green">Solid</span>';
  if (conf === 'shaky') return '<span class="pill pill-warn">Shaky</span>';
  return '<span class="pill">New</span>';
}

export function renderPracticeView(state, ctx) {
  const { subjects, studyItems } = state;
  const subFilter = ctx.practiceSubjectId || 'ALL';
  const mode = ctx.practiceMode || 'formulas'; // 'formulas' | 'examples' | 'recall'

  const scoped = studyItems.filter((i) => subFilter === 'ALL' || i.subjectId === subFilter);
  const formulas = scoped.filter((i) => i.itemType === 'formula');
  const examples = scoped.filter((i) => i.itemType === 'worked_example');
  const recallDeck = [...scoped].sort((a, b) => {
    const rank = { shaky: 0, new: 1, solid: 2 };
    return (rank[a.confidence || 'new'] ?? 1) - (rank[b.confidence || 'new'] ?? 1);
  });

  const growth = computeQuietGrowth(scoped, subjects);
  let bodyHtml = '';

  if (mode === 'formulas') {
    bodyHtml =
      formulas.length > 0
        ? `<div class="grid-2">${formulas
            .map((f) => {
              const subj = subjects.find((s) => s.id === f.subjectId);
              return `
                <article class="card">
                  <div class="row-between">
                    <div class="row">
                      <span class="pill pill-green">${escapeHtml(subj?.code || 'General')}</span>
                      ${confidencePill(f.confidence)}
                    </div>
                    <div class="row">
                      <button type="button" class="btn btn-sm" data-action="edit-study-item" data-item-id="${escapeHtml(f.id)}">Edit</button>
                      <button type="button" class="btn btn-danger btn-sm" data-action="delete-study-item" data-item-id="${escapeHtml(f.id)}">×</button>
                    </div>
                  </div>
                  <h3>${escapeHtml(f.prompt)}</h3>
                  <div class="formula-callout">${renderFormulaHtml(f.answer || '')}</div>
                  ${f.sourceSlideRef ? `<span class="muted">Source: ${escapeHtml(f.sourceSlideRef)}</span>` : ''}
                  <div class="row">
                    <button type="button" class="btn btn-soft btn-sm" data-action="rate-item" data-item-id="${escapeHtml(f.id)}" data-rating="solid">Got it (Solid)</button>
                    <button type="button" class="btn btn-sm" data-action="rate-item" data-item-id="${escapeHtml(f.id)}" data-rating="shaky">Still Shaky</button>
                  </div>
                </article>`;
            })
            .join('')}</div>`
        : `
          <div class="card">
            <h3>No formulas saved here yet</h3>
            <p class="muted">Add key equations and science laws — or extract them directly from lecture slides in <strong>Reviewer Studio</strong>.</p>
            <div><button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="formula">+ Add Formula</button></div>
          </div>`;
  } else if (mode === 'examples') {
    bodyHtml =
      examples.length > 0
        ? `<div class="stack">${examples
            .map((ex) => {
              const steps = Array.isArray(ex.steps) && ex.steps.length > 0 ? ex.steps : String(ex.answer || '').split('\n').filter(Boolean);
              const revealedCount = ctx.revealedSteps?.get(ex.id) || 0;
              const subj = subjects.find((s) => s.id === ex.subjectId);
              const visibleSteps = steps.slice(0, revealedCount);
              const allShown = revealedCount >= steps.length;

              return `
                <article class="card">
                  <div class="row-between">
                    <div class="row">
                      <span class="pill pill-info">${escapeHtml(subj?.code || 'Worked Example')}</span>
                      ${confidencePill(ex.confidence)}
                      <span class="muted tabular">${revealedCount}/${steps.length} steps shown</span>
                    </div>
                    <div class="row">
                      <button type="button" class="btn btn-sm" data-action="edit-study-item" data-item-id="${escapeHtml(ex.id)}">Edit</button>
                      <button type="button" class="btn btn-danger btn-sm" data-action="delete-study-item" data-item-id="${escapeHtml(ex.id)}">×</button>
                    </div>
                  </div>
                  <h3>${renderRichStudyMarkdown(ex.prompt)}</h3>
                  <div class="stack">
                    ${visibleSteps
                      .map(
                        (st, idx) => `
                          <div class="step-box">
                            <span class="pill pill-green" style="margin-bottom:4px;">Step ${idx + 1}</span>
                            <div>${renderRichStudyMarkdown(st)}</div>
                          </div>`,
                      )
                      .join('')}
                  </div>
                  <div class="row">
                    ${
                      !allShown
                        ? `<button type="button" class="btn btn-primary btn-sm" data-action="reveal-next-step" data-item-id="${escapeHtml(ex.id)}">Reveal Step ${revealedCount + 1}</button>`
                        : `<button type="button" class="btn btn-sm" data-action="reset-steps" data-item-id="${escapeHtml(ex.id)}">Hide Steps</button>`
                    }
                    <button type="button" class="btn btn-soft btn-sm" data-action="rate-item" data-item-id="${escapeHtml(ex.id)}" data-rating="solid" data-used-hint="${revealedCount > 0 ? 'false' : 'false'}">Solved It (Solid)</button>
                    <button type="button" class="btn btn-sm" data-action="rate-item" data-item-id="${escapeHtml(ex.id)}" data-rating="shaky" data-used-hint="true">Needed Hint (Shaky)</button>
                  </div>
                </article>`;
            })
            .join('')}</div>`
        : `
          <div class="card">
            <h3>No worked examples yet</h3>
            <p class="muted">Save tricky Math/Science problems step-by-step so you can practice solving independently before peeking at Step 1, Step 2, Step 3.</p>
            <div><button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="worked_example">+ Add Worked Example</button></div>
          </div>`;
  } else {
    // Mode 3: Low-pressure 5-minute Recall / Quiz
    const activeIdx = Math.min(ctx.drillIndex || 0, Math.max(0, recallDeck.length - 1));
    const current = recallDeck[activeIdx] || null;
    if (!current) {
      bodyHtml = `
        <div class="card">
          <h3>Your practice deck is empty</h3>
          <p class="muted">Add a formula, worked example, or recall card — every item stays organized by subject and grows into your future LET &amp; Teaching Question Bank.</p>
          <div><button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="recall">+ Add Recall Card</button></div>
        </div>`;
    } else {
      const subj = subjects.find((s) => s.id === current.subjectId);
      const revealed = Boolean(ctx.drillAnswerShown);
      const answerContent =
        current.itemType === 'formula'
          ? `<div class="formula-callout">${renderFormulaHtml(current.answer || '')}</div>`
          : current.itemType === 'worked_example' && Array.isArray(current.steps)
            ? current.steps
                .map((st, idx) => `<div class="step-box"><strong>Step ${idx + 1}:</strong> ${renderRichStudyMarkdown(st)}</div>`)
                .join('')
            : `<div class="prose-body">${renderRichStudyMarkdown(current.answer || '')}</div>`;

      bodyHtml = `
        <section class="card" aria-label="5-minute calm recall">
          <div class="row-between">
            <div class="row">
              <span class="pill pill-green">${escapeHtml(subj?.code || 'Study Deck')}</span>
              ${confidencePill(current.confidence)}
              <span class="muted tabular">Card ${activeIdx + 1} of ${recallDeck.length}</span>
            </div>
            <button type="button" class="btn btn-sm" data-action="next-drill-card">Skip for now</button>
          </div>
          <div style="padding:14px 0;">
            <h2 style="font-size:1.2rem;">${renderRichStudyMarkdown(current.prompt)}</h2>
            ${current.sourceSlideRef ? `<p class="muted" style="margin-top:6px;">Source: ${escapeHtml(current.sourceSlideRef)}</p>` : ''}
          </div>
          ${
            revealed
              ? `
                <div class="stack" style="padding-top:12px;border-top:1px solid var(--nest-border);">
                  ${answerContent}
                  <div class="row" style="margin-top:8px;">
                    <button type="button" class="btn btn-primary" data-action="drill-rate" data-item-id="${escapeHtml(current.id)}" data-rating="solid">Got it (Solid)</button>
                    <button type="button" class="btn btn-soft" data-action="drill-rate" data-item-id="${escapeHtml(current.id)}" data-rating="shaky">Shaky</button>
                    <button type="button" class="btn" data-action="drill-rate" data-item-id="${escapeHtml(current.id)}" data-rating="review_again">Review again</button>
                  </div>
                </div>`
              : `<div><button type="button" class="btn btn-primary" data-action="reveal-drill-answer">Show Answer</button></div>`
          }
        </section>`;
    }
  }

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">Practice &amp; Formulas</h1>
        <p class="muted">3-Mode Study Deck · Every question stays subject-tagged for college exams and future LET / teaching prep.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="${mode === 'examples' ? 'worked_example' : mode === 'formulas' ? 'formula' : 'recall'}">+ Add Study Item</button>
      </div>
    </header>

    <div class="card">
      <div class="row-between">
        <div class="seg-tabs" role="tablist" aria-label="Study mode">
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'formulas'}" data-practice-mode="formulas">Formulas (${formulas.length})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'examples'}" data-practice-mode="examples">Worked Examples (${examples.length})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'recall'}" data-practice-mode="recall">5-Min Recall (${recallDeck.length})</button>
        </div>

        <div class="row">
          <select id="practice-subject-select" class="select" style="width:auto;min-width:170px;" aria-label="Filter study items by subject">
            <option value="ALL" ${subFilter === 'ALL' ? 'selected' : ''}>All subjects</option>
            ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${subFilter === s.id ? 'selected' : ''}>${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="row tabular" style="font-size:0.86rem;">
        <span class="pill pill-green">${growth.totalSolid} Solid</span>
        <span class="pill pill-warn">${growth.totalShaky} Shaky</span>
        <span class="pill">${growth.totalNew} New</span>
      </div>
    </div>

    ${bodyHtml}
  `;
}
