/**
 * Pedagogo Desk V2 — 1 Unified Demo Lesson Planner (Early College ProfEd)
 * Consolidates legacy LessonPlanStudio & LessonPlanBuilder:
 * - 4As, 7Es, and Basic DLP templates
 * - Official 37-strand DepEd DO 42 s. 2017 PPST selector (all 4 legacy errors corrected)
 * - Editable profile-based school header (zero hardcoded "Mabolo National High School")
 * - Instructional Materials (IMs) checklist + clean Print / Save as PDF (retires fake .doc)
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { LESSON_PLAN_CORE_PPST, PPST_STRANDS } from '../../data/ppst-strands.js';

export const TEMPLATE_SECTIONS = {
  '4As': [
    { key: 'activity', label: '1. Activity (Engage & Explore)' },
    { key: 'analysis', label: '2. Analysis (Process & Question)' },
    { key: 'abstraction', label: '3. Abstraction (Core Concept & Formulas)' },
    { key: 'application', label: '4. Application (Guided & Independent Practice)' },
    { key: 'assessment', label: '5. Assessment / Exit Check' },
  ],
  '7Es': [
    { key: 'elicit', label: '1. Elicit (Prior Knowledge)' },
    { key: 'engage', label: '2. Engage (Hook / Phenomenon)' },
    { key: 'explore', label: '3. Explore (Hands-on / Inquiry)' },
    { key: 'explain', label: '4. Explain (Formal Concept)' },
    { key: 'elaborate', label: '5. Elaborate (Transfer / Problem Solving)' },
    { key: 'evaluate', label: '6. Evaluate (Formative Check)' },
    { key: 'extend', label: '7. Extend (Real-World Connection)' },
  ],
  DLP: [
    { key: 'review', label: 'I. Review / Drill' },
    { key: 'motivation', label: 'II. Motivation' },
    { key: 'presentation', label: 'III. Presentation & Discussion' },
    { key: 'practice', label: 'IV. Guided Practice' },
    { key: 'generalization', label: 'V. Generalization' },
    { key: 'evaluation', label: 'VI. Evaluation' },
    { key: 'assignment', label: 'VII. Assignment / Enrichment' },
  ],
};

export function renderLessonView(state, ctx) {
  const { subjects, lessonPlans, profile } = state;
  const activeId = ctx.activeLessonId;
  const active = lessonPlans.find((p) => p.id === activeId) || null;
  const draft = ctx.lessonDraft || active || {
    id: null,
    templateType: '4As',
    title: '',
    topic: '',
    subjectId: '',
    gradeLevel: 'Grade 8',
    schoolHeader: profile.schoolDefault || '',
    objectives: '',
    sections: {},
    imsChecklist: [],
    ppstStrands: ['1.1', '4.1'],
  };

  const tpl = TEMPLATE_SECTIONS[draft.templateType] ? draft.templateType : '4As';
  const secDefs = TEMPLATE_SECTIONS[tpl];
  const selectedStrands = new Set(Array.isArray(draft.ppstStrands) ? draft.ppstStrands : []);
  const imsText = (Array.isArray(draft.imsChecklist) ? draft.imsChecklist : []).join('\n');

  const strandChips = LESSON_PLAN_CORE_PPST.map(
    (st) => `
      <label class="pill ${selectedStrands.has(st.value) ? 'pill-green' : ''}" style="cursor:pointer;">
        <input type="checkbox" name="lp-ppst" value="${escapeHtml(st.value)}" ${selectedStrands.has(st.value) ? 'checked' : ''} style="margin:0 4px 0 0;">
        <span>${escapeHtml(st.value)} — ${escapeHtml(st.label.replace(/^PPST \d+\.\d+ — /, '').slice(0, 44))}</span>
      </label>`,
  ).join('');

  const sectionsHtml = secDefs
    .map(
      (sec) => `
        <div class="field">
          <label for="lp-sec-${escapeHtml(sec.key)}">${escapeHtml(sec.label)}</label>
          <textarea id="lp-sec-${escapeHtml(sec.key)}" class="textarea" data-lp-section="${escapeHtml(sec.key)}" style="min-height:84px;">${escapeHtml(draft.sections?.[sec.key] || '')}</textarea>
        </div>`,
    )
    .join('');

  const libraryHtml =
    lessonPlans.length > 0
      ? lessonPlans
          .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
          .map(
            (p) => `
            <div class="slot-card" style="${active && active.id === p.id && !ctx.lessonDraft ? 'border-color:var(--study-accent);background:var(--study-accent-soft);' : ''}">
              <div class="slot-meta">
                <div class="row">
                  <span class="pill pill-green">${escapeHtml(p.templateType || '4As')}</span>
                  <span class="pill">${escapeHtml(p.gradeLevel || 'Secondary')}</span>
                </div>
                <strong>${escapeHtml(p.title || 'Untitled Demo Plan')}</strong>
                <span class="muted">Updated ${escapeHtml(new Date(p.updatedAt).toLocaleDateString())}</span>
              </div>
              <div class="row">
                <button type="button" class="btn btn-sm" data-action="open-lesson" data-lesson-id="${escapeHtml(p.id)}">Open</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete-lesson" data-lesson-id="${escapeHtml(p.id)}">Delete</button>
              </div>
            </div>`,
          )
          .join('')
      : `<p class="muted">No demo lesson plans saved yet. Plans you save here double as your early Teaching Portfolio.</p>`;

  return `
    <header class="row-between no-print">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">Demo Lesson Planner</h1>
        <p class="muted">Unified 4As / 7Es / Basic DLP planner for early ProfEd demo teaching · Verified DepEd DO 42 s. 2017 PPST (${PPST_STRANDS.length} official strands).</p>
      </div>
      <div class="row">
        <button type="button" class="btn" data-action="new-lesson">+ New Plan</button>
        <button type="button" class="btn btn-soft" data-action="print-lesson">Print / Save PDF</button>
        <button type="button" class="btn btn-primary" data-action="save-lesson">Save Plan</button>
      </div>
    </header>

    <section class="card" id="lesson-editor-sheet">
      <div class="row-between no-print">
        <div class="seg-tabs" role="tablist" aria-label="Lesson template">
          ${['4As', '7Es', 'DLP']
            .map(
              (t) =>
                `<button type="button" class="seg-tab" role="tab" aria-selected="${tpl === t}" data-lp-template="${t}">${t === 'DLP' ? 'Basic DLP' : t + ' Model'}</button>`,
            )
            .join('')}
        </div>
        <span class="muted">Clean Print/PDF replaces legacy fake .doc export</span>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="lp-title">Lesson Plan Title</label>
          <input id="lp-title" class="input" type="text" value="${escapeHtml(draft.title || '')}" placeholder="e.g., Solving Quadratic Equations by Factoring">
        </div>
        <div class="field">
          <label for="lp-school">School / Course Header (Editable)</label>
          <input id="lp-school" class="input" type="text" value="${escapeHtml(draft.schoolHeader || '')}" placeholder="Your university or demo school">
        </div>
      </div>

      <div class="grid-3">
        <div class="field">
          <label for="lp-subject">Linked Subject</label>
          <select id="lp-subject" class="select">
            <option value="">General ProfEd</option>
            ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${draft.subjectId === s.id ? 'selected' : ''}>${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="lp-grade">Target Grade / Level</label>
          <input id="lp-grade" class="input" type="text" value="${escapeHtml(draft.gradeLevel || 'Grade 8')}" placeholder="Grade 8 / Grade 10">
        </div>
        <div class="field">
          <label for="lp-topic">Topic / Competency</label>
          <input id="lp-topic" class="input" type="text" value="${escapeHtml(draft.topic || '')}" placeholder="e.g., Quadratic Equations">
        </div>
      </div>

      <div class="field">
        <label for="lp-objectives">Learning Objectives (At the end of the lesson, learners will be able to…)</label>
        <textarea id="lp-objectives" class="textarea" style="min-height:80px;">${escapeHtml(draft.objectives || '')}</textarea>
      </div>

      <div class="stack">${sectionsHtml}</div>

      <div class="field">
        <label for="lp-ims">Instructional Materials (IMs) Checklist (one per line)</label>
        <textarea id="lp-ims" class="textarea" style="min-height:76px;" placeholder="Whiteboard markers&#10;Visual formula chart&#10;Activity worksheet (30 copies)">${escapeHtml(imsText)}</textarea>
      </div>

      <div class="field no-print">
        <label>Aligned DepEd PPST Strands (DO 42, s. 2017)</label>
        <div class="row" style="gap:6px;">${strandChips}</div>
      </div>
    </section>

    <section class="card no-print">
      <h2>Saved Demo Plans &amp; Early Portfolio (${lessonPlans.length})</h2>
      <div class="stack">${libraryHtml}</div>
    </section>
  `;
}
