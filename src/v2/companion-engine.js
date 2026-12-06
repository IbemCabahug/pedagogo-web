/**
 * Pedagogo Desk V2: Pure Deterministic Companion Engine (100% Offline, $0/mo)
 * Mirrors `@journey/shared/src/pedagogo/` algorithms 1:1 across Web & Android.
 *
 * Implements:
 * - Gentle 3-Slot Suggested Daily Plan (explainable 1-line reasons, swap/shrink/Light-Day)
 * - Auto-Chunked Exam Sprint + quiet auto-rebalancing (zero red overdue pileups, light night-before)
 * - 3-Level Confidence (`new` | `shaky` | `solid`) + Leitner scheduling + worked-example hint tracking
 * - Quiet Hours / Daily Study Cap rest closure
 * - Messenger / Google Classroom announcement paste parser
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const LEITNER_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30];

export function isoDateOnly(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function daysUntil(targetDateIso, now = new Date()) {
  if (!targetDateIso) return null;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const parsed = new Date(targetDateIso);
  if (Number.isNaN(parsed.getTime())) return null;
  const targetDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  return Math.round((targetDay - startToday) / DAY_MS);
}

/** Check if current local clock is within Quiet Hours (e.g. 22:00 – 07:00). */
export function isWithinQuietHours(quietStart = '22:00', quietEnd = '07:00', now = new Date()) {
  const toMins = (hhmm) => {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m;
  };
  const s = toMins(quietStart);
  const e = toMins(quietEnd);
  if (s === null || e === null) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  if (s > e) return cur >= s || cur < e; // crosses midnight (22:00 -> 07:00)
  return cur >= s && cur < e;
}

/**
 * Deterministic Exam Sprint Chunker with Quiet Auto-Rebalance.
 * Splits a subject's reviewers & study items across remaining days before the exam,
 * keeping the night before light for rest and prioritizing `shaky` items if days were missed.
 */
export function buildExamSprints({ subjects = [], reviewers = [], studyItems = [], now = new Date() }) {
  const sprints = [];

  for (const subject of subjects) {
    const exams = Array.isArray(subject.examDates) ? subject.examDates : [];
    for (const exam of exams) {
      const dLeft = daysUntil(exam.date, now);
      if (dLeft === null || dLeft < 0 || dLeft > 30) continue;

      const subItems = studyItems.filter((i) => i.subjectId === subject.id && !i.deletedAt);
      const subReviewers = reviewers.filter((r) => r.subjectId === subject.id && !r.deletedAt);

      // Prioritize shaky -> new -> solid so quiet rebalancing always focuses effort where it counts
      const shaky = subItems.filter((i) => i.confidence === 'shaky');
      const fresh = subItems.filter((i) => !i.confidence || i.confidence === 'new');
      const solid = subItems.filter((i) => i.confidence === 'solid');

      const remainingWorkUnits = shaky.length + fresh.length + Math.min(subReviewers.length * 2, 6);
      // Reserve night before as light recap when >= 2 days remain
      const activeStudyDays = dLeft <= 1 ? 1 : dLeft - 1;
      const todayTargetItems =
        dLeft === 0
          ? Math.min(5, Math.max(1, shaky.length))
          : dLeft === 1
            ? Math.min(6, Math.max(2, shaky.length)) // light night-before review
            : Math.min(12, Math.max(3, Math.ceil(remainingWorkUnits / activeStudyDays)));

      const todayBatch = [...shaky, ...fresh, ...solid].slice(0, todayTargetItems);
      const statusLabel =
        dLeft === 0
          ? 'Exam day — light formula glance only'
          : dLeft === 1
            ? 'Tomorrow — keep tonight light & rest early'
            : shaky.length === 0 && subItems.length > 0
              ? 'Feeling solid — light maintenance'
              : `On track · ~${todayTargetItems} items/day across ${activeStudyDays}d`;

      sprints.push({
        examId: exam.id || `${subject.id}_${exam.date}`,
        subjectId: subject.id,
        subjectCode: subject.code || subject.title,
        subjectTitle: subject.title,
        colorToken: subject.colorToken || 'green',
        examTitle: exam.title || `${subject.code || subject.title} Exam`,
        examDate: exam.date,
        daysLeft: dLeft,
        shakyCount: shaky.length,
        solidCount: solid.length,
        totalItems: subItems.length,
        reviewerCount: subReviewers.length,
        todayTargetItems,
        todayItemIds: todayBatch.map((i) => i.id),
        statusLabel,
      });
    }
  }

  return sprints.sort((a, b) => a.daysLeft - b.daysLeft || b.shakyCount - a.shakyCount);
}

