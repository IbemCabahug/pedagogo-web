/**
 * Pedagogo Desk V2: IndexedDB Offline-First Persistence (`pedagogo_desk_v2`)
 *
 * Replaces localStorage (5 MB limit & PW-BUG-01) with normalized IndexedDB object stores
 * plus a clean in-memory adapter for deterministic Node tests and one-time non-destructive
 * migration of valid legacy localStorage records.
 */

const DB_NAME = 'pedagogo_desk_v2';
const DB_VERSION = 1;
const STORE_NAMES = [
  'profile',
  'subjects',
  'reviewers',
  'study_items',
  'lesson_plans',
  'tasks',
  'outbox',
  'sync_meta',
];

export const SUBJECT_COLOR_PALETTE = [
  { id: 'green', label: 'Forest Green', hex: '#15803D', soft: '#DCFCE7', ink: '#14532D' },
  { id: 'teal', label: 'Teal', hex: '#0F766E', soft: '#CCFBF1', ink: '#115E59' },
  { id: 'indigo', label: 'Indigo', hex: '#4338CA', soft: '#E0E7FF', ink: '#312E81' },
  { id: 'violet', label: 'Violet', hex: '#7C3AED', soft: '#EDE9FE', ink: '#4C1D95' },
  { id: 'amber', label: 'Amber', hex: '#B45309', soft: '#FEF3C7', ink: '#78350F' },
  { id: 'rose', label: 'Rose', hex: '#BE123C', soft: '#FFE4E6', ink: '#881337' },
];

export function createId(prefix = 'id') {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultProfile() {
  return {
    id: 'current',
    displayName: '',
    careerStage: 'student', // 'student' | 'pre_service' | 'teacher'
    degreeTrack: 'BSED_SCIENCE',
    semesterLabel: 'Current Semester',
    semesterGoal: 'BSEd Science · Future Science Educator',
    schoolDefault: '',
    dailyStudyCapMins: 120,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    // IMP-01 explicit consent correction: NEVER enabled without explicit user consent
    shareScheduleWithPartner: false,
    scheduleShareConsentedAt: null,
    themeMode: 'auto', // 'auto' | 'light' | 'dark'
    onboardingCompleted: false,
    lightDayDate: null,
    lastResume: null,
    cheerNote: null,
    revision: 1,
    updatedAt: new Date().toISOString(),
  };
}

class MemoryDriver {
  constructor() {
    this.tables = new Map(STORE_NAMES.map((s) => [s, new Map()]));
  }
  async getAll(store) {
    return Array.from(this.tables.get(store).values()).map((v) => structuredClone(v));
  }
  async get(store, id) {
    const val = this.tables.get(store).get(id);
    return val ? structuredClone(val) : null;
  }
  async put(store, record) {
    this.tables.get(store).set(record.id, structuredClone(record));
    return record;
  }
  async delete(store, id) {
    this.tables.get(store).delete(id);
  }
  async clear(store) {
    this.tables.get(store).clear();
  }
}

class IndexedDbDriver {
  constructor() {
    this.dbPromise = null;
  }

  open() {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const name of STORE_NAMES) {
            if (!db.objectStoreNames.contains(name)) {
              db.createObjectStore(name, { keyPath: 'id' });
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
      });
    }
    return this.dbPromise;
  }

  async run(store, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const os = tx.objectStore(store);
      let out;
      try {
        const req = fn(os);
        if (req && typeof req === 'object' && 'onsuccess' in req) {
          req.onsuccess = () => {
            out = req.result;
          };
          req.onerror = () => reject(req.error);
        }
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error || new Error(`IndexedDB ${store} error`));
      tx.onabort = () => reject(tx.error || new Error(`IndexedDB ${store} aborted`));
    });
  }

  async getAll(store) {
    return (await this.run(store, 'readonly', (os) => os.getAll())) || [];
  }
  async get(store, id) {
    return (await this.run(store, 'readonly', (os) => os.get(id))) || null;
  }
  async put(store, record) {
    await this.run(store, 'readwrite', (os) => os.put(record));
    return record;
  }
  async delete(store, id) {
    await this.run(store, 'readwrite', (os) => os.delete(id));
  }
  async clear(store) {
    await this.run(store, 'readwrite', (os) => os.clear());
  }
}

