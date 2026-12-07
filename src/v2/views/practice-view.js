/**
 * Pedagogo Desk V2 — 4-Mode BSEd Science Study Deck & Future LET Science Question Bank
 * Mode 1: Laws, Equations & Chemical Formulas
 * Mode 2: Step-by-Step Worked Examples (Stoichiometry, Physics, Genetics — "Reveal Next Step")
 * Mode 3: Low-Pressure 5-Min Recall / Quiz (Got it / Shaky / Review again)
 * Mode 4: Lab Practical / Specimen & Diagram ID (Hide-and-reveal visual identification)
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { computeQuietGrowth } from '../companion-engine.js';
import { getDeskCapabilities } from '../gate-policy.js';
import { renderFormulaHtml, renderRichStudyMarkdown } from '../math-render.js';

function confidencePill(conf) {
  if (conf === 'solid') return '<span class="pill pill-green">Solid</span>';
  if (conf === 'shaky') return '<span class="pill pill-warn">Shaky</span>';
  return '<span class="pill">New</span>';
}

export function renderPracticeView(state, ctx = {}) {
  const { subjects, studyItems, syncMeta } = state;
  const caps = ctx.capabilities || getDeskCapabilities(syncMeta?.role || 'main');
  const subFilter = ctx.practiceSubjectId || 'ALL';
  const mode = ctx.practiceMode || 'formulas'; // 'formulas' | 'examples' | 'recall' | 'practical'

  const scoped = studyItems.filter((i) => subFilter === 'ALL' || i.subjectId === subFilter);
  const formulas = scoped.filter((i) => i.itemType === 'formula');
  const examples = scoped.filter((i) => i.itemType === 'worked_example');
  const practicals = scoped.filter((i) => i.itemType === 'specimen_id');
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
                      <span class="pill pill-green">${escapeHtml(subj?.code || 'Science')}</span>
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
                  ${
                    caps.canRateStudyItems
                      ? `<div class="row">
                          <button type="button" class="btn btn-soft btn-sm" data-action="rate-item" data-item-id="${escapeHtml(f.id)}" data-rating="solid">Got it (Solid)</button>
                          <button type="button" class="btn btn-sm" data-action="rate-item" data-item-id="${escapeHtml(f.id)}" data-rating="shaky">Still Shaky</button>
                        </div>`
                      : '<span class="muted">Practice preview only - mastery stays on the main desk.</span>'
                  }
                </article>`;
            })
            .join('')}</div>`
        : `
          <div class="card">
            <h3>No Science laws or equations saved yet</h3>
            <p class="muted">Save key Physics formulas (e.g., <code>F = ma</code>, <code>v = fλ</code>), Chemistry equations (e.g., <code>PV = nRT</code>, <code>2H₂(g) + O₂(g) → 2H₂O(l)</code>), or Biology laws — or extract them directly in <strong>Reviewer Studio</strong>.</p>
            <div><button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="formula">+ Add Science Formula / Law</button></div>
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
                    ${
                      caps.canRateStudyItems
                        ? `<button type="button" class="btn btn-soft btn-sm" data-action="rate-item" data-item-id="${escapeHtml(ex.id)}" data-rating="solid" data-used-hint="false">Solved It (Solid)</button>
                           <button type="button" class="btn btn-sm" data-action="rate-item" data-item-id="${escapeHtml(ex.id)}" data-rating="shaky" data-used-hint="true">Needed Hint (Shaky)</button>`
                        : ''
                    }
                  </div>
                </article>`;
            })
            .join('')}</div>`
        : `
          <div class="card">
            <h3>No Science worked examples yet</h3>
            <p class="muted">Save stoichiometry, molarity, Punnett square genetics, or Physics kinematics problems step-by-step so you can solve independently before peeking at Step 1, Step 2, Step 3.</p>
            <div><button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="worked_example">+ Add Worked Example</button></div>
          </div>`;
  } else if (mode === 'practical') {
    bodyHtml =
      practicals.length > 0
        ? `<div class="grid-2">${practicals
            .map((item) => {
              const subj = subjects.find((s) => s.id === item.subjectId);
              const revealed = ctx.revealedPracticals?.has(item.id);
              const photo = item.photoAttachment;
              return `
                <article class="card">
                  <div class="row-between">
                    <div class="row">
                      <span class="pill pill-violet">${escapeHtml(subj?.code || 'Lab Practical')}</span>
                      ${confidencePill(item.confidence)}
                    </div>
                    <div class="row">
                      <button type="button" class="btn btn-sm" data-action="edit-study-item" data-item-id="${escapeHtml(item.id)}">Edit</button>
                      <button type="button" class="btn btn-danger btn-sm" data-action="delete-study-item" data-item-id="${escapeHtml(item.id)}">×</button>
                    </div>
                  </div>
                  <h3>${renderRichStudyMarkdown(item.prompt)}</h3>
                  ${
                    photo?.objectKey
                      ? `<div class="row"><button type="button" class="btn btn-soft btn-sm" data-action="view-notebook-photo" data-photo-key="${escapeHtml(photo.objectKey)}">View Specimen / Diagram Photo (${Math.max(1, Math.round((photo.bytes || 0) / 1024))} KB)</button></div>`
                      : ''
                  }
                  ${
                    revealed
                      ? `
                        <div class="step-box">
                          <strong>Identification / Function:</strong>
                          <div class="prose-body" style="margin-top:4px;">${renderRichStudyMarkdown(item.answer || '')}</div>
                        </div>
                        <div class="row">
                          ${
                            caps.canRateStudyItems
                              ? `<button type="button" class="btn btn-primary btn-sm" data-action="rate-item" data-item-id="${escapeHtml(item.id)}" data-rating="solid">Identified (Solid)</button>
                                 <button type="button" class="btn btn-soft btn-sm" data-action="rate-item" data-item-id="${escapeHtml(item.id)}" data-rating="shaky">Shaky</button>`
                              : ''
                          }
                          <button type="button" class="btn btn-sm" data-action="toggle-practical" data-item-id="${escapeHtml(item.id)}">Hide Label</button>
                        </div>`
                      : `<div><button type="button" class="btn btn-primary btn-sm" data-action="toggle-practical" data-item-id="${escapeHtml(item.id)}">Reveal Specimen / Label</button></div>`
                  }
                </article>`;
            })
            .join('')}</div>`
        : `
          <div class="card">
            <h3>No Lab Practical / Specimen ID cards yet</h3>
            <p class="muted">Create hide-and-reveal identification cards for microscope slides, Zoology/Botany specimens, Anatomy parts, rock minerals, or lab glassware — pair with compressed photos snapped on your Nest phone.</p>
            <div><button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="specimen_id">+ Add Specimen / Diagram Card</button></div>
          </div>`;
  } else {
    // Mode 3: Low-pressure 5-minute Recall / Quiz
    const activeIdx = Math.min(ctx.drillIndex || 0, Math.max(0, recallDeck.length - 1));
    const current = recallDeck[activeIdx] || null;
    if (!current) {
      bodyHtml = `
        <div class="card">
          <h3>Your Science practice deck is empty</h3>
          <p class="muted">Add a law/formula, worked example, recall card, or lab practical specimen — every item stays subject-tagged for college exams and future LET Science prep.</p>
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
        <section class="card" aria-label="5-minute calm Science recall">
          <div class="row-between">
            <div class="row">
              <span class="pill pill-green">${escapeHtml(subj?.code || 'Science Deck')}</span>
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
                    ${
                      caps.canRateStudyItems
                        ? `<button type="button" class="btn btn-primary" data-action="drill-rate" data-item-id="${escapeHtml(current.id)}" data-rating="solid">Got it (Solid)</button>
                           <button type="button" class="btn btn-soft" data-action="drill-rate" data-item-id="${escapeHtml(current.id)}" data-rating="shaky">Shaky</button>
                           <button type="button" class="btn" data-action="drill-rate" data-item-id="${escapeHtml(current.id)}" data-rating="review_again">Review again</button>`
                        : `<button type="button" class="btn btn-primary" data-action="next-drill-card">Next Card</button>`
                    }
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
        <h1 class="display-title">Practice &amp; Science Deck</h1>
        <p class="muted">4-Mode BSEd Science Deck · Equations &amp; Laws, Worked Examples, 5-Min Recall, and Lab Practical Specimen ID.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-soft" data-action="open-science-ref">Periodic Table &amp; Units</button>
        <button type="button" class="btn btn-primary" data-action="new-study-item" data-item-type="${mode === 'examples' ? 'worked_example' : mode === 'formulas' ? 'formula' : mode === 'practical' ? 'specimen_id' : 'recall'}">+ Add Study Item</button>
      </div>
    </header>

    <div class="card">
      <div class="row-between">
        <div class="seg-tabs" role="tablist" aria-label="Science study mode">
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'formulas'}" data-practice-mode="formulas">Laws &amp; Equations (${formulas.length})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'examples'}" data-practice-mode="examples">Worked Examples (${examples.length})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'recall'}" data-practice-mode="recall">5-Min Recall (${recallDeck.length})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${mode === 'practical'}" data-practice-mode="practical">Lab Practical / ID (${practicals.length})</button>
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
