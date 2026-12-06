/**
 * Pedagogo Desk V2 — BSEd Major in Science Subjects, CHED Catalog & Lecture/Lab Timetable Hub
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { SUBJECT_COLOR_PALETTE } from '../idb-store.js';
import { branchInfoFor } from '../science-reference.js';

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
            const branch = branchInfoFor(s.scienceBranch || 'biology');
            const borderHex = colorHexFor(s.colorToken || branch.colorToken);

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
                    <div class="row" style="gap:6px;">
                      <span class="pill pill-green">${escapeHtml(s.code || 'SCI')}</span>
                      <span class="pill pill-violet">${escapeHtml(branch.shortLabel)}</span>
                    </div>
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
                  <button type="button" class="btn btn-soft btn-sm" data-action="add-slot-for" data-subject-id="${escapeHtml(s.id)}">+ Lec / Lab Time</button>
                  <button type="button" class="btn btn-soft btn-sm" data-action="add-exam-for" data-subject-id="${escapeHtml(s.id)}">+ Quiz / Exam</button>
                  <button type="button" class="btn btn-sm" data-action="practice-subject" data-subject-id="${escapeHtml(s.id)}">Practice</button>
                </div>
              </article>`;
          })
          .join('')
      : `
        <div class="card">
          <h3>No BSEd Science subjects added yet</h3>
          <p class="muted">Pick your current semester Science major courses from the 1-click <strong>CHED BSEd-Science Catalog</strong> (Biology, Chemistry, Physics, Earth &amp; Space, Science ProfEd) or add a custom course below.</p>
          <div class="row">
            <button type="button" class="btn btn-primary" data-action="open-ched-catalog">Pick CHED Science Subjects</button>
            <button type="button" class="btn" data-action="new-subject">+ Add Custom Subject</button>
          </div>
        </div>`;

  // Weekly 7-day Lecture & Laboratory timetable grid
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
              const isLab = slot.slotKind === 'lab';
              return `
                <div class="class-tile" style="border-left-color:${escapeHtml(colorHexFor(subject.colorToken))};">
                  <div class="row-between" style="gap:4px;">
                    <strong>${escapeHtml(subject.code || subject.title)}</strong>
                    <button type="button" style="border:none;background:none;cursor:pointer;color:var(--nest-muted);padding:0 3px;" data-action="delete-slot" data-subject-id="${escapeHtml(subject.id)}" data-slot-id="${escapeHtml(slot.id)}" aria-label="Delete ${escapeHtml(subject.code)} ${day.short} class">×</button>
                  </div>
                  <div class="row" style="gap:4px;">
                    <span class="pill ${isLab ? 'pill-warn' : 'pill-info'}" style="font-size:0.7rem;padding:1px 6px;">${isLab ? 'Lab' : 'Lec'}</span>
                    <span class="muted tabular" style="font-size:0.76rem;">${st}–${en}</span>
                  </div>
                  <span class="muted" style="font-size:0.76rem;">${escapeHtml(slot.room || 'Room / Lab TBA')}</span>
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
        <h1 class="display-title">BSEd Science Subjects &amp; Timetable</h1>
        <p class="muted">${escapeHtml(profile.semesterLabel || 'Current Semester')} · Organize Biology, Chemistry, Physics, Earth &amp; Space, and Science ProfEd courses with Lecture &amp; Lab slots.</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-soft" data-action="open-ched-catalog">CHED Science Catalog</button>
        <button type="button" class="btn btn-primary" data-action="new-subject">+ Add Subject</button>
      </div>
    </header>

    <section class="grid-2" aria-label="Science subjects list">
      ${subjectCards}
    </section>

    <section class="card" aria-label="Weekly Lecture and Laboratory timetable">
      <div class="card-header">
        <div>
          <h2>Weekly Lecture &amp; Lab Schedule</h2>
          <p class="muted">Lab blocks are clearly tagged so you never forget your lab coat, goggles, or pre-lab notes.</p>
        </div>
      </div>
      <div class="timetable-grid">
        ${colsHtml}
      </div>
    </section>
  `;
}
