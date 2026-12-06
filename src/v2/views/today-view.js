/**
 * Pedagogo Desk V2 — Calm "Today Focus" View
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { buildDailyFocusPlan, computeQuietGrowth, isoDateOnly } from '../companion-engine.js';

function greetingForHour(hour) {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function renderTodayView(state, ctx) {
  const { profile, subjects, tasks, reviewers, studyItems } = state;
  const now = new Date();
  const plan = buildDailyFocusPlan({
    subjects,
    tasks,
    reviewers,
    studyItems,
    profile,
    completedTodayMins: ctx.completedTodayMins || 0,
    now,
  });
  const growth = computeQuietGrowth(studyItems, subjects);

  // Determine today's classes (1=Mon .. 7=Sun)
  const jsDay = now.getDay();
  const dayOfWeek = jsDay === 0 ? 7 : jsDay;
  const todayClasses = [];
  for (const s of subjects) {
    for (const slot of s.scheduleSlots || []) {
      if (Number(slot.dayOfWeek) === dayOfWeek) {
        todayClasses.push({ subject: s, slot });
      }
    }
  }
  todayClasses.sort(
    (a, b) =>
      a.slot.startHour * 60 + a.slot.startMinute - (b.slot.startHour * 60 + b.slot.startMinute),
  );

  const greet = greetingForHour(now.getHours());
  const displayName = profile.displayName ? `, ${escapeHtml(profile.displayName)}` : '';
  const todayFormatted = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const resume = profile.lastResume;
  const resumeHtml = resume
    ? `
      <section class="card card-tinted" aria-label="Resume last study session">
        <div class="row-between">
          <div class="stack" style="gap:4px;">
            <span class="pill pill-green" style="width:fit-content;">Resume where you left off</span>
            <h3>${escapeHtml(resume.title || 'Recent study session')}</h3>
            <p class="muted" style="color:var(--study-on-accent-soft);opacity:0.9;">
              ${escapeHtml(resume.detail || 'Pick up your exact spot in one tap.')}
            </p>
          </div>
          <button type="button" class="btn btn-primary" data-action="resume-last">Continue</button>
        </div>
      </section>`
    : '';

  const closureHtml = plan.closureMessage
    ? `
      <div class="notice-info" role="status">
        <strong>Done for today — rest guilt-free.</strong> ${escapeHtml(plan.closureMessage)}
      </div>`
    : '';

  const slotsHtml =
    plan.slots.length > 0
      ? plan.slots
          .map((slot, idx) => {
            const shrunk = ctx.shrunkSlots?.has(slot.id);
            const mins = shrunk ? 5 : slot.estimatedMinutes;
            return `
              <div class="slot-card" data-slot-id="${escapeHtml(slot.id)}">
                <div class="slot-meta">
                  <div class="meta-line tabular">
                    <span class="meta-accent">${escapeHtml(slot.subjectCode)}</span>
                    <span>·</span>
                    <span>${mins} min</span>
                    <span>·</span>
                    <span>${escapeHtml(slot.reason)}</span>
                  </div>
                  <h3>${escapeHtml(slot.title)}</h3>
                </div>
                <div class="row">
                  <button type="button" class="btn btn-primary btn-sm" data-action="start-slot" data-view="${escapeHtml(slot.actionView)}" data-target="${escapeHtml(slot.actionTargetId || '')}">Start</button>
                  <button type="button" class="btn btn-sm" data-action="shrink-slot" data-slot-id="${escapeHtml(slot.id)}" title="Shrink to a gentle 5-minute session">${shrunk ? 'Full' : '5 min'}</button>
                  ${plan.backupSlots.length > 0 ? `<button type="button" class="btn btn-sm" data-action="swap-slot" data-slot-idx="${idx}">Swap</button>` : ''}
                </div>
              </div>`;
          })
          .join('')
      : `
        <div class="slot-card">
          <div class="slot-meta">
            <h3>All clear for today</h3>
            <p class="muted">Add a subject, open a lecture file in Studio, or paste a class announcement to plan gently.</p>
          </div>
          <div class="row">
            <button type="button" class="btn btn-primary btn-sm" data-nav="studio">Open Reviewer Studio</button>
            <button type="button" class="btn btn-sm" data-action="open-paste-modal">Paste GC Announcement</button>
          </div>
        </div>`;

  const classesHtml =
    todayClasses.length > 0
      ? todayClasses
          .map(({ subject, slot }) => {
            const st = `${String(slot.startHour).padStart(2, '0')}:${String(slot.startMinute).padStart(2, '0')}`;
            const en = `${String(slot.endHour).padStart(2, '0')}:${String(slot.endMinute).padStart(2, '0')}`;
            const isLab = slot.slotKind === 'lab';
            return `
              <div class="slot-card">
                <div class="slot-meta">
                  <div class="meta-line tabular">
                    <span class="meta-accent">${escapeHtml(subject.code || subject.title)}</span>
                    <span>·</span>
                    <span class="${isLab ? 'meta-tag-warn' : 'meta-tag-info'}">${isLab ? 'Lab' : 'Lecture'}</span>
                    <span>·</span>
                    <span>${escapeHtml(st)} – ${escapeHtml(en)}</span>
                  </div>
                  <strong>${escapeHtml(subject.title)}</strong>
                  <span class="muted">${escapeHtml(slot.room || 'Room / Lab TBA')}</span>
                </div>
              </div>`;
          })
          .join('')
      : `<p class="muted">No classes scheduled for today. Manage your week in <strong>Subjects &amp; Schedule</strong>.</p>`;

  const sprintsHtml =
    plan.sprints.length > 0
      ? plan.sprints
          .slice(0, 4)
          .map(
            (sp) => `
            <div class="slot-card">
              <div class="slot-meta">
                <div class="meta-line tabular">
                  <span class="meta-tag-info">${escapeHtml(sp.subjectCode)}</span>
                  <span>·</span>
                  <span>${sp.daysLeft === 0 ? 'Today' : sp.daysLeft === 1 ? 'Tomorrow' : `In ${sp.daysLeft} days`}</span>
                </div>
                <strong>${escapeHtml(sp.examTitle)}</strong>
                <span class="muted">${escapeHtml(sp.statusLabel)} · ${sp.solidCount} solid · ${sp.shakyCount} shaky</span>
              </div>
              <button type="button" class="btn btn-soft btn-sm" data-action="practice-subject" data-subject-id="${escapeHtml(sp.subjectId)}">Practice</button>
            </div>`,
          )
          .join('')
      : `<p class="muted">No upcoming quizzes or exams added yet. Add exam dates in <strong>Subjects</strong> or via <strong>Paste GC Announcement</strong> for automatic calm study chunks.</p>`;

  const cheerNote = profile.cheerNote;
  const cheerHtml =
    cheerNote && cheerNote.message
      ? `
        <section class="cheer-card" aria-label="Encouragement note from your partner">
          <div class="row-between" style="margin-bottom:6px;">
            <span class="pill pill-violet">Cheer Me On · From your partner</span>
            <span class="muted" style="color:var(--nest-violet-ink);opacity:0.8;">${escapeHtml(new Date(cheerNote.updatedAt).toLocaleDateString())}</span>
          </div>
          <p style="font-weight:600;font-size:1rem;">${escapeHtml(cheerNote.message)}</p>
        </section>`
      : '';

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">${greet}${displayName}</h1>
        <p class="muted">${escapeHtml(todayFormatted)} · ${escapeHtml(profile.semesterGoal || 'College Study')}</p>
      </div>
      <div class="row">
        <button type="button" class="btn btn-sm" data-action="open-paste-modal">Paste GC Announcement</button>
        <button type="button" class="btn btn-sm" data-action="open-focus-modal">Focus Session</button>
      </div>
    </header>

    ${resumeHtml}
    ${cheerHtml}

    <section class="card" aria-label="Today's suggested focus">
      <div class="card-header">
        <div class="stack" style="gap:2px;">
          <h2>Today's Focus (Max ${plan.isLightDay ? 2 : 3})</h2>
          <p class="muted">Gentle suggestions based on upcoming exams, tasks, and shaky topics — always adjustable.</p>
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm ${plan.isLightDay ? 'btn-soft' : ''}" data-action="toggle-light-day" aria-pressed="${plan.isLightDay}">
            ${plan.isLightDay ? 'Light day active' : 'Light day today'}
          </button>
        </div>
      </div>
      ${closureHtml}
      <div class="stack">${slotsHtml}</div>
      <div class="row-between" style="padding-top:6px;border-top:1px solid var(--nest-border);">
        <span class="muted tabular">Daily study budget: ${plan.completedTodayMins} / ${plan.capMins} min · Quiet Hours at ${escapeHtml(profile.quietHoursStart || '22:00')}</span>
        <span class="muted tabular">Deck growth: <strong>${growth.totalSolid}</strong> solid · <strong>${growth.totalShaky}</strong> shaky · <strong>${growth.totalNew}</strong> new</span>
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h2>Today's Classes</h2>
          <button type="button" class="btn btn-sm" data-nav="subjects">Edit Schedule</button>
        </div>
        <div class="stack">${classesHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2>Exam Sprints &amp; Countdowns</h2>
          <button type="button" class="btn btn-sm" data-nav="subjects">Add Exam Date</button>
        </div>
        <div class="stack">${sprintsHtml}</div>
      </section>
    </div>
  `;
}
