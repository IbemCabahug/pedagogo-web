import test from 'node:test';
import assert from 'node:assert/strict';

import { PedagogoIdbStore, createDefaultProfile } from '../src/v2/idb-store.js';
import { encryptBackupPayload, decryptBackupPayload } from '../src/v2/crypto-backup.js';
import {
  buildDailyFocusPlan,
  buildExamSprints,
  computeQuietGrowth,
  isWithinQuietHours,
  parseMessengerAnnouncement,
  rateStudyItem,
} from '../src/v2/companion-engine.js';
import { renderFormulaHtml, renderRichStudyMarkdown } from '../src/v2/math-render.js';
import { PedagogoCloudSync } from '../src/v2/cloud-sync.js';
import {
  BSED_SCIENCE_BRANCHES,
  CHED_BSED_SCIENCE_CATALOG,
  PERIODIC_ELEMENTS,
  calculateMolarMass,
  convertScienceUnit,
  searchPeriodicElements,
} from '../src/v2/science-reference.js';

test('idb-store: defaults shareScheduleWithPartner to false (explicit consent required) and handles CRUD + outbox', async () => {
  const store = new PedagogoIdbStore();
  const initial = await store.init();
  assert.equal(initial.profile.shareScheduleWithPartner, false);
  assert.equal(initial.profile.scheduleShareConsentedAt, null);
  assert.equal(initial.profile.careerStage, 'student');
  assert.equal(initial.profile.degreeTrack, 'BSED_SCIENCE');

  const sub = await store.saveEntity(
    'subjects',
    {
      id: 'sub_calc',
      code: 'MATH 201',
      title: 'Calculus 1',
      colorToken: 'green',
      scheduleSlots: [{ id: 'sl1', dayOfWeek: 1, startHour: 9, startMinute: 0, endHour: 10, endMinute: 30, room: 'Rm 204' }],
      examDates: [{ id: 'ex1', title: 'Quiz 1', date: '2026-12-10' }],
    },
    { entityType: 'subject' },
  );
  assert.equal(sub.revision, 1);

  const loaded = await store.loadAll();
  assert.equal(loaded.subjects.length, 1);
  assert.equal(loaded.outbox.length, 1);
  assert.equal(loaded.outbox[0].entityType, 'subject');

  await store.softDeleteEntity('subjects', 'sub_calc', { entityType: 'subject' });
  const afterDel = await store.loadAll();
  assert.equal(afterDel.subjects.length, 0);
  assert.equal(afterDel.outbox.length, 2);
});

test('crypto-backup: AES-256-GCM .pedagogo.enc round-trip, wrong passphrase, and tamper rejection', async () => {
  const store = new PedagogoIdbStore();
  await store.init();
  await store.saveEntity('reviewers', { id: 'rev_1', title: 'Derivatives', contentMarkdown: '$d/dx(x^2)=2x$' });

  const snap = await store.exportSnapshot();
  await assert.rejects(() => encryptBackupPayload(snap, 'short'), /at least 8 characters/);

  const enc = await encryptBackupPayload(snap, 'MyStrongStudyPass2026!');
  assert.match(enc, /pedagogo-enc-v2/);
  assert.equal(enc.includes('Derivatives'), false, 'Plaintext title must never appear in encrypted envelope');

  const restoredSnap = await decryptBackupPayload(enc, 'MyStrongStudyPass2026!');
  assert.equal(restoredSnap.reviewers.length, 1);
  assert.equal(restoredSnap.reviewers[0].title, 'Derivatives');

  // Wrong passphrase rejected via GCM tag
  await assert.rejects(() => decryptBackupPayload(enc, 'WrongPassphrase!'), /wrong passphrase/i);

  // Tampered ciphertext rejected via GCM tag
  const envObj = JSON.parse(enc);
  envObj.ciphertext = 'AAAA' + envObj.ciphertext.slice(4);
  await assert.rejects(() => decryptBackupPayload(JSON.stringify(envObj), 'MyStrongStudyPass2026!'), /wrong passphrase|damaged/i);

  // Restore onto clean store
  const cleanStore = new PedagogoIdbStore();
  await cleanStore.init();
  const afterRestore = await cleanStore.restoreSnapshot(restoredSnap);
  assert.equal(afterRestore.reviewers.length, 1);
  assert.equal(afterRestore.reviewers[0].title, 'Derivatives');
});

