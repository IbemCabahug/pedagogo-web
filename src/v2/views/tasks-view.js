/**
 * Pedagogo Desk V2 — School Tasks, Messenger/Classroom Quick Paste & Tucked-Away Focus Mode
 */
import { escapeHtml } from '../../utils/sanitize.js';

export function renderTasksView(state, ctx) {
  const { subjects, tasks } = state;
  const filter = ctx.taskFilter || 'OPEN'; // 'OPEN' | 'DONE' | 'ALL'
  const filtered = tasks
    .filter((t) => (filter === 'OPEN' ? !t.completed : filter === 'DONE' ? t.completed : true))
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.dueAt && b.dueAt) return new Date(a.dueAt) - new Date(b.dueAt);
      if (a.dueAt) return -1;
      if (b.dueAt) return 1;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });

  const openCount = tasks.filter((t) => !t.completed).length;
  const doneCount = tasks.filter((t) => t.completed).length;

  const listHtml =
    filtered.length > 0
      ? filtered
          .map((t) => {
            const subj = subjects.find((s) => s.id === t.subjectId);
            const mats = Array.isArray(t.materials) && t.materials.length > 0
              ? `<div class="row" style="gap:6px;margin-top:4px;">${t.materials.map((m) => `<span class="pill">${escapeHtml(m)}</span>`).join('')}</div>`
              : '';
            return `
              <div class="slot-card" style="${t.completed ? 'opacity:0.72;' : ''}">
                <div class="slot-meta">
                  <div class="row">
                    <span class="pill pill-green">${escapeHtml(subj?.code || t.subjectCode || 'School')}</span>
                    ${t.dueAt ? `<span class="pill pill-info tabular">Due ${escapeHtml(String(t.dueAt).slice(0, 10))}</span>` : ''}
                    <span class="muted tabular">${Number(t.estimatedMinutes || 20)} min</span>
                  </div>
                  <h3 style="${t.completed ? 'text-decoration:line-through;' : ''}">${escapeHtml(t.title)}</h3>
                  ${t.notes ? `<p class="muted">${escapeHtml(t.notes)}</p>` : ''}
                  ${mats}
                </div>
                <div class="row">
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
            <h3>${filter === 'DONE' ? 'No completed tasks yet' : 'No open school tasks'}</h3>
            <p class="muted">Add an assignment manually or paste a class Messenger / Google Classroom announcement.</p>
          </div>
          <div class="row">
            <button type="button" class="btn btn-primary btn-sm" data-action="new-task">+ Add Task</button>
            <button type="button" class="btn btn-soft btn-sm" data-action="open-paste-modal">Paste GC Announcement</button>
          </div>
        </div>`;

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">School Tasks &amp; Focus</h1>
        <p class="muted">Syncs with your personal School tasks inside The Nest Plans. Calm focus tools stay tucked away until you open them.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-soft" data-action="open-focus-modal">Start Focus Session</button>
        <button type="button" class="btn" data-action="open-paste-modal">Paste GC Announcement</button>
        <button type="button" class="btn btn-primary" data-action="new-task">+ Add Task</button>
      </div>
    </header>

    <section class="card">
      <div class="row-between">
        <div class="seg-tabs" role="tablist" aria-label="Task filter">
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'OPEN'}" data-task-filter="OPEN">Open (${openCount})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'DONE'}" data-task-filter="DONE">Completed (${doneCount})</button>
          <button type="button" class="seg-tab" role="tab" aria-selected="${filter === 'ALL'}" data-task-filter="ALL">All (${tasks.length})</button>
        </div>
        <span class="muted tabular">${doneCount} of ${tasks.length} finished · pace gently</span>
      </div>
      <div class="stack">${listHtml}</div>
    </section>
  `;
}
