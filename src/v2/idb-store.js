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

export function stripRetiredProfileFields(record) {
  if (!record || typeof record !== 'object') return record;
  if (!('shareScheduleWithPartner' in record) && !('scheduleShareConsentedAt' in record)) {
    return record;
  }
  const next = { ...record };
  delete next.shareScheduleWithPartner;
  delete next.scheduleShareConsentedAt;
  return next;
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
    themeMode: 'auto', // 'auto' | 'light' | 'dark'
    onboardingCompleted: false,
    lightDayDate: null,
    lastResume: null,
    cheerNote: null,
    revision: 1,
    updatedAt: new Date().toISOString(),
  };
}

export function createDefaultSyncMeta() {
  return {
    id: 'state',
    lastSeq: 0,
    lastSyncedAt: null,
    pairedAt: null,
    pairedLabel: null,
    lastVerifiedAt: null,
    offlineGraceUntil: null,
    lastBackupAt: null,
    webSessionId: null,
    role: null,
    identityKey: null,
    actorUserId: null,
    actorLabel: null,
    workspaceOwnerUserId: null,
    workspaceOwnerLabel: null,
    localThemeMode: 'auto',
    cheerNote: null,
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
  async runAtomic(stores, _mode, fn) {
    const snaps = new Map(stores.map((s) => [s, structuredClone(this.tables.get(s))]));
    const txApi = {
      get: (store, id) => {
        const val = this.tables.get(store).get(id);
        return Promise.resolve(val ? structuredClone(val) : null);
      },
      put: (store, record) => {
        this.tables.get(store).set(record.id, structuredClone(record));
      },
      delete: (store, id) => {
        this.tables.get(store).delete(id);
      },
      clear: (store) => {
        this.tables.get(store).clear();
      },
    };
    try {
      return await fn(txApi);
    } catch (err) {
      for (const [s, snap] of snaps.entries()) {
        this.tables.set(s, snap);
      }
      throw err;
    }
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
        req.onsuccess = () => {
          const db = req.result;
          db.onclose = () => {
            this.dbPromise = null;
          };
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              /* ignore */
            }
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          reject(req.error || new Error('Failed to open IndexedDB'));
        };
        req.onblocked = () => {
          this.dbPromise = null;
          reject(new Error('IndexedDB open blocked by another tab'));
        };
      });
    }
    return this.dbPromise;
  }

  async run(store, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(store, mode);
      } catch (err) {
        this.dbPromise = null;
        reject(err);
        return;
      }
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

  async runAtomic(stores, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(stores, mode);
      } catch (err) {
        this.dbPromise = null;
        reject(err);
        return;
      }
      let resultValue;
      const txApi = {
        get: (store, id) =>
          new Promise((res, rej) => {
            const req = tx.objectStore(store).get(id);
            req.onsuccess = () => res(req.result || null);
            req.onerror = () => rej(req.error);
          }),
        put: (store, record) => {
          tx.objectStore(store).put(record);
        },
        delete: (store, id) => {
          tx.objectStore(store).delete(id);
        },
        clear: (store) => {
          tx.objectStore(store).clear();
        },
      };
      try {
        Promise.resolve(fn(txApi))
          .then((val) => {
            resultValue = val;
          })
          .catch((err) => {
            try {
              tx.abort();
            } catch {
              /* already aborted */
            }
            reject(err);
          });
      } catch (err) {
        try {
          tx.abort();
        } catch {
          /* already aborted */
        }
        reject(err);
      }
      tx.oncomplete = () => resolve(resultValue);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB atomic transaction error'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB atomic transaction aborted'));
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
      await this.driver.put('sync_meta', createDefaultSyncMeta());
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
      profile: stripRetiredProfileFields({ ...createDefaultProfile(), ...stripRetiredProfileFields(profile || {}) }),
      subjects: subjects.filter((s) => !s.deletedAt),
      reviewers: reviewers.filter((r) => !r.deletedAt),
      studyItems: studyItems.filter((i) => !i.deletedAt),
      lessonPlans: lessonPlans.filter((p) => !p.deletedAt),
      tasks: tasks.filter((t) => !t.deletedAt),
      outbox: outbox.sort((a, b) => (a.enqueuedAtMs || 0) - (b.enqueuedAtMs || 0)),
      syncMeta: { ...createDefaultSyncMeta(), ...(syncMeta || {}), id: 'state' },
    };
  }

  async getSyncMeta() {
    const syncMeta = await this.driver.get('sync_meta', 'state');
    return { ...createDefaultSyncMeta(), ...(syncMeta || {}), id: 'state' };
  }

  async getProfile() {
    const profile = await this.driver.get('profile', 'current');
    return stripRetiredProfileFields({ ...createDefaultProfile(), ...stripRetiredProfileFields(profile || {}) });
  }

  async getOutbox() {
    const outbox = await this.driver.getAll('outbox');
    return outbox.sort((a, b) => (a.enqueuedAtMs || 0) - (b.enqueuedAtMs || 0));
  }

  /**
   * Wipe all 8 IndexedDB object stores on this browser (used on shared-PC wipe or server revocation).
   */
  async clearAllData() {
    if (typeof this.driver.runAtomic === 'function') {
      await this.driver.runAtomic(STORE_NAMES, 'readwrite', (tx) => {
        for (const name of STORE_NAMES) tx.clear(name);
      });
      return;
    }
    for (const name of STORE_NAMES) {
      await this.driver.clear(name);
    }
  }

  /**
   * Atomically clears workspace entities + outbox, restores a fresh default profile,
   * and writes nextSyncMetaPatch with lastSeq reset to 0 (used on actor/workspace switch
   * and legacy outbox recovery).
   */
  async clearWorkspaceData(nextSyncMetaPatch = {}) {
    const workspaceStores = [
      'profile',
      'subjects',
      'reviewers',
      'study_items',
      'lesson_plans',
      'tasks',
      'outbox',
    ];
    const freshProfile = createDefaultProfile();
    const nextMeta = {
      ...createDefaultSyncMeta(),
      ...nextSyncMetaPatch,
      id: 'state',
      lastSeq: 0,
      lastSyncedAt: null,
    };
    if (typeof this.driver.runAtomic === 'function') {
      await this.driver.runAtomic([...workspaceStores, 'sync_meta'], 'readwrite', (tx) => {
        for (const name of workspaceStores) tx.clear(name);
        tx.put('profile', freshProfile);
        tx.put('sync_meta', nextMeta);
      });
      return nextMeta;
    }
    for (const name of workspaceStores) {
      await this.driver.clear(name);
    }
    await this.driver.put('profile', freshProfile);
    await this.driver.put('sync_meta', nextMeta);
    return nextMeta;
  }

  async saveEntity(store, record, { queueSync = true, entityType = null, expectedRevision } = {}) {
    const now = new Date().toISOString();
    const shouldQueue = Boolean(queueSync && entityType);
    const stores = shouldQueue && store !== 'outbox' ? [store, 'outbox'] : [store];
    const cleanRecord = store === 'profile' ? stripRetiredProfileFields(record) : record;
    const exec = async (tx) => {
      const existing = await tx.get(store, cleanRecord.id);
      const baseExisting = store === 'profile' ? stripRetiredProfileFields(existing) : existing;
      const merged = {
        ...baseExisting,
        ...cleanRecord,
        revision: Math.max(1, Number(cleanRecord.revision ?? (baseExisting?.revision || 0) + 1)),
        updatedAt: cleanRecord.updatedAt || now,
      };
      const next = store === 'profile' ? stripRetiredProfileFields(merged) : merged;
      tx.put(store, next);
      if (shouldQueue) {
        tx.put('outbox', {
          id: createId('mut'),
          clientMutationId: createId('cmut'),
          entityType,
          entityId: next.id,
          op: next.deletedAt ? 'delete' : 'upsert',
          expectedRevision: (expectedRevision === undefined ? baseExisting?.revision || 0 : expectedRevision) || 0,
          payload: next,
          enqueuedAtMs: Date.now(),
        });
      }
      return next;
    };
    if (typeof this.driver.runAtomic === 'function') {
      return this.driver.runAtomic(stores, 'readwrite', exec);
    }
    const existing = await this.driver.get(store, cleanRecord.id);
    const baseExisting = store === 'profile' ? stripRetiredProfileFields(existing) : existing;
    const merged = {
      ...baseExisting,
      ...cleanRecord,
      revision: Math.max(1, Number(cleanRecord.revision ?? (baseExisting?.revision || 0) + 1)),
      updatedAt: cleanRecord.updatedAt || now,
    };
    const next = store === 'profile' ? stripRetiredProfileFields(merged) : merged;
    await this.driver.put(store, next);
    if (shouldQueue) {
      await this.enqueueMutation({
        entityType,
        entityId: next.id,
        op: next.deletedAt ? 'delete' : 'upsert',
        expectedRevision: expectedRevision === undefined ? baseExisting?.revision || 0 : expectedRevision,
        payload: next,
      });
    }
    return next;
  }

  async softDeleteEntity(store, id, { queueSync = true, entityType = null } = {}) {
    const shouldQueue = Boolean(queueSync && entityType);
    const stores = shouldQueue && store !== 'outbox' ? [store, 'outbox'] : [store];
    const exec = async (tx) => {
      const existing = await tx.get(store, id);
      if (!existing) return null;
      const now = new Date().toISOString();
      const deleted = {
        ...existing,
        deletedAt: now,
        revision: (existing.revision || 1) + 1,
        updatedAt: now,
      };
      tx.put(store, deleted);
      if (shouldQueue) {
        tx.put('outbox', {
          id: createId('mut'),
          clientMutationId: createId('cmut'),
          entityType,
          entityId: id,
          op: 'delete',
          expectedRevision: existing.revision || 1,
          payload: deleted,
          enqueuedAtMs: Date.now(),
        });
      }
      return deleted;
    };
    if (typeof this.driver.runAtomic === 'function') {
      return this.driver.runAtomic(stores, 'readwrite', exec);
    }
    const existing = await this.driver.get(store, id);
    if (!existing) return null;
    const deleted = {
      ...existing,
      deletedAt: new Date().toISOString(),
      revision: (existing.revision || 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.driver.put(store, deleted);
    if (shouldQueue) {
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
    if (typeof this.driver.runAtomic === 'function') {
      return this.driver.runAtomic(['sync_meta'], 'readwrite', async (tx) => {
        const cur = (await tx.get('sync_meta', 'state')) || { id: 'state', lastSeq: 0 };
        const next = { ...cur, ...patch, id: 'state' };
        tx.put('sync_meta', next);
        return next;
      });
    }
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
    if (
      snapshot.profile != null &&
      (typeof snapshot.profile !== 'object' || Array.isArray(snapshot.profile))
    ) {
      throw new Error('Invalid backup snapshot: profile must be an object.');
    }
    const validateList = (list, label) => {
      if (list === undefined || list === null) return [];
      if (!Array.isArray(list)) throw new Error(`Invalid backup snapshot: ${label} must be an array.`);
      for (const item of list) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) {
          throw new Error(`Invalid backup snapshot: ${label} contains a record without a valid id.`);
        }
      }
      return list;
    };
    const subjects = validateList(snapshot.subjects, 'subjects');
    const reviewers = validateList(snapshot.reviewers, 'reviewers');
    const studyItems = validateList(snapshot.studyItems, 'studyItems');
    const lessonPlans = validateList(snapshot.lessonPlans, 'lessonPlans');
    const tasks = validateList(snapshot.tasks, 'tasks');
    const profileRecord = stripRetiredProfileFields({
      ...createDefaultProfile(),
      ...stripRetiredProfileFields(snapshot.profile || {}),
      id: 'current',
    });
    const nowIso = new Date().toISOString();

    const stores = ['profile', 'subjects', 'reviewers', 'study_items', 'lesson_plans', 'tasks', 'outbox'];
    if (typeof this.driver.runAtomic === 'function') {
      await this.driver.runAtomic([...stores, 'sync_meta'], 'readwrite', async (tx) => {
        for (const s of stores) tx.clear(s);
        tx.put('profile', profileRecord);
        for (const s of subjects) tx.put('subjects', s);
        for (const r of reviewers) tx.put('reviewers', r);
        for (const i of studyItems) tx.put('study_items', i);
        for (const p of lessonPlans) tx.put('lesson_plans', p);
        for (const t of tasks) tx.put('tasks', t);
        const curMeta = (await tx.get('sync_meta', 'state')) || { id: 'state', lastSeq: 0 };
        tx.put('sync_meta', { ...curMeta, lastRestoredAt: nowIso, id: 'state' });
      });
    } else {
      for (const s of stores) await this.driver.clear(s);
      await this.driver.put('profile', profileRecord);
      for (const s of subjects) await this.driver.put('subjects', s);
      for (const r of reviewers) await this.driver.put('reviewers', r);
      for (const i of studyItems) await this.driver.put('study_items', i);
      for (const p of lessonPlans) await this.driver.put('lesson_plans', p);
      for (const t of tasks) await this.driver.put('tasks', t);
      await this.saveSyncMeta({ lastRestoredAt: nowIso });
    }
    return this.loadAll();
  }
}