test('companion-engine: Exam Sprint auto-chunking, quiet rebalance, Light-Day cap, and Quiet Hours closure', () => {
  const now = new Date('2026-12-06T14:00:00');
  const subjects = [
    { id: 's1', code: 'CHEM 101', title: 'General Chemistry', examDates: [{ id: 'e1', title: 'Midterm', date: '2026-12-10' }] },
  ];
  const studyItems = [
    { id: 'i1', subjectId: 's1', itemType: 'formula', prompt: 'Ideal Gas', answer: 'PV = nRT', confidence: 'shaky' },
    { id: 'i2', subjectId: 's1', itemType: 'formula', prompt: 'Molarity', answer: 'M = n / V', confidence: 'new' },
    { id: 'i3', subjectId: 's1', itemType: 'recall', prompt: 'Avogadro', answer: '6.022e23', confidence: 'solid' },
  ];
  const tasks = [
    { id: 't1', subjectId: 's1', title: 'Lab sheet', dueAt: '2026-12-05T23:59:00Z', completed: false, estimatedMinutes: 20 },
  ];

  const sprints = buildExamSprints({ subjects, reviewers: [], studyItems, now });
  assert.equal(sprints.length, 1);
  assert.equal(sprints[0].daysLeft, 4);
  assert.equal(sprints[0].todayItemIds[0], 'i1', 'Shaky items prioritized first on rebalance');

  const plan = buildDailyFocusPlan({
    subjects,
    tasks,
    reviewers: [],
    studyItems,
    profile: { ...createDefaultProfile(), dailyStudyCapMins: 120, quietHoursStart: '22:00', quietHoursEnd: '07:00' },
    completedTodayMins: 0,
    now,
  });
  assert.ok(plan.slots.length >= 2 && plan.slots.length <= 3);
  assert.equal(JSON.stringify(plan).toUpperCase().includes('OVERDUE'), false, 'Never show coercive OVERDUE strings');

  // Light day caps to max 2 slots
  const lightPlan = buildDailyFocusPlan({
    subjects,
    tasks,
    reviewers: [],
    studyItems,
    profile: { ...createDefaultProfile(), lightDayDate: '2026-12-06' },
    now,
  });
  assert.equal(lightPlan.isLightDay, true);
  assert.ok(lightPlan.slots.length <= 2);

  // Quiet hours boundary
  assert.equal(isWithinQuietHours('22:00', '07:00', new Date('2026-12-06T22:30:00')), true);
  assert.equal(isWithinQuietHours('22:00', '07:00', new Date('2026-12-06T15:00:00')), false);

  // Worked example hint forces shaky
  const ratedWithHint = rateStudyItem(studyItems[1], 'solid', { usedHint: true, now });
  assert.equal(ratedWithHint.confidence, 'shaky');
  assert.equal(ratedWithHint.hintCount, 1);

  const ratedClean = rateStudyItem(studyItems[1], 'solid', { usedHint: false, now });
  assert.equal(ratedClean.confidence, 'solid');
  assert.equal(computeQuietGrowth([ratedClean, ratedWithHint], subjects).totalSolid, 1);
});

test('companion-engine: Messenger / Classroom paste parser extracts subject, kind, and natural date', () => {
  const now = new Date('2026-12-06T10:00:00'); // Sunday
  const subjects = [
    { id: 's1', code: 'MATH 201', title: 'Calculus 1' },
    { id: 's2', code: 'BIO 102', title: 'Cell Biology' },
  ];
  const r1 = parseMessengerAnnouncement('Reminder: MATH 201 Quiz 2 tomorrow on Chain Rule!', subjects, now);
  assert.equal(r1.kind, 'exam');
  assert.equal(r1.subjectId, 's1');
  assert.equal(r1.dueDate, '2026-12-07');

  const r2 = parseMessengerAnnouncement('Hi class, submit Cell Biology lab worksheet by Dec 15', subjects, now);
  assert.equal(r2.kind, 'task');
  assert.equal(r2.subjectId, 's2');
  assert.equal(r2.dueDate, '2026-12-15');
});

