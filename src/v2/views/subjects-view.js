/**
 * Pedagogo Desk V2 — Semester, Subjects & Editable Weekly Timetable Hub (Fixes PW-BUG-04)
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { SUBJECT_COLOR_PALETTE } from '../idb-store.js';

const DAYS = [
  { id: 1, name: 'Monday', short: 'Mon' },
  { id: 2, name: 'Tuesday', short: 'Tue' },
  { id: 3, name: 'Wednesday', short: 'Wed' },
  { id: 4, name: 'Thursday', short: 'Thu' },
  { id: 5, name: 'Friday', short: 'Fri' },
  { id: 6, name: 'Saturday', short: 'Sat' },
  { id: 7, name: 'Sunday', short: 'Sun' },
];

function colorHexFor(token) {
  return SUBJECT_COLOR_PALETTE.find((c) => c.id === token)?.hex || '#15803D';
}

export function renderSubjectsView(state) {
  const { subjects, reviewers, studyItems, tasks, profile } = state;

  const subjectCards =
    subjects.length > 0
      ? subjects
          .map((s) => {
            const revCount = reviewers.filter((r) => r.subjectId === s.id).length;
            const itemCount = studyItems.filter((i) => i.subjectId === s.id).length;
            const openTasks = tasks.filter((t) => t.subjectId === s.id && !t.completed).length;
            const exams = Array.isArray(s.examDates) ? s.examDates : [];
            const borderHex = colorHexFor(s.colorToken);

            const examPills = exams
              .map(
                (ex) => `
                  <span class="pill pill-info">
                    ${escapeHtml(ex.title)} (${escapeHtml(ex.date)})
                    <button type="button" style="border:none;background:none;cursor:pointer;color:inherit;font-weight:700;padding:0 2px;" data-action="delete-exam" data-subject-id="${escapeHtml(s.id)}" data-exam-id="${escapeHtml(ex.id)}" aria-label="Remove exam ${escapeHtml(ex.title)}">×</button>
                  </span>`,
              )
              .join('');

            return `
              <article class="card" style="border-top: 4px solid ${escapeHtml(borderHex)};">
                <div class="row-between">
                  <div>
                    <span class="pill pill-green">${escapeHtml(s.code || 'SUBJ')}</span>
                    <h3 style="margin-top:6px;">${escapeHtml(s.title)}</h3>
                    <p class="muted">${escapeHtml(s.instructor || 'Instructor TBA')}</p>
                  </div>
                  <div class="row">
                    <button type="button" class="btn btn-sm" data-action="edit-subject" data-subject-id="${escapeHtml(s.id)}">Edit</button>
                    <button type="button" class="btn btn-danger btn-sm" data-action="delete-subject" data-subject-id="${escapeHtml(s.id)}">Remove</button>
                  </div>
                </div>
                <div class="row muted tabular" style="font-size:0.84rem;">
                  <span>${revCount} reviewer${revCount === 1 ? '' : 's'}</span> ·
                  <span>${itemCount} study item${itemCount === 1 ? '' : 's'}</span> ·
                  <span>${openTasks} open task${openTasks === 1 ? '' : 's'}</span>
                </div>
                ${examPills ? `<div class="row">${examPills}</div>` : ''}
                <div class="row">
                  <button type="button" class="btn btn-soft btn-sm" data-action="add-slot-for" data-subject-id="${escapeHtml(s.id)}">+ Class Time</button>
                  <button type="button" class="btn btn-soft btn-sm" data-action="add-exam-for" data-subject-id="${escapeHtml(s.id)}">+ Quiz / Exam</button>
                  <button type="button" class="btn btn-sm" data-action="practice-subject" data-subject-id="${escapeHtml(s.id)}">Practice</button>
                </div>
              </article>`;
          })
          .join('')
      : `
        <div class="card">
          <h3>No subjects added yet</h3>
          <p class="muted">Add your current semester courses (for example, Calculus 1, General Chemistry, Facilitating Learner-Centered Teaching) to organize reviewers, formulas, and class times.</p>
          <div>
            <button type="button" class="btn btn-primary" data-action="new-subject">+ Add First Subject</button>
          </div>
        </div>`;

  // Weekly 7-day timetable grid
  const colsHtml = DAYS.map((day) => {
    const daySlots = [];
    for (const s of subjects) {
      for (const slot of s.scheduleSlots || []) {
        if (Number(slot.dayOfWeek) === day.id) {
          daySlots.push({ subject: s, slot });
        }
      }
    }
    daySlots.sort(
      (a, b) =>
        a.slot.startHour * 60 + a.slot.startMinute - (b.slot.startHour * 60 + b.slot.startMinute),
    );

    const tiles =
      daySlots.length > 0
        ? daySlots
            .map(({ subject, slot }) => {
              const st = `${String(slot.startHour).padStart(2, '0')}:${String(slot.startMinute).padStart(2, '0')}`;
              const en = `${String(slot.endHour).padStart(2, '0')}:${String(slot.endMinute).padStart(2, '0')}`;
              return `
                <div class="class-tile" style="border-left-color:${escapeHtml(colorHexFor(subject.colorToken))};">
                  <div class="row-between" style="gap:4px;">
                    <strong>${escapeHtml(subject.code || subject.title)}</strong>
                    <button type="button" style="border:none;background:none;cursor:pointer;color:var(--nest-muted);padding:0 3px;" data-action="delete-slot" data-subject-id="${escapeHtml(subject.id)}" data-slot-id="${escapeHtml(slot.id)}" aria-label="Delete ${escapeHtml(subject.code)} ${day.short} class">×</button>
                  </div>
                  <span class="muted tabular" style="font-size:0.78rem;">${st}–${en}</span>
                  <span class="muted" style="font-size:0.76rem;">${escapeHtml(slot.room || 'TBA')}</span>
                </div>`;
            })
            .join('')
        : `<span class="muted" style="font-size:0.8rem;">Open day</span>`;

    return `
      <div class="day-col">
        <div class="day-col-head">${day.short}</div>
        ${tiles}
      </div>`;
  }).join('');

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">Subjects &amp; Weekly Timetable</h1>
        <p class="muted">${escapeHtml(profile.semesterLabel || 'Current Semester')} · Editable class schedule, color pills, and exam dates.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-primary" data-action="new-subject">+ Add Subject</button>
      </div>
    </header>

    <section class="card">
      <div class="card-header">
        <h2>Weekly Class Grid</h2>
        <span class="muted">${profile.shareScheduleWithPartner ? 'Schedule sharing active (pause anytime in Settings)' : 'Private to you (enable optional partner schedule sharing in Settings)'}</span>
      </div>
      <div class="timetable-grid">${colsHtml}</div>
    </section>

    <section class="stack">
      <h2>Your Subjects (${subjects.length})</h2>
      <div class="grid-2">${subjectCards}</div>
    </section>
  `;
}
