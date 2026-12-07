/**
 * Pedagogo Desk V2 — Calm "Today Focus" View
 */
import { escapeHtml } from '../../utils/sanitize.js';
import { buildDailyFocusPlan, computeQuietGrowth } from '../companion-engine.js';
import { getDeskCapabilities } from '../gate-policy.js';

/**
 * Apply "Swap" overrides: swaps maps slot index -> pinned slot ID (string) or legacy
 * numeric rotation count. Pinned IDs keep each swapped slot anchored so swapping
 * another index (e.g. Slot 0) never flips an already-swapped slot (e.g. Slot 1).
 */
export function applySlotSwaps(slots = [], backupSlots = [], swaps = null) {
  if (!swaps || swaps.size === 0 || slots.length === 0) return slots;
  const out = slots.slice();
  const byId = new Map();
  for (const candidate of [...slots, ...backupSlots]) {
    if (candidate && candidate.id && !byId.has(candidate.id)) {
      byId.set(candidate.id, candidate);
    }
  }

  for (const [idx, val] of swaps.entries()) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= out.length) continue;
    if (typeof val === 'string') {
      const target = byId.get(val);
      if (!target) continue;
      const shownElsewhere = out.some((s, i) => i !== idx && s?.id === target.id);
      if (!shownElsewhere) {
        out[idx] = target;
      }
      continue;
    }
    if (backupSlots.length === 0) continue;
    const shownIds = new Set(out.filter((_s, i) => i !== idx).map((s) => s.id));
    const pool = [];
    const seen = new Set();
    for (const candidate of [slots[idx], ...backupSlots]) {
      if (!candidate || !candidate.id || seen.has(candidate.id) || shownIds.has(candidate.id)) continue;
      seen.add(candidate.id);
      pool.push(candidate);
    }
    if (pool.length === 0) continue;
    out[idx] = pool[Number(val) % pool.length];
  }
  return out;
}

/**
 * Compute the next pinned swap Map when the student clicks "Swap" on slot `idx`.
 * Preserves every other already-swapped slot's pinned ID and reports `changed: false`
 * when no unused backup remains for `idx`.
 */
export function computeNextSlotSwap(slots = [], backupSlots = [], swaps = null, idx = 0) {
  const currentSwaps = new Map(swaps || []);
  if (!Number.isInteger(idx) || idx < 0 || idx >= slots.length) {
    return { changed: false, nextSwaps: currentSwaps, previousId: null, nextId: null };
  }
  const current = applySlotSwaps(slots, backupSlots, swaps);
  const currentSlot = current[idx];
  const shownElsewhere = new Set(current.filter((_s, i) => i !== idx).map((s) => s?.id));
  const pool = [];
  const seen = new Set();
  for (const candidate of [slots[idx], ...backupSlots]) {
    if (!candidate || !candidate.id || seen.has(candidate.id) || shownElsewhere.has(candidate.id)) continue;
    seen.add(candidate.id);
    pool.push(candidate);
  }
  if (pool.length <= 1) {
    return {
      changed: false,
      nextSwaps: currentSwaps,
      previousId: currentSlot?.id || null,
      nextId: currentSlot?.id || null,
    };
  }
  const curPos = pool.findIndex((s) => s.id === currentSlot?.id);
  const nextSlot = pool[(curPos + 1) % pool.length];
  const nextSwaps = new Map();
  if (swaps) {
    for (const [k] of swaps.entries()) {
      if (k === idx) continue;
      if (k >= 0 && k < current.length && current[k]?.id && current[k].id !== slots[k]?.id) {
        nextSwaps.set(k, current[k].id);
      }
    }
  }
  if (nextSlot.id !== slots[idx]?.id) {
    nextSwaps.set(idx, nextSlot.id);
  }
  return {
    changed: nextSlot.id !== currentSlot?.id,
    nextSwaps,
    previousId: currentSlot?.id || null,
    nextId: nextSlot.id,
  };
}

export function hasEligibleSwap(slots = [], backupSlots = [], swaps = null, idx = 0) {
  return computeNextSlotSwap(slots, backupSlots, swaps, idx).changed;
}