export class PedagogoIdbStore {
  constructor(driver = null) {
    this.driver =
      driver ||
      (typeof indexedDB !== 'undefined' ? new IndexedDbDriver() : new MemoryDriver());
  }

  async init() {
    let profile = await this.driver.get('profile', 'current');
    if (!profile) {
      profile = createDefaultProfile();
      await this.driver.put('profile', profile);
      await this.migrateLegacyLocalStorageIfPresent();
    }
    const meta = await this.driver.get('sync_meta', 'state');
    if (!meta) {
      await this.driver.put('sync_meta', {
        id: 'state',
        lastSeq: 0,
        lastSyncedAt: null,
        pairedAt: null,
        pairedLabel: null,
        lastVerifiedAt: null,
        offlineGraceUntil: null,
        lastBackupAt: null,
      });
    }
    return this.loadAll();
  }

  /**
   * Non-destructive one-time migration of valid user-created legacy localStorage items
   * (skipping legacy mock Mabolo NHS / ENG 8 demo seeds).
   */
  async migrateLegacyLocalStorageIfPresent() {
    if (typeof localStorage === 'undefined') return;
    try {
      const migrated = await this.driver.get('sync_meta', 'legacy_migrated');
      if (migrated) return;

      const rawTasks = localStorage.getItem('pedagogo_tasks');
      if (rawTasks) {
        const legacyTasks = JSON.parse(rawTasks);
        if (Array.isArray(legacyTasks)) {
          for (const t of legacyTasks) {
            if (!t || !t.title || /Mabolo/i.test(String(t.title))) continue;
            await this.driver.put('tasks', {
              id: t.id || createId('tsk'),
              subjectId: null,
              subjectCode: t.subjectCode || 'GENERAL',
              title: String(t.title),
              notes: String(t.notes || ''),
              dueAt: t.dueDate || null,
              estimatedMinutes: Number(t.estimatedMinutes || 25),
              materials: Array.isArray(t.materials) ? t.materials : [],
              completed: Boolean(t.completed),
              revision: 1,
              updatedAt: new Date().toISOString(),
              deletedAt: null,
            });
          }
        }
      }

      const rawPlans = localStorage.getItem('pedagogo_lp_plans');
      if (rawPlans) {
        const parsed = JSON.parse(rawPlans);
        const list = Array.isArray(parsed?.plans) ? parsed.plans : [];
        for (const p of list) {
          if (!p || !p.title || /Mabolo/i.test(String(p.title))) continue;
          await this.driver.put('lesson_plans', {
            id: p.id || createId('lp'),
            subjectId: null,
            templateType: p.framework === 'DLP' ? 'DLP' : '4As',
            title: String(p.title),
            topic: String(p.topic || ''),
            gradeLevel: String(p.gradeLevel || 'Grade 8'),
            schoolHeader: '',
            objectives: String(p.objectives || ''),
            sections: p.parts || {},
            imsChecklist: [],
            ppstStrands: Array.isArray(p.ppstStrands) ? p.ppstStrands : [],
            revision: 1,
            updatedAt: p.updatedAt || new Date().toISOString(),
            deletedAt: null,
          });
        }
      }

      await this.driver.put('sync_meta', { id: 'legacy_migrated', at: new Date().toISOString() });
    } catch {
      // Best-effort migration only; never block startup.
    }
  }

  async loadAll() {
    const [profile, subjects, reviewers, studyItems, lessonPlans, tasks, outbox, syncMeta] =
      await Promise.all([
        this.driver.get('profile', 'current'),
        this.driver.getAll('subjects'),
        this.driver.getAll('reviewers'),
        this.driver.getAll('study_items'),
        this.driver.getAll('lesson_plans'),
        this.driver.getAll('tasks'),
        this.driver.getAll('outbox'),
        this.driver.get('sync_meta', 'state'),
      ]);

    return {
      profile: { ...createDefaultProfile(), ...(profile || {}) },
      subjects: subjects.filter((s) => !s.deletedAt),
      reviewers: reviewers.filter((r) => !r.deletedAt),
      studyItems: studyItems.filter((i) => !i.deletedAt),
      lessonPlans: lessonPlans.filter((p) => !p.deletedAt),
      tasks: tasks.filter((t) => !t.deletedAt),
      outbox: outbox.sort((a, b) => (a.enqueuedAtMs || 0) - (b.enqueuedAtMs || 0)),
      syncMeta: syncMeta || {
        id: 'state',
        lastSeq: 0,
        lastSyncedAt: null,
        pairedAt: null,
        pairedLabel: null,
        lastVerifiedAt: null,
        offlineGraceUntil: null,
        lastBackupAt: null,
      },
    };
  }