/**
 * Gentle 3-Slot Suggested Daily Plan (deterministic, explainable, zero overdue guilt).
 */
export function buildDailyFocusPlan({
  subjects = [],
  tasks = [],
  reviewers = [],
  studyItems = [],
  profile = {},
  completedTodayMins = 0,
  now = new Date(),
}) {
  const todayIso = isoDateOnly(now);
  const isLightDay = profile.lightDayDate === todayIso;
  const maxSlots = isLightDay ? 2 : 3;
  const quietNow = isWithinQuietHours(profile.quietHoursStart, profile.quietHoursEnd, now);
  const capMins = Number(profile.dailyStudyCapMins || 120);
  const capReached = completedTodayMins >= capMins;

  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const sprints = buildExamSprints({ subjects, reviewers, studyItems, now });
  const candidates = [];

  // 1. Exam sprint chunks (highest priority when <= 10 days away)
  for (const sp of sprints.slice(0, 3)) {
    const urgency = sp.daysLeft <= 2 ? 100 : sp.daysLeft <= 5 ? 85 : 68;
    const mins = isLightDay ? 10 : sp.daysLeft <= 1 ? 10 : 15;
    candidates.push({
      id: `slot_exam_${sp.examId}`,
      kind: 'practice',
      subjectId: sp.subjectId,
      subjectCode: sp.subjectCode,
      title: `${sp.examTitle}: review ${sp.todayTargetItems} key items`,
      reason:
        sp.daysLeft === 0
          ? `Today · quick calm glance (${sp.shakyCount} shaky)`
          : sp.daysLeft === 1
            ? `Tomorrow · light recap (${sp.shakyCount} shaky)`
            : `In ${sp.daysLeft} days · ${sp.shakyCount} shaky, ${sp.solidCount} solid`,
      estimatedMinutes: mins,
      score: urgency + Math.min(15, sp.shakyCount * 2),
      actionView: 'practice',
      actionTargetId: sp.subjectId,
    });
  }

  // 2. Open tasks due soon (never red "OVERDUE" language — gentle wording)
  const openTasks = tasks.filter((t) => !t.completed && !t.deletedAt);
  for (const t of openTasks) {
    const dLeft = daysUntil(t.dueAt, now);
    const subj = t.subjectId ? subjectById.get(t.subjectId) : null;
    const urgency = dLeft === null ? 45 : dLeft <= 0 ? 92 : dLeft === 1 ? 82 : dLeft <= 3 ? 70 : 50;
    const reason =
      dLeft === null
        ? 'Flexible school task'
        : dLeft < 0
          ? 'Still open — knock out a small piece today'
          : dLeft === 0
            ? 'Due today'
            : dLeft === 1
              ? 'Due tomorrow'
              : `Due in ${dLeft} days`;
    candidates.push({
      id: `slot_task_${t.id}`,
      kind: 'task',
      subjectId: t.subjectId || null,
      subjectCode: subj?.code || t.subjectCode || 'School',
      title: t.title,
      reason,
      estimatedMinutes: isLightDay ? Math.min(10, t.estimatedMinutes || 15) : Math.min(25, t.estimatedMinutes || 20),
      score: urgency,
      actionView: 'tasks',
      actionTargetId: t.id,
    });
  }

  // 3. Shaky study decks not already covered by an exam sprint
  const coveredSubjects = new Set(candidates.map((c) => c.subjectId).filter(Boolean));
  for (const subject of subjects) {
    if (coveredSubjects.has(subject.id)) continue;
    const shaky = studyItems.filter((i) => i.subjectId === subject.id && i.confidence === 'shaky');
    const due = studyItems.filter(
      (i) => i.subjectId === subject.id && (!i.nextReviewAt || new Date(i.nextReviewAt) <= now),
    );
    if (shaky.length > 0 || due.length > 0) {
      candidates.push({
        id: `slot_drill_${subject.id}`,
        kind: 'practice',
        subjectId: subject.id,
        subjectCode: subject.code || subject.title,
        title: `5-min ${subject.code || subject.title} formula & concept check`,
        reason:
          shaky.length > 0
            ? `${shaky.length} shaky item${shaky.length === 1 ? '' : 's'} ready for a gentle refresh`
            : `${due.length} card${due.length === 1 ? '' : 's'} ready for quick recall`,
        estimatedMinutes: isLightDay ? 5 : 10,
        score: 55 + Math.min(15, shaky.length * 3),
        actionView: 'practice',
        actionTargetId: subject.id,
      });
    }
  }

  // 4. Recent reviewer read-through
  const sortedReviewers = [...reviewers].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  if (sortedReviewers[0]) {
    const rev = sortedReviewers[0];
    const subj = subjectById.get(rev.subjectId);
    candidates.push({
      id: `slot_rev_${rev.id}`,
      kind: 'reviewer',
      subjectId: rev.subjectId || null,
      subjectCode: subj?.code || 'Reviewer',
      title: `Skim "${rev.title}"`,
      reason: 'Pick up your latest reviewer notes',
      estimatedMinutes: isLightDay ? 10 : 15,
      score: 40,
      actionView: 'studio',
      actionTargetId: rev.id,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const slots = candidates.slice(0, maxSlots);
  const backupSlots = candidates.slice(maxSlots, maxSlots + 4);

  return {
    todayIso,
    isLightDay,
    quietNow,
    capMins,
    completedTodayMins,
    capReached,
    doneForToday: capReached || quietNow || slots.length === 0,
    closureMessage: quietNow
      ? `Quiet Hours (${profile.quietHoursStart || '22:00'}) — close the tabs and rest well.`
      : capReached
        ? `You reached your ${capMins}-minute daily study cap — done for today, go rest guilt-free.`
        : slots.length === 0
          ? 'Your study desk is clear today — enjoy your personal time.'
          : null,
    slots,
    backupSlots,
    sprints,
  };
}

/**
 * Update a study item's 3-level confidence (`new` | `shaky` | `solid`) and Leitner schedule.
 * Worked examples where the student needed step hints automatically lean toward `shaky`.
 */
export function rateStudyItem(item, rating, { usedHint = false, now = new Date() } = {}) {
  let confidence = item.confidence || 'new';
  let box = Number(item.leitnerBox || 1);
  let hintCount = Number(item.hintCount || 0) + (usedHint ? 1 : 0);

  if (rating === 'solid' && !usedHint) {
    confidence = 'solid';
    box = Math.min(5, box + 1);
  } else if (rating === 'solid' && usedHint) {
    // Needed a hint on a worked example -> gently flag shaky so she practices once more independently
    confidence = 'shaky';
    box = Math.max(1, Math.min(2, box));
  } else if (rating === 'shaky') {
    confidence = 'shaky';
    box = Math.max(1, box - 1);
  } else {
    // 'review_again'
    confidence = 'shaky';
    box = 1;
  }

  const days = LEITNER_INTERVAL_DAYS[box] || 1;
  const nextReviewAt = new Date(now.getTime() + days * DAY_MS).toISOString();

  return {
    ...item,
    confidence,
    leitnerBox: box,
    hintCount,
    lastReviewedAt: now.toISOString(),
    nextReviewAt,
    reviewCount: Number(item.reviewCount || 0) + 1,
    updatedAt: now.toISOString(),
  };
}

/** Quiet per-subject mastery & semester growth counts (no harsh % scores). */
export function computeQuietGrowth(studyItems = [], subjects = []) {
  const bySubject = new Map();
  for (const s of subjects) {
    bySubject.set(s.id, { subjectId: s.id, code: s.code || s.title, title: s.title, newCount: 0, shakyCount: 0, solidCount: 0, total: 0 });
  }
  let totalSolid = 0;
  let totalShaky = 0;
  let totalNew = 0;

  for (const item of studyItems) {
    if (item.deletedAt) continue;
    const conf = item.confidence || 'new';
    if (conf === 'solid') totalSolid++;
    else if (conf === 'shaky') totalShaky++;
    else totalNew++;

    if (item.subjectId && bySubject.has(item.subjectId)) {
      const b = bySubject.get(item.subjectId);
      b.total++;
      if (conf === 'solid') b.solidCount++;
      else if (conf === 'shaky') b.shakyCount++;
      else b.newCount++;
    }
  }

  return {
    totalItems: totalSolid + totalShaky + totalNew,
    totalSolid,
    totalShaky,
    totalNew,
    perSubject: Array.from(bySubject.values()),
  };
}

/**
 * Deterministic "Paste from Messenger / Google Classroom" parser.
 * Turns messy class GC announcements into a pre-filled Task or Exam draft for 1-tap confirmation.
 */
export function parseMessengerAnnouncement(rawText, subjects = [], now = new Date()) {
  const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!text) {
    return { kind: 'task', title: '', subjectId: null, dueDate: null, notes: '' };
  }

  const lower = text.toLowerCase();
  const isExam = /\b(quiz|exam|midterm|final|long test|short quiz|summative|practical exam)\b/i.test(text);

  // 1. Match subject by code or title word
  let matchedSubject = null;
  for (const s of subjects) {
    const code = String(s.code || '').trim().toLowerCase();
    const title = String(s.title || '').trim().toLowerCase();
    if (code && code.length >= 3 && lower.includes(code)) {
      matchedSubject = s;
      break;
    }
    if (title && title.length >= 4 && lower.includes(title)) {
      matchedSubject = s;
      break;
    }
  }

  // 2. Detect natural due date
  let dueDate = null;
  const monthNames = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
  };
  const weekdayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const monthDayMatch = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/i);
  const slashMatch = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}|\d{2}))?\b/);

  if (isoMatch) {
    dueDate = isoMatch[1];
  } else if (monthDayMatch) {
    const mIdx = monthNames[monthDayMatch[1].toLowerCase()];
    const day = parseInt(monthDayMatch[2], 10);
    const yr = monthDayMatch[3] ? parseInt(monthDayMatch[3], 10) : now.getFullYear();
    const candidate = new Date(yr, mIdx, day);
    if (!monthDayMatch[3] && candidate.getTime() < now.getTime() - DAY_MS * 30) {
      candidate.setFullYear(yr + 1);
    }
    dueDate = isoDateOnly(candidate);
  } else if (slashMatch) {
    const m = parseInt(slashMatch[1], 10) - 1;
    const d = parseInt(slashMatch[2], 10);
    const yr = slashMatch[3]
      ? slashMatch[3].length === 2
        ? 2000 + parseInt(slashMatch[3], 10)
        : parseInt(slashMatch[3], 10)
      : now.getFullYear();
    if (m >= 0 && m <= 11 && d >= 1 && d <= 31) {
      dueDate = isoDateOnly(new Date(yr, m, d));
    }
  } else if (/\btomorrow\b|\bbukas\b/i.test(text)) {
    dueDate = isoDateOnly(new Date(now.getTime() + DAY_MS));
  } else if (/\btoday\b|\btonight\b|\bmamaya\b/i.test(text)) {
    dueDate = isoDateOnly(now);
  } else {
    for (let i = 0; i < weekdayNames.length; i++) {
      if (new RegExp(`\\b${weekdayNames[i]}\\b`, 'i').test(text)) {
        const diff = (i - now.getDay() + 7) % 7 || 7;
        dueDate = isoDateOnly(new Date(now.getTime() + diff * DAY_MS));
        break;
      }
    }
  }

  // 3. Extract clean title from first meaningful line
  const firstLine = text
    .split('\n')
    .map((l) => l.replace(/^(?:reminder|announcement|hi class|good morning|good afternoon|hello everyone|pls|please)[:!\-,\s]*/i, '').trim())
    .find((l) => l.length >= 4) || text.slice(0, 80);

  const title = firstLine.length > 90 ? firstLine.slice(0, 87).trim() + '…' : firstLine;

  return {
    kind: isExam ? 'exam' : 'task',
    title,
    subjectId: matchedSubject ? matchedSubject.id : null,
    subjectCode: matchedSubject ? matchedSubject.code : null,
    dueDate,
    notes: text,
  };
}