function greetingForHour(hour) {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function renderTodayView(state, ctx = {}) {
  const { profile, subjects, tasks, reviewers, studyItems, syncMeta } = state;
  const caps = ctx.capabilities || getDeskCapabilities(syncMeta?.role || 'main');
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
  const displaySlots = applySlotSwaps(plan.slots, plan.backupSlots, ctx.swappedSlots);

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
  const ownerLabel = syncMeta?.workspaceOwnerLabel || profile.displayName || 'Study Desk';
  const displayName = caps.isMain && profile.displayName ? `, ${escapeHtml(profile.displayName)}` : '';
  const todayFormatted = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const headerSubline = caps.isMain
    ? `${escapeHtml(todayFormatted)} · ${escapeHtml(profile.semesterGoal || 'College Study')}`
    : `${escapeHtml(todayFormatted)} · Helping on ${escapeHtml(ownerLabel)}'s Study Desk`;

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
      ? displaySlots
          .map((slot, idx) => {
            const shrunk = ctx.shrunkSlots?.has(slot.id);
            const mins = shrunk ? 5 : slot.estimatedMinutes;
            const canSwap = hasEligibleSwap(plan.slots, plan.backupSlots, ctx.swappedSlots, idx);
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
                  ${plan.backupSlots.length > 0 ? `<button type="button" class="btn btn-sm" data-action="swap-slot" data-slot-idx="${idx}" ${canSwap ? '' : 'disabled aria-disabled="true" title="No other focus backup available"'}>Swap</button>` : ''}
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

  const cheerNote = syncMeta?.cheerNote || profile.cheerNote;
  const cheerUpdatedLabel = cheerNote?.updatedAt
    ? new Date(cheerNote.updatedAt).toLocaleDateString()
    : '';
  const cheerHtml = caps.canSendCheer
    ? `
      <section class="cheer-card" data-cheer-card aria-label="Send cheer note to main student">
        <div class="row-between" style="margin-bottom:8px;">
          <span class="pill pill-helper">Cheer ${escapeHtml(ownerLabel)} On</span>
          <span class="muted tabular" data-cheer-updated>${escapeHtml(cheerUpdatedLabel ? `Saved ${cheerUpdatedLabel}` : 'One-way encouragement')}</span>
        </div>
        <form id="form-cheer-note" class="cheer-form">
          <textarea
            id="cheer-note-input"
            class="textarea cheer-textarea"
            maxlength="280"
            required
            placeholder="Write a short encouraging note for your partner (up to 280 chars)..."
          >${escapeHtml(cheerNote?.message || '')}</textarea>
          <div class="row-between">
            <span class="muted tabular" data-cheer-count>${String(cheerNote?.message || '').length}/280</span>
            <div class="row">
              <span class="muted" data-cheer-status role="status" aria-live="polite"></span>
              <button type="submit" class="btn btn-primary btn-sm" id="btn-send-cheer">Send Cheer Note</button>
            </div>
          </div>
        </form>
      </section>`
    : cheerNote && cheerNote.message
      ? `
        <section class="cheer-card" data-cheer-card aria-label="Encouragement note from your partner">
          <div class="row-between" style="margin-bottom:6px;">
            <span class="pill pill-violet">Cheer Me On · From your partner</span>
            <span class="muted" style="color:var(--nest-violet-ink);opacity:0.8;">${escapeHtml(cheerUpdatedLabel)}</span>
          </div>
          <p style="font-weight:600;font-size:1rem;">${escapeHtml(cheerNote.message)}</p>
        </section>`
      : '';

  return `
    <header class="row-between">
      <div class="stack" style="gap:4px;">
        <h1 class="display-title">${caps.isMain ? `${greet}${displayName}` : 'Study Helper View'}</h1>
        <p class="muted">${headerSubline}</p>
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
        ${
          caps.canToggleLightDay
            ? `<div class="row">
                <button type="button" class="btn btn-sm ${plan.isLightDay ? 'btn-soft' : ''}" data-action="toggle-light-day" aria-pressed="${plan.isLightDay}">
                  ${plan.isLightDay ? 'Light day active' : 'Light day today'}
                </button>
              </div>`
            : ''
        }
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
