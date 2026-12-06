/**
 * Pedagogo Desk V2 — Science Tasks, Pre-Lab Checklists, Lab Report Drafts & Tucked-Away Focus Mode
 */
import { escapeHtml } from '../../utils/sanitize.js';

function kindLabel(taskKind) {
  if (taskKind === 'lab_prep') return '<span class="meta-tag-warn">Pre-Lab Prep</span>';
  if (taskKind === 'lab_report') return '<span class="meta-tag-info">Lab Report</span>';
  return '<span>Study Task</span>';
}

export function renderTasksView(state, ctx) {
  const { subjects, tasks } = state;
  const filter = ctx.taskFilter || 'OPEN'; // 'OPEN' | 'DONE' | 'LAB' | 'ALL'
  const filtered = tasks
    .filter((t) => {
      if (filter === 'OPEN') return !t.completed;
      if (filter === 'DONE') return t.completed;
      if (filter === 'LAB') return t.taskKind === 'lab_prep' || t.taskKind === 'lab_report';
      return true;
    })
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.dueAt && b.dueAt) return new Date(a.dueAt) - new Date(b.dueAt);
      if (a.dueAt) return -1;
      if (b.dueAt) return 1;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });

  const openCount = tasks.filter((t) => !t.completed).length;
  const doneCount = tasks.filter((t) => t.completed).length;
  const labCount = tasks.filter((t) => t.taskKind === 'lab_prep' || t.taskKind === 'lab_report').length;

  const listHtml =
    filtered.length > 0
      ? filtered
          .map((t) => {
            const subj = subjects.find((s) => s.id === t.subjectId);
            const mats = Array.isArray(t.materials) && t.materials.length > 0
              ? `<div class="row" style="gap:6px;margin-top:4px;">${t.materials.map((m) => `<span class="pill">${escapeHtml(m)}</span>`).join('')}</div>`
              : '';
            const hasReport = t.labReport && Object.values(t.labReport).some((v) => String(v || '').trim().length > 0);
            return `
              <div class="slot-card" style="${t.completed ? 'opacity:0.72;' : ''}">
                <div class="slot-meta">
                  <div class="meta-line tabular">
                    <span class="meta-accent">${escapeHtml(subj?.code || t.subjectCode || 'Science')}</span>
                    <span>·</span>
                    ${kindLabel(t.taskKind)}
                    ${t.dueAt ? `<span>·</span><span>Due ${escapeHtml(String(t.dueAt).slice(0, 10))}</span>` : ''}
                    <span>·</span>
                    <span>${Number(t.estimatedMinutes || 20)} min</span>
                  </div>
                  <h3 style="${t.completed ? 'text-decoration:line-through;' : ''}">${escapeHtml(t.title)}</h3>
                  ${t.notes ? `<p class="muted">${escapeHtml(t.notes)}</p>` : ''}
                  ${hasReport ? `<p class="muted" style="font-size:0.82rem;">Lab Report draft attached (${Object.values(t.labReport).filter(Boolean).length} sections)</p>` : ''}
                  ${mats}
                </div>
                <div class="row">
                  ${t.taskKind === 'lab_report' ? `<button type="button" class="btn btn-soft btn-sm" data-action="print-lab-report" data-task-id="${escapeHtml(t.id)}">Print Report</button>` : ''}
                  <button type="button" class="btn ${t.completed ? 'btn-sm' : 'btn-primary btn-sm'}" data-action="toggle-task" data-task-id="${escapeHtml(t.id)}">${t.completed ? 'Reopen' : 'Done'}</button>
                  <button type="button" class="btn btn-sm" data-action="edit-task" data-task-id="${escapeHtml(t.id)}">Edit</button>
                  <button type="button" class="btn btn-danger btn-sm" data-action="delete-task" data-task-id="${escapeHtml(t.id)}">×</button>
                </div>
              </div>`;
          })
          .join('')
      : `
        <div class="slot-card">
          <div class="slot-meta">
            <h3>${filter === 'DONE' ? 'No completed tasks yet' : filter === 'LAB' ? 'No laboratory prep or lab reports yet' : 'No open Science tasks'}</h3>
            <p class="muted">Add a Science assignment, start a Pre-Lab checklist or Lab Report draft, or paste a Google Classroom / Messenger announcement.</p>
          </div>
          <div class="row">
            <button type="button" class="btn btn-primary btn-sm" data-action="new-lab-report">+ Lab Prep / Report</button>
            <button type="button" class="btn btn-soft btn-sm" data-action="new-task">+ Study Task</button>
            <button type="button" class="btn btn-sm" data-action="open-paste-modal">Paste GC Announcement</button>
          </div>
        </div>`;

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">Science Tasks, Labs &amp; Focus</h1>
        <p class="muted">Track assignments, Pre-Lab PPE &amp; apparatus checklists, and structured Lab Reports — synced with your personal Nest Plans.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-soft" data-action="open-focus-modal">Focus Session</button>
        <button type="button" class="btn" data-action="open-paste-modal">Paste GC Announcement</button>
        <button type="button" class="btn btn-soft" data-action="new-lab-report">+ Lab Prep / Report</button>
        <button type="button" class="btn btn-primary" data-action="new-task">+ Add Task</button>
      </div>
    </header>

    <section class="card">
      <div class="row-between">
        <div class="seg-tabs" role="tablist" aria-label="Task filter">
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'OPEN'}" data-task-filter="OPEN">Open (${openCount})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'LAB'}" data-task-filter="LAB">Labs &amp; Reports (${labCount})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'DONE'}" data-task-filter="DONE">Completed (${doneCount})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'ALL'}" data-task-filter="ALL">All (${tasks.length})</button>
        </div>
        <span class="muted tabular">${doneCount} of ${tasks.length} finished · pace gently</span>
      </div>
      <div class="stack">${listHtml}</div>
    </section>
  `;
}