  /**
   * Wipe all 8 IndexedDB object stores on this browser (used on shared-PC wipe or server revocation).
   */
  async clearAllData() {
    for (const name of STORE_NAMES) {
      await this.driver.clear(name);
    }
  }

  async saveEntity(store, record, { queueSync = true, entityType = null } = {}) {
    const now = new Date().toISOString();
    const existing = await this.driver.get(store, record.id);
    const next = {
      ...existing,
      ...record,
      revision: Math.max(1, Number(record.revision ?? (existing?.revision || 0) + 1)),
      updatedAt: record.updatedAt || now,
    };
    await this.driver.put(store, next);

    if (queueSync && entityType) {
      await this.enqueueMutation({
        entityType,
        entityId: next.id,
        op: next.deletedAt ? 'delete' : 'upsert',
        expectedRevision: existing?.revision || 0,
        payload: next,
      });
    }
    return next;
  }

  async softDeleteEntity(store, id, { queueSync = true, entityType = null } = {}) {
    const existing = await this.driver.get(store, id);
    if (!existing) return null;
    const deleted = {
      ...existing,
      deletedAt: new Date().toISOString(),
      revision: (existing.revision || 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.driver.put(store, deleted);
    if (queueSync && entityType) {
      await this.enqueueMutation({
        entityType,
        entityId: id,
        op: 'delete',
        expectedRevision: existing.revision || 1,
        payload: deleted,
      });
    }
    return deleted;
  }

  async enqueueMutation({ entityType, entityId, op, expectedRevision, payload }) {
    const mutation = {
      id: createId('mut'),
      clientMutationId: createId('cmut'),
      entityType,
      entityId,
      op,
      expectedRevision: expectedRevision || 0,
      payload,
      enqueuedAtMs: Date.now(),
    };
    await this.driver.put('outbox', mutation);
    return mutation;
  }

  async removeOutboxMutation(id) {
    await this.driver.delete('outbox', id);
  }

  async saveSyncMeta(patch) {
    const cur = (await this.driver.get('sync_meta', 'state')) || { id: 'state', lastSeq: 0 };
    const next = { ...cur, ...patch, id: 'state' };
    await this.driver.put('sync_meta', next);
    return next;
  }

  async exportSnapshot() {
    const all = await this.loadAll();
    return {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      profile: all.profile,
      subjects: all.subjects,
      reviewers: all.reviewers,
      studyItems: all.studyItems,
      lessonPlans: all.lessonPlans,
      tasks: all.tasks,
    };
  }

  async restoreSnapshot(snapshot) {
    if (!snapshot || snapshot.schemaVersion !== 2) {
      throw new Error('Invalid V2 backup snapshot.');
    }
    const stores = ['profile', 'subjects', 'reviewers', 'study_items', 'lesson_plans', 'tasks'];
    for (const s of stores) await this.driver.clear(s);

    await this.driver.put('profile', { ...createDefaultProfile(), ...(snapshot.profile || {}), id: 'current' });
    for (const s of snapshot.subjects || []) await this.driver.put('subjects', s);
    for (const r of snapshot.reviewers || []) await this.driver.put('reviewers', r);
    for (const i of snapshot.studyItems || []) await this.driver.put('study_items', i);
    for (const p of snapshot.lessonPlans || []) await this.driver.put('lesson_plans', p);
    for (const t of snapshot.tasks || []) await this.driver.put('tasks', t);

    await this.saveSyncMeta({ lastRestoredAt: new Date().toISOString() });
    return this.loadAll();
  }
}
