/**
 * Pedagogo Desk V2 — Guided 3-Step Reviewer Studio (Offline .pdf / .pptx / .docx)
 * Step 1: Drop lecture file -> Source-Anchored Offline Extraction (explicit warnings, never silent)
 * Step 2: Edit compact Reviewer & Formula Sheet with Math/Science Symbol Toolbar
 * Step 3: Save compact reviewer (syncs in KB to phone) + Send items to Practice Deck + Copy Study Prompt
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { SCIENCE_SYMBOL_TOOLBAR, renderRichStudyMarkdown } from '../math-render.js';

export function renderStudioView(state, ctx) {
  const { subjects, reviewers } = state;
  const activeId = ctx.activeReviewerId;
  const active = reviewers.find((r) => r.id === activeId) || null;
  const draft = ctx.studioDraft || null;
  const subjectFilter = ctx.studioSubjectFilter || 'ALL';
  const filteredReviewers = reviewers
    .filter((r) => subjectFilter === 'ALL' || r.subjectId === subjectFilter)
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  const subjectOptions = subjects
    .map(
      (s) =>
        `<option value="${escapeHtml(s.id)}" ${(draft?.subjectId || active?.subjectId) === s.id ? 'selected' : ''}>${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`,
    )
    .join('');

  const toolbarHtml = SCIENCE_SYMBOL_TOOLBAR.map(
    (sym) =>
      `<button type="button" class="sym-btn" data-insert-symbol="${escapeHtml(sym.insert)}" title="${escapeHtml(sym.title)}">${escapeHtml(sym.label)}</button>`,
  ).join('');

  const editing = draft || active;
  const warnings = editing?.extractionWarnings || [];
  const warningsHtml =
    warnings.length > 0
      ? `
        <div class="notice-warn" role="alert">
          <strong>Extraction notice (${escapeHtml(editing.completeness || 'partial')}):</strong>
          <ul style="margin:6px 0 0;padding-left:18px;">
            ${warnings.map((w) => `<li>${escapeHtml(w.message || String(w))}</li>`).join('')}
          </ul>
        </div>`
      : '';

  const photos = Array.isArray(editing?.photoAttachments) ? editing.photoAttachments : [];
  const photosHtml =
    photos.length > 0
      ? `
        <div class="stack" style="gap:8px;padding-top:10px;border-top:1px solid var(--nest-border);">
          <h3>Notebook / Whiteboard Photos (${photos.length})</h3>
          <div class="row">
            ${photos
              .map(
                (p) => `
                  <div class="slot-card" style="padding:10px 12px;">
                    <div>
                      <strong>${escapeHtml(p.caption || 'Notebook photo')}</strong>
                      <div class="muted tabular">${Math.max(1, Math.round((p.bytes || 0) / 1024))} KB</div>
                    </div>
                    <button type="button" class="btn btn-sm" data-action="view-notebook-photo" data-photo-key="${escapeHtml(p.objectKey)}">View photo</button>
                  </div>`,
              )
              .join('')}
          </div>
        </div>`
      : '';

  const suggestedCount = Array.isArray(draft?.suggestedCards) ? draft.suggestedCards.length : 0;

  const editorHtml = editing
    ? `
      <section class="card" aria-label="Reviewer editor">
        <div class="card-header">
          <div class="stack" style="gap:2px;">
            <div class="row">
              <span class="pill pill-green">${draft ? 'Step 2 · Draft Extracted Offline' : 'Saved Compact Reviewer'}</span>
              ${editing.sourceFileMeta?.filename ? `<span class="pill">${escapeHtml(editing.sourceFileMeta.filename)}</span>` : ''}
            </div>
            <h2>${escapeHtml(editing.title || 'Untitled Reviewer')}</h2>
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm" data-action="copy-study-prompt">Copy Study Prompt</button>
            ${suggestedCount > 0 ? `<button type="button" class="btn btn-soft btn-sm" data-action="send-suggested-cards">Send ${suggestedCount} Items to Practice</button>` : ''}
            <button type="button" class="btn btn-primary btn-sm" data-action="save-reviewer">Save Reviewer</button>
            ${active && !draft ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete-reviewer" data-reviewer-id="${escapeHtml(active.id)}">Delete</button>` : ''}
          </div>
        </div>

        ${warningsHtml}

        <div class="grid-2">
          <div class="field">
            <label for="studio-rev-title">Reviewer Title</label>
            <input id="studio-rev-title" class="input" type="text" value="${escapeHtml(editing.title || '')}" placeholder="e.g., Ch. 4 Stoichiometry & Limiting Reactants">
          </div>
          <div class="field">
            <label for="studio-rev-subject">Subject</label>
            <select id="studio-rev-subject" class="select">
              <option value="">General / Unassigned</option>
              ${subjectOptions}
            </select>
          </div>
        </div>

        <div class="field">
          <div class="row-between">
            <label for="studio-rev-markdown">Compact Science Reviewer &amp; Equations (use $...$ or $$...$$ for chemical/physics notation, *Genus species* for taxonomy)</label>
            <button type="button" class="btn btn-soft btn-sm" data-action="open-science-ref">Periodic Table &amp; Units</button>
          </div>
          <div class="symbol-toolbar" role="toolbar" aria-label="Science notation symbol toolbar">${toolbarHtml}</div>
          <textarea id="studio-rev-markdown" class="textarea" style="min-height:220px;" placeholder="Extracted headings, chemical reactions, laws, processes, and [Slide X] / [Page X] notes appear here…">${escapeHtml(editing.contentMarkdown || '')}</textarea>
        </div>

        <div class="card" style="background:var(--nest-canvas);">
          <div class="row-between">
            <h3>Live Rendered Preview (As Seen on Phone)</h3>
            <span class="muted tabular">${Math.max(1, Math.ceil(new Blob([editing.contentMarkdown || '']).size / 1024))} KB synced text</span>
          </div>
          <div id="studio-live-preview" class="prose-body scroll-x">${renderRichStudyMarkdown(editing.contentMarkdown || '')}</div>
        </div>

        ${photosHtml}
      </section>`
    : '';

  const listHtml =
    filteredReviewers.length > 0
      ? filteredReviewers
          .map((r) => {
            const subj = subjects.find((s) => s.id === r.subjectId);
            const isSel = active && active.id === r.id && !draft;
            return `
              <div class="slot-card" style="${isSel ? 'border-color:var(--study-accent);background:var(--study-accent-soft);' : ''}">
                <div class="slot-meta">
                  <div class="row">
                    <span class="pill pill-green">${escapeHtml(subj?.code || 'General')}</span>
                    <span class="muted tabular">${Math.max(1, Math.ceil((r.contentMarkdown || '').length / 1024))} KB</span>
                  </div>
                  <strong>${escapeHtml(r.title)}</strong>
                  <span class="muted">Updated ${escapeHtml(new Date(r.updatedAt).toLocaleDateString())}</span>
                </div>
                <button type="button" class="btn btn-sm" data-action="open-reviewer" data-reviewer-id="${escapeHtml(r.id)}">Open</button>
              </div>`;
          })
          .join('')
      : `<p class="muted">No saved reviewers yet. Drop a lecture PDF, PPTX, or DOCX above — or click <strong>New Blank Reviewer</strong>.</p>`;

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">Guided Reviewer Studio</h1>
        <p class="muted">Drop heavy lecture files locally on your laptop → extract source-cited formulas &amp; notes → sync tiny KB reviewers to The Nest.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-primary" data-action="new-blank-reviewer">+ New Blank Reviewer</button>
      </div>
    </header>

    <section class="card" aria-label="Step 1: Import lecture document">
      <div class="dropzone" id="studio-dropzone" tabindex="0" role="button" aria-label="Upload PDF, PPTX, DOCX, or TXT file for offline extraction">
        <input type="file" id="studio-file-input" accept=".pdf,.pptx,.docx,.txt,.md" hidden>
        <h3>Step 1 · Drop a Lecture File (.pdf, .pptx, .docx, .txt)</h3>
        <p class="muted" style="margin:6px auto 12px;">100% offline in your browser — raw files never burn mobile data. Scanned pages and image equations are clearly flagged.</p>
        <button type="button" class="btn btn-soft btn-sm" id="btn-studio-pick-file">Choose File from Laptop</button>
        ${ctx.studioBusy ? `<p class="pill pill-info" style="margin-top:10px;">Extracting offline…</p>` : ''}
      </div>
    </section>

    ${editorHtml}

    <section class="card">
      <div class="card-header">
        <h2>Saved Compact Reviewers (${filteredReviewers.length})</h2>
        <select id="studio-filter-subject" class="select" style="width:auto;min-width:180px;" aria-label="Filter reviewers by subject">
          <option value="ALL" ${subjectFilter === 'ALL' ? 'selected' : ''}>All subjects</option>
          ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${subjectFilter === s.id ? 'selected' : ''}>${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`).join('')}
        </select>
      </div>
      <div class="stack">${listHtml}</div>
    </section>
  `;
}