test('math-render: renders fractions, roots, chemistry subscripts, and neutralizes XSS', () => {
  const fracHtml = renderFormulaHtml('\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');
  assert.match(fracHtml, /math-frac/);
  assert.match(fracHtml, /math-sqrt/);
  assert.match(fracHtml, /<sup>2<\/sup>/);

  const chemHtml = renderFormulaHtml('2H2 + O2 -> 2H2O');
  assert.match(chemHtml, /→/);
  assert.match(chemHtml, /H<sub>2<\/sub>O/);

  const inlineMd = renderRichStudyMarkdown('Combustion: $2H2 + O2 -> 2H2O$ and $\\int_0^1 x^2 dx = \\frac{1}{3}$ [Page 7]');
  assert.match(inlineMd, /→/, 'Inline $...$ must not double-escape -> into -&gt;');
  assert.equal(inlineMd.includes('&gt;'), false);
  assert.match(inlineMd, /∫<sub>0<\/sub><sup>1<\/sup>/, 'LaTeX \\int_0^1 must render integral symbol');
  assert.match(inlineMd, /source-pill">Page 7/);

  const xssHtml = renderRichStudyMarkdown('$$x^2 <script>alert(1)</script>$$ and <img src=x onerror=alert(1)> [Slide 4]');
  assert.equal(xssHtml.includes('<script>'), false);
  assert.equal(xssHtml.includes('<img'), false);
  assert.match(xssHtml, /source-pill">Slide 4/);
});

test('cloud-sync: pairs via code, pushes outbox, pulls deltas + cheer note, and disconnects cleanly', async () => {
  const store = new PedagogoIdbStore();
  await store.init();
  await store.saveEntity('subjects', { id: 'sub_1', code: 'MATH 201', title: 'Calculus' }, { entityType: 'subject' });

  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method });
    if (url.endsWith('/pedagogo/auth/pair/exchange')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          accessToken: 'jwt-web-1',
          accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
        }),
      };
    }
    if (url.endsWith('/pedagogo/sync/push')) {
      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: body.mutations.map((m) => ({ clientMutationId: m.clientMutationId, status: 'applied' })),
        }),
      };
    }
    if (url.includes('/pedagogo/sync/changes')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          latestSeq: 7,
          cheerNote: { message: 'Good luck on Calculus!', updatedAt: '2026-12-06T12:00:00Z' },
          changes: [
            {
              seq: 7,
              entityType: 'reviewer',
              entityId: 'rev_remote',
              op: 'upsert',
              payload: { title: 'Mobile Formula Sheet', contentMarkdown: '$a^2+b^2=c^2$', revision: 1 },
            },
          ],
        }),
      };
    }
    if (url.endsWith('/pedagogo/auth/logout')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
  };

  const sync = new PedagogoCloudSync({ store, fetchImpl: mockFetch });
  await sync.pairWithCode('ABC123', 'Test Laptop');

  const after = await store.loadAll();
  assert.equal(after.outbox.length, 0, 'Outbox drained after applied push');
  assert.equal(after.syncMeta.lastSeq, 7);
  assert.equal(after.reviewers.length, 1);
  assert.equal(after.reviewers[0].title, 'Mobile Formula Sheet');
  assert.equal(after.profile.cheerNote.message, 'Good luck on Calculus!');

  await sync.disconnect();
  assert.equal(sync.accessToken, null);
});

test('science-reference: 118 IUPAC elements, Molar Mass calculator, SI unit converter & CHED BSEd-Science catalog', () => {
  assert.equal(PERIODIC_ELEMENTS.length, 118);
  assert.ok(searchPeriodicElements('Fe').some((e) => e.name === 'Iron'));
  assert.ok(searchPeriodicElements('Halogen').some((e) => e.symbol === 'Cl'));

  const h2so4 = calculateMolarMass('H2SO4');
  assert.equal(h2so4.ok, true);
  assert.ok(Math.abs(h2so4.molarMass - 98.072) < 0.05);

  const caoh2 = calculateMolarMass('Ca(OH)2');
  assert.equal(caoh2.ok, true);
  assert.ok(Math.abs(caoh2.molarMass - 74.093) < 0.05);

  const hydrate = calculateMolarMass('CuSO4·5H2O');
  assert.equal(hydrate.ok, true);
  assert.ok(Math.abs(hydrate.molarMass - 249.68) < 0.1);

  assert.equal(calculateMolarMass('Zz2').ok, false);

  assert.equal(convertScienceUnit(25, '°C', 'K'), 298.15);
  assert.equal(convertScienceUnit(1, 'atm', 'kPa'), 101.325);
  assert.equal(convertScienceUnit(100, 'cal', 'J'), 418.4);

  const branchesCovered = new Set(CHED_BSED_SCIENCE_CATALOG.map((c) => c.branch));
  for (const req of ['biology', 'chemistry', 'physics', 'earth_space', 'science_profed']) {
    assert.ok(branchesCovered.has(req), `CHED catalog must cover ${req}`);
  }
  assert.ok(BSED_SCIENCE_BRANCHES.length >= 5);
});

test('science-notation: renders chemical ions, phase states, scientific notation, and Biology binomial italics', () => {
  const ionHtml = renderFormulaHtml('SO4^2- + Ca^2+ -> CaSO4(s)');
  assert.match(ionHtml, /SO<sub>4<\/sub><sup>2−<\/sup>/);
  assert.match(ionHtml, /Ca<sup>2\+<\/sup>/);
  assert.match(ionHtml, /→/);
  assert.match(ionHtml, /<sub class="chem-phase">\(s\)<\/sub>/);

  const sciNot = renderFormulaHtml('N_A = 6.022e23');
  assert.match(sciNot, /6\.022 × 10<sup>23<\/sup>/);

  const bioMd = renderRichStudyMarkdown('Bacteria specimen: *Escherichia coli* in $H2O(l)$ [Slide 3]');
  assert.match(bioMd, /<em>Escherichia coli<\/em>/);
  assert.match(bioMd, /H<sub>2<\/sub>O<sub class="chem-phase">\(l\)<\/sub>/);
});
