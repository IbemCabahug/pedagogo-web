import test from 'node:test';
import assert from 'node:assert/strict';

import { PedagogoIdbStore, createDefaultProfile } from '../src/v2/idb-store.js';
import { getDeskCapabilities } from '../src/v2/gate-policy.js';
import { DocumentParser, MAX_DOCUMENT_BYTES } from '../src/document-parser.js';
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
import { renderTodayView, applySlotSwaps, computeNextSlotSwap, hasEligibleSwap } from '../src/v2/views/today-view.js';
import { PedagogoCloudSync, chunkOutboxMutations, SYNC_PULL_PAGE_SIZE } from '../src/v2/cloud-sync.js';
import { bootPedagogoApp, isLessonDraftDirty } from '../src/v2/app.js';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  BSED_SCIENCE_BRANCHES,
  CHED_BSED_SCIENCE_CATALOG,
  PERIODIC_ELEMENTS,
  calculateMolarMass,
  convertScienceUnit,
  searchPeriodicElements,
} from '../src/v2/science-reference.js';

test('idb-store: omits retired schedule-sharing consent fields and handles CRUD + outbox', async () => {
  const store = new PedagogoIdbStore();
  const initial = await store.init();
  assert.equal('shareScheduleWithPartner' in initial.profile, false);
  assert.equal('scheduleShareConsentedAt' in initial.profile, false);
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

test('math-render: backtick chemical arrows render once-escaped (UX-05) and stay XSS-safe', () => {
  const md = renderRichStudyMarkdown('Combustion: `2H2(g) + O2(g) -> 2H2O(l)` and equilibrium `N2 + 3H2 <=> 2NH3`');
  assert.match(md, /→/, 'Backtick -> must render as →');
  assert.match(md, /⇌/, 'Backtick <=> must render as ⇌');
  assert.equal(md.includes('-&gt;'), false, 'No literal -&gt; from double escaping');
  assert.equal(md.includes('&amp;gt;'), false, 'No &amp;gt; from double escaping');
  assert.match(md, /formula-inline/);

  const plain = renderRichStudyMarkdown('Use `npm run build` <b>now</b>');
  assert.match(plain, /<code class="inline-code">npm run build<\/code>/);
  assert.equal(plain.includes('<b>'), false);

  const xss = renderRichStudyMarkdown('`x = 1 <script>alert(1)</script>` and `<img src=x onerror=alert(1)> -> y`');
  assert.equal(xss.includes('<script>'), false);
  assert.equal(xss.includes('<img'), false);

  // `$&` / `$$` inside a formula must not corrupt placeholder replacement
  const dollar = renderRichStudyMarkdown('Cost `a = $& b`');
  assert.equal(dollar.includes('@@MATHBLOCK_'), false);
  assert.match(dollar, /\$&amp;/);
});

test('today-view: swap override replaces a focus slot with a backup slot (UX-03)', () => {
  const profile = { ...createDefaultProfile(), quietHoursStart: '00:00', quietHoursEnd: '00:00' };
  const tasks = [1, 2, 3, 4, 5].map((n) => ({ id: `t${n}`, title: `Task number ${n}`, completed: false }));
  const state = { profile, subjects: [], tasks, reviewers: [], studyItems: [] };

  const base = renderTodayView(state, { shrunkSlots: new Set() });
  assert.match(base, /Task number 1/);
  assert.equal(base.includes('Task number 4'), false);
  assert.match(base, /data-action="swap-slot" data-slot-idx="0"/);

  const swapped = renderTodayView(state, { shrunkSlots: new Set(), swappedSlots: new Map([[0, 1]]) });
  assert.equal(swapped.includes('Task number 1'), false, 'Slot 0 swapped out');
  assert.match(swapped, /Task number 4/, 'First backup shown in slot 0');
  assert.match(swapped, /Task number 2/);

  // Cycling never duplicates a slot already displayed
  const slots = [{ id: 'a' }, { id: 'b' }];
  const backups = [{ id: 'b' }, { id: 'c' }];
  const out = applySlotSwaps(slots, backups, new Map([[0, 1]]));
  assert.deepEqual(out.map((s) => s.id), ['c', 'b']);
  assert.deepEqual(applySlotSwaps(slots, backups, new Map([[0, 2]])).map((s) => s.id), ['a', 'b']);
});

test('nest-desk.css: modal print rules (UX-01) and device notice styles (UX-02)', () => {
  const css = readFileSync(new URL('../src/styles/nest-desk.css', import.meta.url), 'utf8');
  assert.match(css, /body\.printing-modal \.app-shell\s*\{\s*display:\s*none !important;/);
  assert.match(css, /body\.printing-modal \.modal-backdrop:not\(\[hidden\]\)/);
  assert.match(css, /\.device-notice-banner\s*\{/);
  assert.match(css, /\.device-notice-banner\.device-notice-visible/);
  assert.match(css, /\.device-notice-btn\s*\{[^}]*min-height:\s*44px/);

  const bannerZ = Number(css.match(/\.device-notice-banner\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const modalZ = Number(css.match(/\.modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const sidebarZ = Number(css.match(/\.sidebar\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  assert.ok(Number.isFinite(bannerZ) && Number.isFinite(modalZ) && Number.isFinite(sidebarZ));
  assert.ok(bannerZ > sidebarZ, `.device-notice-banner z-index (${bannerZ}) must stay above .sidebar (${sidebarZ})`);
  assert.ok(bannerZ < modalZ && bannerZ < 100, `.device-notice-banner z-index (${bannerZ}) must stay strictly below .modal-backdrop (${modalZ})`);
});

test('math-render: backticks tokenized before math, snake_case preserved, collision-free sentinel (UX-05 / REV-09)', () => {
  // `$...$` inside backticks must not hijack or leak placeholders
  const dollarBacktick = renderRichStudyMarkdown('Check `x = $a$` today');
  assert.match(dollarBacktick, /formula-inline/);
  assert.match(dollarBacktick, /\$a\$/);
  assert.equal(dollarBacktick.includes('\u0000'), false);
  assert.equal(dollarBacktick.includes('MB_'), false);

  // Markdown formatting and citations inside non-formula backticks must not be mutated
  const codeSpans = renderRichStudyMarkdown('Keep `**bold**`, `*italic*`, and `[Slide 1]` literal');
  assert.match(codeSpans, /<code class="inline-code">\*\*bold\*\*<\/code>/);
  assert.match(codeSpans, /<code class="inline-code">\*italic\*<\/code>/);
  assert.match(codeSpans, /<code class="inline-code">\[Slide 1\]<\/code>/);
  assert.equal(codeSpans.includes('<strong>'), false);
  assert.equal(codeSpans.includes('<em>'), false);
  assert.equal(codeSpans.includes('source-pill'), false);

  // Bare underscore in snake_case code must stay inline-code, not formula-inline
  const snake = renderRichStudyMarkdown('Calibrate `pH_meter` first');
  assert.match(snake, /<code class="inline-code">pH_meter<\/code>/);
  assert.equal(snake.includes('formula-inline'), false);
  assert.equal(snake.includes('<sub>'), false);

  // Literal @@MATHBLOCK_0@@ and forged NUL sentinels must never collide with real math blocks
  const literal = renderRichStudyMarkdown('Literal @@MATHBLOCK_0@@ and \u0000MB_0\u0000 beside $x^2$');
  assert.match(literal, /@@MATHBLOCK_0@@/);
  assert.match(literal, /x<sup>2<\/sup>/);
  assert.equal(literal.includes('\u0000'), false);
});

test('today-view: pinned swaps handle 1-backup no-op and prevent Slot 0 from flipping Slot 1 (UX-03 / REV-03)', () => {
  // 1-backup scenario: once Slot 1 takes backup `d`, Slot 0 has no eligible swap
  const slots = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const oneBackup = [{ id: 'd' }];
  const s1 = computeNextSlotSwap(slots, oneBackup, new Map(), 1);
  assert.equal(s1.changed, true);
  assert.deepEqual(applySlotSwaps(slots, oneBackup, s1.nextSwaps).map((s) => s.id), ['a', 'd', 'c']);

  assert.equal(hasEligibleSwap(slots, oneBackup, s1.nextSwaps, 0), false);
  const s0NoOp = computeNextSlotSwap(slots, oneBackup, s1.nextSwaps, 0);
  assert.equal(s0NoOp.changed, false);
  assert.deepEqual(applySlotSwaps(slots, oneBackup, s0NoOp.nextSwaps).map((s) => s.id), ['a', 'd', 'c']);

  // 2-backup scenario: swapping Slot 1 to `d` then Slot 0 to `e` must NEVER flip Slot 1
  const twoBackups = [{ id: 'd' }, { id: 'e' }];
  const step1 = computeNextSlotSwap(slots, twoBackups, new Map(), 1);
  assert.equal(step1.changed, true);
  assert.deepEqual(applySlotSwaps(slots, twoBackups, step1.nextSwaps).map((s) => s.id), ['a', 'd', 'c']);

  const step2 = computeNextSlotSwap(slots, twoBackups, step1.nextSwaps, 0);
  assert.equal(step2.changed, true);
  assert.deepEqual(applySlotSwaps(slots, twoBackups, step2.nextSwaps).map((s) => s.id), ['e', 'd', 'c']);

  // Slot 2 now has no unused backup left
  const step3 = computeNextSlotSwap(slots, twoBackups, step2.nextSwaps, 2);
  assert.equal(step3.changed, false);
  assert.deepEqual(applySlotSwaps(slots, twoBackups, step3.nextSwaps).map((s) => s.id), ['e', 'd', 'c']);
});

test('idb-store & lesson dirty detection: preserves explicit expectedRevision and detects all editable lesson fields (UX-04 / REV-02)', async () => {
  const store = new PedagogoIdbStore();
  await store.init();

  // Initial reviewer saved at rev 1
  await store.saveEntity('reviewers', { id: 'rev_conflict', title: 'V1', contentMarkdown: 'Local V1' }, { queueSync: false });
  // Background sync pull updates IDB to rev 2 while editor still holds baseRevision = 1
  await store.saveEntity(
    'reviewers',
    { id: 'rev_conflict', title: 'Remote V2', contentMarkdown: 'Phone edit', revision: 2 },
    { queueSync: false },
  );

  // Saving with explicit expectedRevision: 1 must NOT be masked by existing IDB rev 2
  await store.saveEntity(
    'reviewers',
    { id: 'rev_conflict', title: 'Laptop Edit', contentMarkdown: 'Laptop edit' },
    { entityType: 'reviewer', expectedRevision: 1 },
  );
  // Saving with omitted expectedRevision falls back to existing IDB revision (3)
  await store.saveEntity(
    'reviewers',
    { id: 'rev_conflict', title: 'Default Fallback', contentMarkdown: 'Fallback' },
    { entityType: 'reviewer' },
  );
  // Explicit expectedRevision: 0 is preserved (not treated as undefined)
  await store.saveEntity(
    'reviewers',
    { id: 'rev_new', title: 'Brand New', contentMarkdown: 'New' },
    { entityType: 'reviewer', expectedRevision: 0 },
  );

  const loaded = await store.loadAll();
  assert.equal(loaded.outbox[0].expectedRevision, 1, 'Explicit expectedRevision=1 preserved despite IDB rev 2');
  assert.equal(loaded.outbox[1].expectedRevision, 3, 'Omitted expectedRevision falls back to existing IDB revision');
  assert.equal(loaded.outbox[2].expectedRevision, 0, 'Explicit expectedRevision=0 preserved');

  // Lesson dirty detection across ALL editable fields
  const baseLesson = {
    id: 'lp_1',
    title: 'Conservation of Mass',
    schoolHeader: 'Science Demo High',
    scienceDomain: 'Matter (Chemistry)',
    subjectId: 'sub_chem',
    gradeLevel: 'Grade 8',
    topic: 'Chemical Reactions',
    anchoringPhenomenon: 'Sealed flask mass',
    labSafetyPrecautions: 'Wear goggles',
    commonMisconceptions: 'Gas vanishes',
    objectives: 'Explain mass conservation',
    imsChecklist: ['Flask', 'Balance'],
    ppstStrands: ['1.1', '4.1'],
    sections: { elicit: 'Warm-up question' },
  };
  assert.equal(isLessonDraftDirty({ ...baseLesson }, baseLesson), false, 'Identical lesson draft is clean');

  const fieldMutations = [
    ['title', 'Updated Title'],
    ['schoolHeader', 'New School'],
    ['scienceDomain', 'Force, Motion & Energy (Physics)'],
    ['subjectId', 'sub_phys'],
    ['gradeLevel', 'Grade 9'],
    ['topic', 'Stoichiometry'],
    ['anchoringPhenomenon', 'Candle in jar'],
    ['labSafetyPrecautions', 'Use fume hood'],
    ['commonMisconceptions', 'Atoms are destroyed'],
    ['objectives', 'Balance equations'],
    ['imsChecklist', ['Flask', 'Balance', 'Vinegar']],
    ['ppstStrands', ['1.1', '4.1', '4.5']],
  ];
  for (const [field, value] of fieldMutations) {
    assert.equal(
      isLessonDraftDirty({ ...baseLesson, [field]: value }, baseLesson),
      true,
      `Editing lesson field "${field}" must mark draft dirty`,
    );
  }
  assert.equal(
    isLessonDraftDirty(
      { ...baseLesson },
      baseLesson,
      { sectionEntries: [['elicit', 'Edited elicit prompt']] },
    ),
    true,
    'Editing [data-lp-section] must mark draft dirty',
  );
});

test('sw.js: build-stamp CACHE_NAME, status/content-type/no-store rejection, 5xx fallback & API bypass', async () => {
  const rawSwCode = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  // Simulate Vite precache build stamp injection
  const swCode = rawSwCode.replace("self.__PRECACHE_BUILD = '';", "self.__PRECACHE_BUILD = '2026-12-07T12:00:00.000Z';");
  const listeners = new Map();
  const putCalls = [];
  const openedCacheNames = [];
  const waitUntilPromises = [];
  let nextResponse = null;
  let cachedShellResponse = null;

  const mockCache = {
    async match() {
      return null;
    },
    async put(req, res) {
      putCalls.push({ req: typeof req === 'string' ? req : req.url, status: res.status, contentType: res.headers.get('content-type') });
    },
    async addAll() {},
    async add() {},
  };

  const sandbox = {
    URL,
    Response,
    caches: {
      async open(name) {
        openedCacheNames.push(name);
        return mockCache;
      },
      async match(req) {
        if (req === './index.html') return cachedShellResponse;
        return null;
      },
      async keys() {
        return ['pedagogo-desk-v2-old', 'pedagogo-desk-v2-2026-12-07T12:00:00.000Z'];
      },
      async delete() {
        return true;
      },
    },
    fetch: async () => {
      if (nextResponse instanceof Error) throw nextResponse;
      return nextResponse;
    },
    self: {
      location: { origin: 'https://nest.example' },
      registration: { scope: 'https://nest.example/desk/' },
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };
  vm.runInNewContext(swCode, sandbox);
  const onFetch = listeners.get('fetch');
  assert.equal(typeof onFetch, 'function');

  const dispatch = async (url, mode, { status = 200, contentType = 'application/javascript', cacheControl = '', method = 'GET' } = {}) => {
    nextResponse = {
      status,
      headers: {
        get: (k) => {
          const low = k.toLowerCase();
          if (low === 'content-type') return contentType;
          if (low === 'cache-control') return cacheControl;
          return null;
        },
      },
      clone() {
        return this;
      },
    };
    let responded = null;
    onFetch({
      request: { method, url, mode },
      respondWith(p) {
        responded = p;
      },
      waitUntil(p) {
        waitUntilPromises.push(p);
      },
    });
    if (!responded) return { intercepted: false, response: null };
    const response = await responded;
    await Promise.all(waitUntilPromises.splice(0));
    return { intercepted: true, response };
  };

  // Same-origin API routes, POST requests, and cross-origin URLs must NEVER be intercepted
  for (const bypass of [
    { url: 'https://nest.example/pedagogo/sync/changes', mode: 'cors', method: 'GET' },
    { url: 'https://nest.example/auth/me', mode: 'cors', method: 'GET' },
    { url: 'https://nest.example/desk/index.html', mode: 'same-origin', method: 'POST' },
    { url: 'https://other.example/desk/assets/app.js', mode: 'cors', method: 'GET' },
  ]) {
    const r = await dispatch(bypass.url, bypass.mode, { method: bypass.method });
    assert.equal(r.intercepted, false, `SW must never intercept ${bypass.method} ${bypass.url}`);
  }

  // Non-navigation HTML, uppercase TEXT/HTML, 404, 500, and no-store must NEVER be cached
  await dispatch('https://nest.example/desk/assets/app-abc123.js', 'cors', { status: 200, contentType: 'text/html; charset=utf-8' });
  await dispatch('https://nest.example/desk/assets/app-abc123.js', 'cors', { status: 200, contentType: 'TEXT/HTML' });
  await dispatch('https://nest.example/desk/assets/old.js', 'cors', { status: 404, contentType: 'application/json', cacheControl: 'no-store' });
  await dispatch('https://nest.example/desk/manifest.webmanifest', 'same-origin', { status: 500, contentType: 'application/json' });
  await dispatch('https://nest.example/desk/assets/no-store.js', 'cors', { status: 200, contentType: 'application/javascript', cacheControl: 'no-store' });
  assert.equal(putCalls.length, 0, 'HTML, 404, 500, and no-store responses must never enter cache.put');

  // Genuine JS asset IS cached under the injected build-stamp cache name (NOT -dev)
  await dispatch('https://nest.example/desk/assets/app-abc123.js', 'cors', { status: 200, contentType: 'application/javascript; charset=utf-8' });
  assert.equal(putCalls.length, 1);
  assert.equal(openedCacheNames[0], 'pedagogo-desk-v2-2026-12-07T12:00:00.000Z');

  // Navigation 503 falls back cleanly to cached ./index.html
  cachedShellResponse = { status: 200, body: 'cached-shell' };
  const nav503 = await dispatch('https://nest.example/desk/', 'navigate', { status: 503, contentType: 'text/html' });
  assert.equal(nav503.response, cachedShellResponse, 'Navigation HTTP 503 must fall back to cached shell');

  // Offline SWR miss returns concrete 503 Response (never undefined)
  nextResponse = new Error('network down');
  let swrResp = null;
  onFetch({
    request: { method: 'GET', url: 'https://nest.example/desk/icon.png', mode: 'same-origin' },
    respondWith(p) {
      swrResp = p;
    },
    waitUntil(p) {
      waitUntilPromises.push(p);
    },
  });
  const offlineRes = await swrResp;
  assert.equal(offlineRes.status, 503);
});

test('Round 3 Desk hardening: math-render backtick inside math, disabled Swap affordance, cloud-sync chunking/pagination & outbox protection', async () => {
  // 1. Backtick span inside $$...$$ / $...$ must NOT corrupt sentinel into MB<sub>0</sub>
  const nestedMath = renderRichStudyMarkdown('$$`a` + b$$ and inline $`x` + 1$');
  assert.equal(nestedMath.includes('MB'), false, `Sentinel leaked into HTML: ${nestedMath}`);
  assert.equal(nestedMath.includes('\0'), false);

  // 2. renderTodayView disables exhausted Swap buttons with accessible attributes
  const singleBackupHtml = renderTodayView(
    {
      profile: { displayName: 'Thea', dailyStudyCapMins: 120, quietHoursStart: '22:00' },
      subjects: [{ id: 's1', code: 'BIO', title: 'Biology', colorToken: 'green', scheduleSlots: [], examDates: [] }],
      tasks: [
        { id: 't1', subjectId: 's1', subjectCode: 'BIO', title: 'Task 1', dueAt: new Date(Date.now() + 86400000).toISOString(), estimatedMinutes: 20, completed: false },
        { id: 't2', subjectId: 's1', subjectCode: 'BIO', title: 'Task 2', dueAt: new Date(Date.now() + 86400000).toISOString(), estimatedMinutes: 20, completed: false },
        { id: 't3', subjectId: 's1', subjectCode: 'BIO', title: 'Task 3', dueAt: new Date(Date.now() + 86400000).toISOString(), estimatedMinutes: 20, completed: false },
        { id: 't4', subjectId: 's1', subjectCode: 'BIO', title: 'Task 4', dueAt: new Date(Date.now() + 86400000).toISOString(), estimatedMinutes: 20, completed: false },
      ],
      reviewers: [],
      studyItems: [],
    },
    { swappedSlots: new Map([[0, 'slot_task_t4']]) },
  );
  // Slot 1 & 2 have no unused backup left because t4 is already shown in Slot 0 -> disabled Swap
  assert.match(singleBackupHtml, /data-action="swap-slot" data-slot-idx="1"[^>]*disabled aria-disabled="true"/);

  // 3. chunkOutboxMutations enforces count (<= 25) and byte (<= 200 KB) bounds
  const manyMuts = Array.from({ length: 55 }, (_, i) => ({
    id: `m${i}`,
    clientMutationId: `cm${i}`,
    entityType: 'task',
    entityId: `t${i}`,
    op: 'upsert',
    expectedRevision: 0,
    payload: { id: `t${i}`, title: `T${i}` },
  }));
  assert.deepEqual(
    chunkOutboxMutations(manyMuts).map((b) => b.length),
    [25, 25, 5],
  );

  // 4. PedagogoCloudSync preserves unacknowledged outbox items, paginates >500 pulls, and protects local outbox during pull
  const store = new PedagogoIdbStore();
  await store.init();
  await store.saveSyncMeta({ pairedAt: new Date().toISOString(), lastSeq: 0 });
  await store.saveEntity('tasks', { id: 'tsk_keep', title: 'Unsynced Local Title', estimatedMinutes: 15, completed: false }, { entityType: 'task' });
  await store.saveEntity('tasks', { id: 'tsk_reject', title: 'Forbidden Entity', estimatedMinutes: 15, completed: false }, { entityType: 'task' });

  const pullCursors = [];
  const sync = new PedagogoCloudSync({
    store,
    fetchImpl: async (url, init) => {
      if (url.endsWith('/pedagogo/sync/push')) {
        const body = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              results: body.mutations
                .filter((m) => m.entityId === 'tsk_reject')
                .map((m) => ({
                  clientMutationId: m.clientMutationId,
                  entityType: m.entityType,
                  entityId: m.entityId,
                  status: 'rejected',
                  reason: 'Mutation rejected.',
                })),
            };
          },
        };
      }
      if (url.includes('/pedagogo/sync/changes')) {
        const since = Number(new URL(url, 'https://nest.example').searchParams.get('since'));
        pullCursors.push(since);
        if (since === 0) {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                latestSeq: SYNC_PULL_PAGE_SIZE,
                changes: Array.from({ length: SYNC_PULL_PAGE_SIZE }, (_, idx) => ({
                  seq: idx + 1,
                  entityType: 'task',
                  entityId: idx === 0 ? 'tsk_keep' : `tsk_p1_${idx}`,
                  op: 'upsert',
                  payload: { id: idx === 0 ? 'tsk_keep' : `tsk_p1_${idx}`, title: idx === 0 ? 'Stale Server Text' : `P1 ${idx}`, revision: 1 },
                })),
              };
            },
          };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              latestSeq: SYNC_PULL_PAGE_SIZE + 1,
              changes: [
                {
                  seq: SYNC_PULL_PAGE_SIZE + 1,
                  entityType: 'task',
                  entityId: 'tsk_p2',
                  op: 'upsert',
                  payload: { id: 'tsk_p2', title: 'Page 2 Item', revision: 1 },
                },
              ],
            };
          },
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    },
  });
  sync.accessToken = 'valid-token';
  sync.accessTokenExpiresAtMs = Date.now() + 600_000;

  const syncRes = await sync.syncNow();
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.rejectedCount, 1);
  assert.deepEqual(pullCursors, [0, SYNC_PULL_PAGE_SIZE]);

  const after = await store.loadAll();
  assert.equal(after.outbox.length, 1, 'Unacknowledged outbox mutation must NOT be deleted');
  assert.equal(after.outbox[0].entityId, 'tsk_keep');
  assert.equal(after.tasks.find((t) => t.id === 'tsk_keep')?.title, 'Unsynced Local Title', 'Pull must not overwrite entity with pending outbox entry');
  assert.ok(after.tasks.some((t) => t.id === 'tsk_p2'));
  sync.destroy();
});

test('PedagogoV2App controller behavior: untouched editor receives remote rev-2, dirty editor preserves rev-1 baseRevision, #btn-set-sync reports failure, modal ARIA & print cleanup', async () => {
  // Minimal DOM stub sufficient to exercise PedagogoV2App lifecycle & handlers directly in Node
  const elementsById = new Map();
  const makeEl = (id = '', tagName = 'DIV') => {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    const el = {
      id,
      tagName,
      value: '',
      hidden: id === 'modal-root',
      innerHTML: '',
      textContent: '',
      children: [],
      dataset: {},
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      remove() {},
      contains: () => false,
      focus() {},
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type) || [];
        listeners.set(
          type,
          list.filter((f) => f !== fn),
        );
      },
      dispatch(type, evt = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn(evt);
      },
      querySelector(sel) {
        if (sel === '.modal-panel') return el._panel || null;
        if (sel === 'h1, h2, h3') return el._heading || null;
        if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll: () => [],
    };
    if (id) elementsById.set(id, el);
    return el;
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;

  const rootEl = makeEl('pedagogo-v2-root');
  const modalRoot = makeEl('modal-root');
  const toastRoot = makeEl('toast-root');
  const titleInput = makeEl('studio-rev-title', 'INPUT');
  const mdInput = makeEl('studio-rev-markdown', 'TEXTAREA');
  const subjInput = makeEl('studio-rev-subject', 'SELECT');
  const printBtn = makeEl('btn-print-lab-now', 'BUTTON');
  const setSyncBtn = makeEl('btn-set-sync', 'BUTTON');
  const panelEl = makeEl('', 'DIV');
  panelEl._heading = makeEl('', 'H2');
  modalRoot._panel = panelEl;

  const winListeners = new Map();
  let printShouldThrow = false;
  let printCalls = 0;

  globalThis.document = {
    activeElement: null,
    documentElement: makeEl('html', 'HTML'),
    body: makeEl('body', 'BODY'),
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeEl('', tag.toUpperCase()),
  };
  globalThis.window = {
    addEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      winListeners.set(
        type,
        list.filter((f) => f !== fn),
      );
    },
    dispatch(type, evt = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) fn(evt);
    },
    scrollTo() {},
    print() {
      printCalls++;
      if (printShouldThrow) throw new Error('print blocked');
    },
    matchMedia: () => ({ matches: false }),
  };
  globalThis.location = { protocol: 'http:' };

  try {
    const store = new PedagogoIdbStore();
    await store.init();
    await store.saveEntity('profile', { id: 'current', onboardingCompleted: true }, { queueSync: false });
    await store.saveEntity(
      'reviewers',
      { id: 'rev_1', subjectId: '', title: 'Cell Cycle v1', contentMarkdown: 'Original text', revision: 1 },
      { queueSync: false },
    );

    let nextSyncResult = { ok: true };
    const fakeSync = {
      accessToken: 'tok',
      async syncNow() {
        return nextSyncResult;
      },
      setStatus() {},
      destroy() {},
    };

    const app = await bootPedagogoApp({ store, sync: fakeSync, skipInitialSync: true });
    app.activeView = 'studio';
    app.ctx.activeReviewerId = 'rev_1';
    app.ctx.activeReviewerBaseRevision = 1;
    titleInput.value = 'Cell Cycle v1';
    mdInput.value = 'Original text';
    subjInput.value = '';

    // 1. Remote rev-2 arrives while student has rev-1 open UNTOUCHED -> must NOT mark dirty; advances baseRevision to 2
    await store.saveEntity(
      'reviewers',
      { id: 'rev_1', subjectId: '', title: 'Cell Cycle v2 (From Phone)', contentMarkdown: 'Remote update', revision: 2 },
      { queueSync: false },
    );
    await app.refreshStateFromBackgroundSync();
    assert.equal(app.ctx.studioDraft, null, 'Untouched open editor must NOT be falsely captured as dirty');
    assert.equal(app.ctx.activeReviewerBaseRevision, 2, 'Untouched open editor must advance baseRevision to pulled rev 2');

    // 2. Now student edits title locally (rev 2 baseline), rev 3 pulls remotely -> draft kept with baseRevision 2 & Save sends expectedRevision: 2
    titleInput.value = 'Cell Cycle v2 Local Draft';
    mdInput.value = 'Remote update';
    await store.saveEntity(
      'reviewers',
      { id: 'rev_1', subjectId: '', title: 'Cell Cycle v3 (Phone)', contentMarkdown: 'Phone v3', revision: 3 },
      { queueSync: false },
    );
    await app.refreshStateFromBackgroundSync();
    assert.ok(app.ctx.studioDraft, 'Dirty editor must be preserved in studioDraft');
    assert.equal(app.ctx.studioDraft.baseRevision, 2);
    await app.saveActiveReviewer();
    const outboxAfterSave = await store.getOutbox();
    const revMut = outboxAfterSave.find((m) => m.entityType === 'reviewer' && m.entityId === 'rev_1');
    assert.equal(revMut.expectedRevision, 2, 'Saving dirty draft after background pull must send original baseRevision 2');

    // 3. Settings #btn-set-sync reports offline toast (NOT 'Sync complete.') when syncNow() fails
    nextSyncResult = { ok: false, offline: true };
    const toasts = [];
    app.toast = (msg) => toasts.push(msg);
    app.openSettingsModal();
    assert.equal(modalRoot.getAttribute('aria-labelledby'), 'modal-panel-title', 'openModal must set aria-labelledby');
    await setSyncBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(toasts.includes('Sync complete.'), false, 'Failed Settings Sync must never toast Sync complete.');
    assert.ok(toasts.some((m) => /Offline/i.test(m)));

    // 4. openLabReportPrintModal cleans up printing-modal even when window.print() throws
    printShouldThrow = true;
    app.openLabReportPrintModal({ id: 't1', title: 'Titration Lab', labReport: { objective: 'Find molarity' } });
    printBtn.dispatch('click');
    assert.equal(printCalls, 1);
    assert.equal(globalThis.document.body.classList.contains('printing-modal'), false, 'Throw in window.print() must immediately remove printing-modal');
    app.closeModal();
    app.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
  }
});

test('cloud-sync: _request 401 refreshes and retries even when cached JWT still has >60s TTL', async () => {
  const store = new PedagogoIdbStore();
  await store.init();

  let refreshCalls = 0;
  let revokedCalls = 0;
  const authHeaders = [];
  const sync = new PedagogoCloudSync({
    store,
    onRevoked: () => {
      revokedCalls += 1;
    },
    fetchImpl: async (url, init) => {
      if (url.endsWith('/pedagogo/auth/refresh')) {
        refreshCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            accessToken: 'fresh-jwt-2',
            accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
          }),
        };
      }
      if (url.includes('/pedagogo/sync/changes')) {
        const auth = init.headers?.Authorization || '';
        authHeaders.push(auth);
        if (auth === 'Bearer stale-jwt-1') {
          return { ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) };
        }
        if (auth === 'Bearer fresh-jwt-2') {
          return { ok: true, status: 200, json: async () => ({ latestSeq: 4, changes: [] }) };
        }
      }
      return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
    },
  });

  try {
    sync.accessToken = 'stale-jwt-1';
    sync.accessTokenExpiresAtMs = Date.now() + 10 * 60_000; // >60s TTL remaining

    const data = await sync._request('/pedagogo/sync/changes?since=0', { method: 'GET' });
    assert.equal(refreshCalls, 1, '401 must clear rejected JWT and call /pedagogo/auth/refresh');
    assert.deepEqual(authHeaders, ['Bearer stale-jwt-1', 'Bearer fresh-jwt-2']);
    assert.equal(data.latestSeq, 4);
    assert.equal(sync.accessToken, 'fresh-jwt-2');
    assert.equal(revokedCalls, 0, 'Successful refresh+retry must not trigger revocation/wipe');
  } finally {
    sync.destroy();
  }
});

