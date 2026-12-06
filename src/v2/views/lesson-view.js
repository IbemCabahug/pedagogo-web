/**
 * Pedagogo Desk V2 — BSEd Science Demo Lesson Planner (7Es-First Inquiry Model)
 * - Defaults to DepEd's 7Es Inquiry Model (Elicit -> Extend), keeping 4As & Basic DLP for ProfEd courses
 * - Science-specific demo fields: DepEd Science Domain, Anchoring Phenomenon / Inquiry Question,
 *   Lab Apparatus & Safety Precautions, and Common Student Misconceptions
 * - Official 37-strand DepEd DO 42 s. 2017 PPST selector + Clean Print / Save as PDF
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { LESSON_PLAN_CORE_PPST, PPST_STRANDS } from '../../data/ppst-strands.js';
import { DEPED_SCIENCE_DOMAINS } from '../science-reference.js';

export const TEMPLATE_SECTIONS = {
  '7Es': [
    { key: 'elicit', label: '1. Elicit (Prior Knowledge & Misconception Probe)' },
    { key: 'engage', label: '2. Engage (Anchoring Phenomenon / Hook)' },
    { key: 'explore', label: '3. Explore (Hands-On Lab / Guided Inquiry)' },
    { key: 'explain', label: '4. Explain (Scientific Concept & Vocabulary)' },
    { key: 'elaborate', label: '5. Elaborate (Application / Quantitative Transfer)' },
    { key: 'evaluate', label: '6. Evaluate (Formative Check / Rubric)' },
    { key: 'extend', label: '7. Extend (Real-World / Everyday Science Link)' },
  ],
  '4As': [
    { key: 'activity', label: '1. Activity (Science Exploration)' },
    { key: 'analysis', label: '2. Analysis (Process & Question)' },
    { key: 'abstraction', label: '3. Abstraction (Core Law / Concept)' },
    { key: 'application', label: '4. Application (Guided & Independent Practice)' },
    { key: 'assessment', label: '5. Assessment / Exit Check' },
  ],
  DLP: [
    { key: 'review', label: 'I. Review / Drill' },
    { key: 'motivation', label: 'II. Motivation / Phenomenon' },
    { key: 'presentation', label: 'III. Presentation & Discussion' },
    { key: 'practice', label: 'IV. Guided Lab / Practice' },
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
    templateType: '7Es',
    title: '',
    topic: '',
    subjectId: '',
    gradeLevel: 'Grade 8',
    schoolHeader: profile.schoolDefault || '',
    scienceDomain: DEPED_SCIENCE_DOMAINS[0],
    anchoringPhenomenon: '',
    labSafetyPrecautions: '',
    commonMisconceptions: '',
    objectives: '',
    sections: {},
    imsChecklist: [],
    ppstStrands: ['1.1', '4.1'],
  };

  const tpl = TEMPLATE_SECTIONS[draft.templateType] ? draft.templateType : '7Es';
  const secDefs = TEMPLATE_SECTIONS[tpl];
  const selectedStrands = new Set(Array.isArray(draft.ppstStrands) ? draft.ppstStrands : []);
  const imsText = (Array.isArray(draft.imsChecklist) ? draft.imsChecklist : []).join('\n');
  const activeDomain = draft.scienceDomain || draft.sections?._scienceDomain || DEPED_SCIENCE_DOMAINS[0];
  const activePhenomenon = draft.anchoringPhenomenon ?? draft.sections?._anchoringPhenomenon ?? '';
  const activeSafety = draft.labSafetyPrecautions ?? draft.sections?._labSafetyPrecautions ?? '';
  const activeMisconceptions = draft.commonMisconceptions ?? draft.sections?._commonMisconceptions ?? '';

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
                  <span class="pill pill-green">${escapeHtml(p.templateType || '7Es')}</span>
                  <span class="pill pill-violet">${escapeHtml(p.scienceDomain || p.sections?._scienceDomain || 'Science')}</span>
                  <span class="pill">${escapeHtml(p.gradeLevel || 'Secondary')}</span>
                </div>
                <strong>${escapeHtml(p.title || 'Untitled Science Demo Plan')}</strong>
                <span class="muted">Updated ${escapeHtml(new Date(p.updatedAt).toLocaleDateString())}</span>
              </div>
              <div class="row">
                <button type="button" class="btn btn-sm" data-action="open-lesson" data-lesson-id="${escapeHtml(p.id)}">Open</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete-lesson" data-lesson-id="${escapeHtml(p.id)}">Delete</button>
              </div>
            </div>`,
          )
          .join('')
      : `<p class="muted">No saved Science demo lesson plans yet. Saved plans double as your early BSEd Science Teaching Portfolio.</p>`;

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">Science Demo Lesson Planner</h1>
        <p class="muted">7Es Inquiry-first Science demo planner (with 4As &amp; Basic DLP for ProfEd) · Verified DepEd DO 42 s. 2017 PPST (37 strands).</p>
      </div>
      <div class="row no-print">
        <button type="button" class="btn" data-action="new-lesson">+ New Plan</button>
        <button type="button" class="btn btn-soft" data-action="print-lesson">Print / Save PDF</button>
        <button type="button" class="btn btn-primary" data-action="save-lesson">Save Plan</button>
      </div>
    </header>

    <section class="card" aria-label="Science demo lesson plan editor">
      <div class="row-between no-print">
        <div class="seg-tabs" role="tablist" aria-label="Lesson template">
          <button type="button" class="seg-tab" role="tab" aria-selected="${tpl === '7Es'}" data-lp-template="7Es">7Es Inquiry (Science)</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${tpl === '4As'}" data-lp-template="4As">4As Model</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${tpl === 'DLP'}" data-lp-template="DLP">Basic DLP</button>
        </div>
        <span class="muted" style="font-size:0.82rem;">Clean Print / PDF output · Zero hardcoded school headers</span>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="lp-title">Lesson Plan Title</label>
          <input id="lp-title" class="input" type="text" value="${escapeHtml(draft.title || '')}" placeholder="e.g., Investigating Chemical Reactions & Conservation of Mass">
        </div>
        <div class="field">
          <label for="lp-school">School / Course Header (Editable)</label>
          <input id="lp-school" class="input" type="text" value="${escapeHtml(draft.schoolHeader || '')}" placeholder="Your university or cooperating demo school">
        </div>
      </div>

      <div class="grid-3">
        <div class="field">
          <label for="lp-domain">DepEd Science Domain</label>
          <select id="lp-domain" class="select">
            ${DEPED_SCIENCE_DOMAINS.map((dom) => `<option value="${escapeHtml(dom)}" ${activeDomain === dom ? 'selected' : ''}>${escapeHtml(dom)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="lp-subject">Linked Subject</label>
          <select id="lp-subject" class="select">
            <option value="">Science Pedagogy / ProfEd</option>
            ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${draft.subjectId === s.id ? 'selected' : ''}>${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="lp-grade">Target Grade / Level</label>
          <input id="lp-grade" class="input" type="text" value="${escapeHtml(draft.gradeLevel || 'Grade 8')}" placeholder="e.g., Grade 8 Science / SHS General Bio">
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="lp-topic">Science Topic / Competency</label>
          <input id="lp-topic" class="input" type="text" value="${escapeHtml(draft.topic || '')}" placeholder="e.g., Balancing Chemical Equations / Mitosis & Meiosis">
        </div>
        <div class="field">
          <label for="lp-phenomenon">Anchoring Phenomenon / Inquiry Question</label>
          <input id="lp-phenomenon" class="input" type="text" value="${escapeHtml(activePhenomenon)}" placeholder="e.g., Why does a sealed vinegar + baking soda flask keep the same mass?">
        </div>
      </div>

      <div class="field">
        <label for="lp-objectives">Learning Objectives (At the end of the lesson, learners will be able to...)</label>
        <textarea id="lp-objectives" class="textarea" style="min-height:80px;">${escapeHtml(draft.objectives || '')}</textarea>
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="lp-safety">Lab Safety &amp; Hazard Precautions</label>
          <textarea id="lp-safety" class="textarea" style="min-height:76px;" placeholder="e.g., Wear goggles when handling dilute acids; inspect glass beakers for cracks; neutralize and rinse spills immediately.">${escapeHtml(activeSafety)}</textarea>
        </div>
        <div class="field">
          <label for="lp-misconceptions">Common Student Misconceptions to Address</label>
          <textarea id="lp-misconceptions" class="textarea" style="min-height:76px;" placeholder="e.g., Students often think gas produced during a reaction 'disappears' and reduces total mass.">${escapeHtml(activeMisconceptions)}</textarea>
        </div>
      </div>

      ${sectionsHtml}

      <div class="field">
        <label for="lp-ims">Lab Apparatus, Specimens &amp; Instructional Materials (one item per line)</label>
        <textarea id="lp-ims" class="textarea" style="min-height:80px;" placeholder="250 mL Erlenmeyer flask &amp; balloons&#10;Digital balance &amp; baking soda / vinegar&#10;Activity worksheet (35 copies)">${escapeHtml(imsText)}</textarea>
      </div>

      <div class="field">
        <label>Aligned DepEd PPST Strands (DO 42 s. 2017 · All ${PPST_STRANDS.length} Official Strands Available)</label>
        <div class="row" style="gap:8px;">
          ${strandChips}
        </div>
      </div>
    </section>

    <section class="card no-print" aria-label="Saved Science demo lesson plans">
      <h2>Saved Science Demo Plans (${lessonPlans.length})</h2>
      <div class="stack">${libraryHtml}</div>
    </section>
  `;
}