test('PedagogoV2App: focused untouched rev-1 editor skips render and keeps activeReviewerBaseRevision === 1 on background sync', async () => {
  const elementsById = new Map();
  const makeEl = (id = '', tagName = 'DIV') => {
    const el = {
      id,
      tagName,
      value: '',
      hidden: id === 'modal-root',
      innerHTML: '',
      textContent: '',
      children: [],
      dataset: {},
      classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
      removeAttribute() {},
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      remove() {},
      contains: () => false,
      focus() {},
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    if (id) elementsById.set(id, el);
    return el;
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;

  const rootEl = makeEl('pedagogo-v2-root');
  makeEl('modal-root');
  makeEl('toast-root');
  const titleInput = makeEl('studio-rev-title', 'INPUT');
  const mdInput = makeEl('studio-rev-markdown', 'TEXTAREA');
  const subjInput = makeEl('studio-rev-subject', 'SELECT');
  rootEl.contains = (node) => node === titleInput || node === mdInput || node === subjInput;

  globalThis.document = {
    activeElement: null,
    documentElement: makeEl('html', 'HTML'),
    body: makeEl('body', 'BODY'),
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeEl('', tag.toUpperCase()),
  };
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    scrollTo() {},
    matchMedia: () => ({ matches: false }),
  };
  globalThis.location = { protocol: 'http:' };

  let app = null;
  try {
    const store = new PedagogoIdbStore();
    await store.init();
    await store.saveEntity('profile', { id: 'current', onboardingCompleted: true }, { queueSync: false });
    await store.saveEntity(
      'reviewers',
      { id: 'rev_1', subjectId: '', title: 'Cell Cycle v1', contentMarkdown: 'Original text', revision: 1 },
      { queueSync: false },
    );

    const fakeSync = {
      accessToken: 'tok',
      async syncNow() {
        return { ok: true };
      },
      setStatus() {},
      destroy() {},
    };

    app = await bootPedagogoApp({ store, sync: fakeSync, skipInitialSync: true });
    app.activeView = 'studio';
    app.ctx.activeReviewerId = 'rev_1';
    app.ctx.activeReviewerBaseRevision = 1;
    app.ctx.studioDraft = null;
    titleInput.value = 'Cell Cycle v1';
    mdInput.value = 'Original text';
    subjInput.value = '';
    globalThis.document.activeElement = titleInput;
    assert.equal(app.isEditingForm(), true);

    let renderCalls = 0;
    const origRender = app.render.bind(app);
    app.render = (...args) => {
      renderCalls += 1;
      return origRender(...args);
    };

    await store.saveEntity(
      'reviewers',
      { id: 'rev_1', subjectId: '', title: 'Cell Cycle v2 (Remote)', contentMarkdown: 'Remote update', revision: 2 },
      { queueSync: false },
    );
    await app.refreshStateFromBackgroundSync();

    assert.equal(renderCalls, 0, 'Focused editor must skip render() during background sync');
    assert.equal(app.ctx.studioDraft, null, 'Untouched editor must not be marked dirty');
    assert.equal(
      app.ctx.activeReviewerBaseRevision,
      1,
      'Focused untouched rev-1 editor must keep activeReviewerBaseRevision === 1 when render() is skipped',
    );
  } finally {
    app?.destroy();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
  }
});

test('idb-store: restoreSnapshot clears stale outbox and rejects non-object profile', async () => {
  const store = new PedagogoIdbStore();
  await store.init();
  await store.saveEntity('subjects', { id: 'sub_1', code: 'BIO 101', title: 'Biology' }, { entityType: 'subject' });

  const snap = await store.exportSnapshot();
  await store.saveEntity('tasks', { id: 'tsk_stale', title: 'Unsynced stale task', completed: false }, { entityType: 'task' });
  assert.equal((await store.getOutbox()).length, 2, 'Pre-restore outbox should hold pending mutations');

  await assert.rejects(() => store.restoreSnapshot({ ...snap, profile: 'not-an-object' }), /profile/i);
  await assert.rejects(() => store.restoreSnapshot({ ...snap, profile: ['array-profile'] }), /profile/i);
  assert.equal((await store.getOutbox()).length, 2, 'Rejected restore must not clear existing data or outbox');

  const restored = await store.restoreSnapshot(snap);
  assert.equal(restored.outbox.length, 0, 'Successful restoreSnapshot must clear stale outbox entries');
  assert.equal(restored.subjects.length, 1);
  assert.equal(restored.tasks.length, 0);
});

test('gate-policy: getDeskCapabilities separates Violet (main) vs Green (helper)', () => {
  const mainCaps = getDeskCapabilities('main');
  assert.equal(mainCaps.isMain, true);
  assert.equal(mainCaps.isHelper, false);
  assert.equal(mainCaps.canEditProfile, true);
  assert.equal(mainCaps.canShowOnboarding, true);
  assert.equal(mainCaps.canToggleLightDay, true);
  assert.equal(mainCaps.canUpdateLastResume, true);
  assert.equal(mainCaps.canManageBackup, true);
  assert.equal(mainCaps.canRateStudyItems, true);
  assert.equal(mainCaps.canEditStudyContent, true);
  assert.equal(mainCaps.canSendCheer, false);

  const helperCaps = getDeskCapabilities('helper');
  assert.equal(helperCaps.isMain, false);
  assert.equal(helperCaps.isHelper, true);
  assert.equal(helperCaps.canEditProfile, false);
  assert.equal(helperCaps.canShowOnboarding, false);
  assert.equal(helperCaps.canToggleLightDay, false);
  assert.equal(helperCaps.canUpdateLastResume, false);
  assert.equal(helperCaps.canManageBackup, false);
  assert.equal(helperCaps.canRateStudyItems, false);
  assert.equal(helperCaps.canEditStudyContent, true);
  assert.equal(helperCaps.canSendCheer, true);
});

test('cloud-sync: protocolVersion 2 push binding, firstSkippedSeq retention, older-revision guard, and helper profile===null reconciliation', async () => {
  const store = new PedagogoIdbStore();
  await store.init();

  let pushBodies = [];
  let logoutBodies = [];
  let pullPage = 0;

  const mockFetch = async (url, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : null;
    if (url.endsWith('/pedagogo/auth/pair/exchange')) {
      return new Response(
        JSON.stringify({
          role: 'helper',
          identityKey: 'green',
          actorUserId: 'user-green',
          actorLabel: 'Green',
          workspaceOwnerUserId: 'user-violet',
          workspaceOwnerLabel: 'Violet',
          webSessionId: 'ws-green-1',
          accessToken: 'tok-green-1',
          accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/pedagogo/sync/push')) {
      pushBodies.push(body);
      return new Response(
        JSON.stringify({
          results: body.mutations.map((m) => ({
            clientMutationId: m.clientMutationId,
            entityType: m.entityType,
            entityId: m.entityId,
            status: m.entityType === 'profile' ? 'rejected' : 'applied',
            reason: m.entityType === 'profile' ? 'forbidden_helper_action' : undefined,
          })),
        }),
        { status: 200 },
      );
    }
    if (url.includes('/pedagogo/sync/changes')) {
      pullPage += 1;
      if (pullPage === 1) {
        return new Response(
          JSON.stringify({
            role: 'helper',
            identityKey: 'green',
            actorUserId: 'user-green',
            actorLabel: 'Green',
            workspaceOwnerUserId: 'user-violet',
            workspaceOwnerLabel: 'Violet',
            latestSeq: 505,
            profile: null,
            cheerNote: { id: 'c1', authorUserId: 'user-green', recipientUserId: 'user-violet', message: 'Kaya!', updatedAt: new Date().toISOString() },
            changes: Array.from({ length: SYNC_PULL_PAGE_SIZE }, (_, idx) => {
              const seq = idx + 1;
              return {
                seq,
                entityType: seq === 10 ? 'task' : seq === 11 ? 'profile' : 'subject',
                entityId: seq === 10 ? 'tsk_pending' : seq === 11 ? 'current' : `sub_${seq}`,
                op: 'upsert',
                payload:
                  seq === 10
                    ? { id: 'tsk_pending', title: 'Stale server task', completed: false, revision: 1 }
                    : seq === 11
                      ? { id: 'current', displayName: 'Historical Delta Should Be Ignored', revision: 9 }
                      : { id: `sub_${seq}`, code: `SCI ${seq}`, title: 'Science', colorToken: 'green', scheduleSlots: [], examDates: [], revision: 1 },
                updatedAt: new Date().toISOString(),
              };
            }),
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          role: 'helper',
          identityKey: 'green',
          actorUserId: 'user-green',
          actorLabel: 'Green',
          workspaceOwnerUserId: 'user-violet',
          workspaceOwnerLabel: 'Violet',
          latestSeq: 505,
          profile: null,
          changes: [
            {
              seq: 505,
              entityType: 'subject',
              entityId: 'sub_999',
              op: 'upsert',
              payload: { id: 'sub_999', code: 'NEW', title: 'Should Not Clobber Revision 5', colorToken: 'green', scheduleSlots: [], examDates: [], revision: 2 },
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/pedagogo/auth/logout')) {
      logoutBodies.push(body);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  // Seed dirty profile & higher-revision local subject after pairing; also pre-pair cleanly on empty outbox
  const sync = new PedagogoCloudSync({ store, fetchImpl: mockFetch });
  await sync.pairWithCode('ABC123', 'Phone Chrome');
  pullPage = 0;

  // Now put local edits directly: dirty helper profile + newer local revision on sub_999 + pending outbox for tsk_pending
  await store.saveEntity('profile', { id: 'current', displayName: 'Dirty Helper Name' }, { queueSync: false });
  await store.saveEntity(
    'subjects',
    { id: 'sub_999', code: 'LOCAL5', title: 'Newer Local Rev 5', colorToken: 'green', scheduleSlots: [], examDates: [], revision: 5 },
    { queueSync: false },
  );
  await store.saveEntity(
    'tasks',
    { id: 'tsk_pending', title: 'Local pending task', completed: false, revision: 2 },
    { entityType: 'task' },
  );

  // Add a pending task that won't be acknowledged yet by simulating custom push during sync
  // Wait: verify normal push envelope first, then test skipped seq directly via applyServerChanges + pull
  const syncRes = await sync.syncNow();
  assert.equal(syncRes.ok, true);
  assert.equal(pushBodies[0].protocolVersion, 2);
  assert.equal(pushBodies[0].actorUserId, 'user-green');
  assert.equal(pushBodies[0].workspaceOwnerUserId, 'user-violet');

  const after = await store.loadAll();
  // profile === null for helper resets dirty helper profile to clean default (plus cheerNote), ignoring historical profile delta seq 11
  assert.equal(after.profile.displayName, '');
  // sub_999 stayed revision 5 (not clobbered by seq 505 rev 2)
  const s999 = after.subjects.find((s) => s.id === 'sub_999');
  assert.equal(s999.title, 'Newer Local Rev 5');
  assert.equal(s999.revision, 5);

  // Verify firstSkippedSeq watermark retention when tsk_pending remains in outbox during pull
  await store.saveEntity('tasks', { id: 'tsk_pending', title: 'Still pending', completed: true }, { entityType: 'task' });
  pullPage = 0;
  // Reset lastSeq to 0 and skip push by hooking _request once for push to leave tsk_pending pending
  await store.saveSyncMeta({ lastSeq: 0 });
  const origReq = sync._request.bind(sync);
  sync._request = async (path, opts) => {
    if (path === '/pedagogo/sync/push') {
      return { results: [] }; // server acks nothing -> tsk_pending stays in outbox
    }
    return origReq(path, opts);
  };
  await sync.syncNow();
  const metaAfterSkip = await store.getSyncMeta();
  assert.equal(metaAfterSkip.lastSeq, 9, 'lastSeq must stop at firstSkippedSeq - 1 (seq 10 skipped -> lastSeq 9)');

  // Logout sends expectedSessionId
  await sync.disconnect();
  assert.equal(logoutBodies[0]?.expectedSessionId, 'ws-green-1');
});

test('cloud-sync: legacy unbound outbox hold, account switch reset, and 401 retry fencing', async () => {
  const store = new PedagogoIdbStore();
  await store.init();
  // Seed unbound pre-cutover subject + outbox (actorUserId is null)
  await store.saveEntity(
    'subjects',
    { id: 'sub_old', code: 'OLD 101', title: 'Pre-upgrade local item', colorToken: 'green', scheduleSlots: [], examDates: [] },
    { entityType: 'subject' },
  );

  let holdTriggered = null;
  let pushCount = 0;
  let nextActor = 'user-violet';

  const mockFetch = async (url, opts) => {
    if (url.endsWith('/pedagogo/auth/pair/exchange')) {
      return new Response(
        JSON.stringify({
          role: nextActor === 'user-green' ? 'helper' : 'main',
          identityKey: nextActor === 'user-green' ? 'green' : 'violet',
          actorUserId: nextActor,
          actorLabel: nextActor === 'user-green' ? 'Green' : 'Violet',
          workspaceOwnerUserId: 'user-violet',
          workspaceOwnerLabel: 'Violet',
          webSessionId: `ws-${nextActor}`,
          accessToken: `tok-${nextActor}`,
          accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/pedagogo/sync/push')) {
      pushCount += 1;
      const body = JSON.parse(opts.body);
      return new Response(
        JSON.stringify({
          results: body.mutations.map((m) => ({ clientMutationId: m.clientMutationId, entityType: m.entityType, entityId: m.entityId, status: 'applied' })),
        }),
        { status: 200 },
      );
    }
    if (url.includes('/pedagogo/sync/changes')) {
      return new Response(JSON.stringify({ latestSeq: 2, profile: null, changes: [] }), { status: 200 });
    }
    if (url.endsWith('/pedagogo/partner/cheer')) {
      const body = JSON.parse(opts.body);
      return new Response(
        JSON.stringify({ id: 'c_1', authorUserId: 'user-green', recipientUserId: 'user-violet', message: body.message, updatedAt: new Date().toISOString() }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const sync = new PedagogoCloudSync({
    store,
    fetchImpl: mockFetch,
    onLegacyOutboxHold: (info) => {
      holdTriggered = info;
    },
  });

  await sync.pairWithCode('VLT123', 'Desktop');
  assert.equal(sync.legacyOutboxHold, true);
  assert.equal(holdTriggered?.pendingCount, 1);
  assert.equal(pushCount, 0, 'Unbound legacy outbox must block push until user reviews');

  // User clears legacy queue & syncs
  const clearRes = await sync.clearLegacyOutboxAndSync();
  assert.equal(clearRes.ok, true);
  assert.equal(sync.legacyOutboxHold, false);
  assert.equal((await store.loadAll()).subjects.length, 0);

  // Switch account to Green on shared browser -> resets workspace cache cleanly
  await store.saveEntity(
    'subjects',
    { id: 'sub_violet', code: 'VLT 202', title: 'Violet Only Cache', colorToken: 'green', scheduleSlots: [], examDates: [] },
    { queueSync: false },
  );
  nextActor = 'user-green';
  await sync.pairWithCode('GRN123', 'Shared Browser');
  const switchedState = await store.loadAll();
  assert.equal(switchedState.subjects.length, 0, 'Account switch must reset cached workspace entities');
  assert.equal(switchedState.syncMeta.actorUserId, 'user-green');

  // Empty Cheer Note rejects client-side before hitting PUT /partner/cheer (which requires 1..280 chars)
  await assert.rejects(() => sync.sendCheerNote('   '), /1 to 280 characters/i);

  // Helper sendCheerNote parses bare PedagogoCheerNoteDto and updates sync_meta.cheerNote without creating any profile outbox mutation
  await sync.sendCheerNote('Go Violet!');
  const afterCheer = await store.loadAll();
  assert.equal(afterCheer.syncMeta.cheerNote?.message, 'Go Violet!');
  assert.equal(afterCheer.outbox.some((m) => m.entityType === 'profile'), false);

  // 401 retry fencing: switching sessionGeneration during 401 refresh must NOT replay stale request body
  let retryCalls = 0;
  const fencedSync = new PedagogoCloudSync({
    store,
    fetchImpl: async (url) => {
      if (url.endsWith('/pedagogo/sync/push')) {
        retryCalls += 1;
        fencedSync.sessionGeneration += 1; // simulate mid-flight account switch before 401 refresh finishes
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      }
      if (url.endsWith('/pedagogo/auth/refresh')) {
        return new Response(JSON.stringify({ accessToken: 'new-tok-other', accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString() }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    },
  });
  fencedSync.accessToken = 'stale-tok';
  fencedSync.accessTokenExpiresAtMs = Date.now() + 600_000;
  await assert.rejects(
    () => fencedSync._request('/pedagogo/sync/push', { method: 'POST', body: { mutations: [] } }),
    /Session changed/i,
  );
  assert.equal(retryCalls, 1, '401 must never replay request after sessionGeneration changes');
});

test('document-parser: rejects files over 25 MB before reading into memory', async () => {
  let arrayBufferCalled = false;
  const fakeLargePdf = {
    name: 'huge-lecture.pdf',
    size: MAX_DOCUMENT_BYTES + 1024,
    async arrayBuffer() {
      arrayBufferCalled = true;
      return new ArrayBuffer(16);
    },
  };
  await assert.rejects(() => DocumentParser.parseFile(fakeLargePdf), /larger than 25 MB/i);
  assert.equal(arrayBufferCalled, false, 'Oversized file check must run before calling file.arrayBuffer()');
});

test('cloud-sync: BroadcastChannel cross-account token_refreshed fences session and notifies onDisconnected', async () => {
  const prevBC = globalThis.BroadcastChannel;
  const instances = [];
  class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      instances.push(this);
    }
    postMessage(msg) {
      for (const peer of instances) {
        if (peer !== this && peer.name === this.name && typeof peer.onmessage === 'function') {
          peer.onmessage({ data: msg });
        }
      }
    }
    close() {}
  }
  globalThis.BroadcastChannel = FakeBroadcastChannel;
  try {
    const store = new PedagogoIdbStore();
    await store.init();
    let disconnectReason = null;
    const sync = new PedagogoCloudSync({
      store,
      onDisconnected: (reason) => {
        disconnectReason = reason || 'locked';
      },
    });
    sync.identity = {
      role: 'main',
      identityKey: 'violet',
      actorUserId: 'user-violet',
      actorLabel: 'Violet',
      workspaceOwnerUserId: 'user-violet',
      workspaceOwnerLabel: 'Violet',
    };
    sync.accessToken = 'violet-tok';
    sync.accessTokenExpiresAtMs = Date.now() + 900_000;
    const genBefore = sync.sessionGeneration;

    const peerChannel = new FakeBroadcastChannel('pedagogo-desk-auth');
    peerChannel.postMessage({
      type: 'token_refreshed',
      accessToken: 'green-tok',
      accessTokenExpiresAtMs: Date.now() + 900_000,
      actorUserId: 'user-green',
      workspaceOwnerUserId: 'user-violet',
    });

    assert.equal(disconnectReason, 'account_switched');
    assert.equal(sync.accessToken, null);
    assert.equal(sync.identity, null);
    assert.ok(sync.sessionGeneration > genBefore);
    sync.destroy();
  } finally {
    globalThis.BroadcastChannel = prevBC;
  }
});

test('PedagogoV2App helper mode: enforces capabilities, suppresses onboarding, keeps theme local, and sends cheer without full re-render', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;

  const elementsById = new Map();
  const makeEl = (id = '', tagName = 'DIV') => {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    const el = {
      id,
      tagName,
      value: '',
      hidden: id === 'modal-root',
      disabled: false,
      innerHTML: '',
      textContent: '',
      children: [],
      dataset: {},
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          if (force === true) classes.add(c);
          else if (force === false) classes.delete(c);
          else if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        },
        contains: (c) => classes.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      remove() {},
      contains: () => false,
      focus() {},
      addEventListener(type, fn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener() {},
      dispatch(type, evt = { preventDefault() {} }) {
        for (const fn of [...(listeners.get(type) || [])]) fn(evt);
      },
      querySelector(sel) {
        if (sel === '.modal-panel') return el._panel || null;
        if (sel === 'h1, h2, h3') return el._heading || null;
        if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll: () => [],
    };
    if (id) elementsById.set(id, el);
    return el;
  };

  const rootEl = makeEl('pedagogo-v2-root');
  const modalRoot = makeEl('modal-root');
  makeEl('toast-root');
  const cheerForm = makeEl('form-cheer-note', 'FORM');
  const cheerInput = makeEl('cheer-note-input', 'TEXTAREA');
  cheerInput.value = 'Proud of you today!';
  const cheerBtn = makeEl('btn-send-cheer', 'BUTTON');
  const sidebarEl = makeEl('desk-sidebar', 'ASIDE');
  const backdropEl = makeEl('desk-sidebar-backdrop', 'DIV');
  const panelEl = makeEl('', 'DIV');
  panelEl._heading = makeEl('', 'H2');
  modalRoot._panel = panelEl;

  globalThis.document = {
    activeElement: null,
    documentElement: makeEl('html', 'HTML'),
    body: makeEl('body', 'BODY'),
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: () => null,
    createElement: (tag) => makeEl('', tag),
  };
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
  };
  globalThis.location = { protocol: 'https:', reload() {} };

  let app = null;
  try {
    const store = new PedagogoIdbStore();
    await store.init();
    await store.saveSyncMeta({
      pairedAt: new Date().toISOString(),
      role: 'helper',
      identityKey: 'green',
      actorUserId: 'user-green',
      actorLabel: 'Green',
      workspaceOwnerUserId: 'user-violet',
      workspaceOwnerLabel: 'Violet',
    });
    await store.saveEntity(
      'study_items',
      { id: 'si_1', subjectId: null, itemType: 'formula', prompt: 'F=ma', answer: 'Newton 2', confidence: 'new', leitnerBox: 1 },
      { queueSync: false },
    );

    let cheerRequests = 0;
    const sync = new PedagogoCloudSync({
      store,
      fetchImpl: async (url, opts) => {
        if (url.endsWith('/pedagogo/partner/cheer') && opts.method === 'PUT') {
          cheerRequests += 1;
          const body = JSON.parse(opts.body);
          return new Response(
            JSON.stringify({
              id: 'ch_1',
              authorUserId: 'user-green',
              recipientUserId: 'user-violet',
              message: body.message,
              updatedAt: new Date().toISOString(),
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    sync.accessToken = 'tok-helper';
    sync.accessTokenExpiresAtMs = Date.now() + 900_000;

    app = await bootPedagogoApp({ store, sync, initialMode: 'offline', skipInitialSync: true });

    // Onboarding must remain suppressed for helper even when profile.onboardingCompleted === false
    assert.equal(modalRoot.hidden, true, 'Helper boot must not auto-open onboarding');
    assert.ok(rootEl.innerHTML.includes('Green · Helper'), 'Topbar renders Green · Helper pill');
    assert.ok(rootEl.innerHTML.includes('form-cheer-note'), 'Helper Today view renders Cheer Note composer');
    assert.equal(rootEl.innerHTML.includes('data-action="toggle-light-day"'), false, 'Helper Today hides Light Day toggle');

    // Handler guards block Light Day & mastery ratings
    await app.handleAction('toggle-light-day', {});
    await app.handleAction('rate-item', { itemId: 'si_1', rating: 'solid' });
    await app.updateLastResume({ view: 'studio', title: 'Should not write' });
    assert.equal((await store.getOutbox()).length, 0, 'Guarded actions must not enqueue outbox writes');

    // Toggle sidebar operates directly on DOM classes without calling app.render()
    let renders = 0;
    const origRender = app.render.bind(app);
    app.render = () => {
      renders += 1;
      return origRender();
    };
    await app.handleAction('toggle-sidebar', {});
    assert.equal(renders, 0, 'Sidebar drawer toggle must not re-render #pedagogo-v2-root');
    assert.equal(sidebarEl.classList.contains('open'), true);
    assert.equal(backdropEl.classList.contains('open'), true);

    // Toggle theme updates syncMeta.localThemeMode without queueing profile outbox
    await app.handleAction('toggle-theme', {});
    assert.equal((await store.getSyncMeta()).localThemeMode, 'dark');
    assert.equal((await store.getOutbox()).length, 0);

    // Submitting inline Cheer Note uses PUT /partner/cheer without full render or profile outbox
    cheerForm.dispatch('submit', { preventDefault() {} });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(cheerRequests, 1);
    assert.equal(renders, 0, 'Cheer note send must not trigger full shell re-render');
    assert.equal((await store.getOutbox()).length, 0, 'Cheer note must not enqueue profile mutation');
    assert.equal((await store.getSyncMeta()).cheerNote?.message, 'Proud of you today!');
    void cheerBtn;
  } finally {
    app?.destroy();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
  }
});
