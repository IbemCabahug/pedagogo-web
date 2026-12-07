/**
 * Pedagogo Desk V2 — Main Web Application Controller
 * Built cleanly on The Nest's design system (`nest-tokens.css` + `identity.green` Light/Dark),
 * IndexedDB offline persistence, AES-256-GCM .pedagogo.enc backups, same-origin /desk/ sync,
 * and 100% deterministic offline study engines.
 */

import { escapeHtml } from '../utils/sanitize.js';
import { DocumentParser } from '../document-parser.js';
import { DocumentSummarizer } from '../document-summarizer.js';
import { PedagogoIdbStore, SUBJECT_COLOR_PALETTE, createId } from './idb-store.js';
import { encryptBackupPayload, decryptBackupPayload } from './crypto-backup.js';
import { PedagogoCloudSync } from './cloud-sync.js';
import { getDeskCapabilities, wipeBrowserData } from './gate-policy.js';
import { CalmFocusController } from './focus-audio.js';
import {
  buildDailyFocusPlan,
  isoDateOnly,
  parseMessengerAnnouncement,
  rateStudyItem,
} from './companion-engine.js';
import { SCIENCE_SYMBOL_TOOLBAR, renderRichStudyMarkdown } from './math-render.js';
import {
  BSED_SCIENCE_BRANCHES,
  CHED_BSED_SCIENCE_CATALOG,
  DEPED_SCIENCE_DOMAINS,
  LAB_REPORT_TEMPLATE_SECTIONS,
  PRE_LAB_SAFETY_DEFAULTS,
  SCIENCE_CONSTANTS,
  SCIENCE_UNITS_BY_GROUP,
  calculateMolarMass,
  convertScienceUnit,
  searchPeriodicElements,
} from './science-reference.js';
import { computeNextSlotSwap, renderTodayView } from './views/today-view.js';
import { renderSubjectsView } from './views/subjects-view.js';
import { renderStudioView } from './views/studio-view.js';
import { renderPracticeView } from './views/practice-view.js';
import { renderTasksView } from './views/tasks-view.js';
import { renderLessonView } from './views/lesson-view.js';

const NAV_ITEMS = [
  { id: 'today', label: 'Today' },
  { id: 'subjects', label: 'Subjects & Schedule' },
  { id: 'tasks', label: 'Tasks & Labs' },
  { id: 'studio', label: 'Reviewer Studio' },
  { id: 'practice', label: 'Practice & Science Deck' },
  { id: 'lesson', label: 'Demo Lesson Planner' },
];

export function isLessonDraftDirty(draft = {}, base = {}, { sectionEntries = null, defaultSchoolHeader = '' } = {}) {
  const baseSchool = String(base.schoolHeader ?? (base.id ? '' : defaultSchoolHeader)).trim();
  const baseDomain = base.scienceDomain || base.sections?._scienceDomain || DEPED_SCIENCE_DOMAINS[0];
  const basePhenomenon = String(base.anchoringPhenomenon ?? base.sections?._anchoringPhenomenon ?? '').trim();
  const baseSafety = String(base.labSafetyPrecautions ?? base.sections?._labSafetyPrecautions ?? '').trim();
  const baseMisconceptions = String(base.commonMisconceptions ?? base.sections?._commonMisconceptions ?? '').trim();
  const baseGrade = String(base.gradeLevel || 'Grade 8').trim();
  const draftIms = Array.isArray(draft.imsChecklist)
    ? draft.imsChecklist.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const baseIms = Array.isArray(base.imsChecklist)
    ? base.imsChecklist.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const draftStrands = Array.isArray(draft.ppstStrands) ? [...draft.ppstStrands].sort() : [];
  const baseStrands = Array.isArray(base.ppstStrands)
    ? [...base.ppstStrands].sort()
    : base.id
      ? []
      : ['1.1', '4.1'];

  if (String(draft.title || '').trim() !== String(base.title || '').trim()) return true;
  if (String(draft.schoolHeader || '').trim() !== baseSchool) return true;
  if ((draft.scienceDomain || DEPED_SCIENCE_DOMAINS[0]) !== baseDomain) return true;
  if (String(draft.subjectId || '') !== String(base.subjectId || '')) return true;
  if (String(draft.gradeLevel || 'Grade 8').trim() !== baseGrade) return true;
  if (String(draft.topic || '').trim() !== String(base.topic || '').trim()) return true;
  if (String(draft.anchoringPhenomenon || '').trim() !== basePhenomenon) return true;
  if (String(draft.labSafetyPrecautions || '').trim() !== baseSafety) return true;
  if (String(draft.commonMisconceptions || '').trim() !== baseMisconceptions) return true;
  if (String(draft.objectives || '').trim() !== String(base.objectives || '').trim()) return true;
  if (draftIms.length !== baseIms.length || draftIms.some((v, i) => v !== baseIms[i])) return true;
  if (draftStrands.length !== baseStrands.length || draftStrands.some((v, i) => v !== baseStrands[i])) return true;

  if (sectionEntries !== null) {
    return sectionEntries.some(([key, value]) => String(value || '') !== String(base.sections?.[key] || ''));
  }
  const sectionKeys = new Set([
    ...Object.keys(base.sections || {}).filter((k) => !k.startsWith('_')),
    ...Object.keys(draft.sections || {}).filter((k) => !k.startsWith('_')),
  ]);
  for (const key of sectionKeys) {
    if (String(draft.sections?.[key] || '') !== String(base.sections?.[key] || '')) return true;
  }
  return false;
}

class PedagogoV2App {
  constructor({ store = null, sync = null, initialMode = 'online', skipInitialSync = false, onRelock = null } = {}) {
    this.store = store || new PedagogoIdbStore();
    this.focusCtrl = new CalmFocusController();
    this.initialMode = initialMode;
    this.skipInitialSync = Boolean(skipInitialSync);
    this.onRelock = onRelock;
    this._relocking = false;

    const handleStateChange = (info) => {
      this.syncStatus = info;
      this.updateSyncBadge();
    };
    const handleRevoked = async () => {
      await wipeBrowserData(this.store);
      this.relock('revoked');
    };
    const handleDisconnected = (reason) => {
      this.relock(reason || 'locked');
    };
    const handleLegacyOutboxHold = (info) => {
      void this.openLegacyOutboxHoldModal(info);
    };

    if (sync) {
      this.sync = sync;
      this.sync.onStateChange = handleStateChange;
      this.sync.onRevoked = handleRevoked;
      this.sync.onDisconnected = handleDisconnected;
      this.sync.onLegacyOutboxHold = handleLegacyOutboxHold;
    } else {
      this.sync = new PedagogoCloudSync({
        store: this.store,
        onStateChange: handleStateChange,
        onRevoked: handleRevoked,
        onDisconnected: handleDisconnected,
        onLegacyOutboxHold: handleLegacyOutboxHold,
      });
    }

    this.syncStatus =
      initialMode === 'offline'
        ? { status: 'offline', message: 'Offline · ready to study', paired: true }
        : this.sync.accessToken
          ? { status: 'synced', message: 'Connected to The Nest', paired: true }
          : { status: 'local', message: 'Connecting to The Nest...', paired: false };

    this.state = null;
    this.activeView = 'today';
    this.sidebarOpen = false;
    this.ctx = {
      completedTodayMins: 0,
      shrunkSlots: new Set(),
      activeReviewerId: null,
      activeReviewerBaseRevision: null,
      studioDraft: null,
      studioSubjectFilter: 'ALL',
      studioBusy: false,
      practiceSubjectId: 'ALL',
      practiceMode: 'formulas',
      revealedSteps: new Map(),
      revealedPracticals: new Set(),
      drillIndex: 0,
      drillAnswerShown: false,
      taskFilter: 'OPEN',
      activeLessonId: null,
      activeLessonBaseRevision: null,
      lessonDraft: null,
      swappedSlots: new Map(),
    };
    this._activeModalCleanup = null;
    this._syncDebounce = null;
    this._previewTimer = null;
    this._previewRaf = null;
    this._pendingBackgroundRender = false;
    this._globalListeners = null;
    this._vvHandler = null;
  }

  getCapabilities() {
    const role = this.sync?.identity?.role || this.state?.syncMeta?.role || 'main';
    return getDeskCapabilities(role);
  }

  getActiveThemeMode() {
    const caps = this.getCapabilities();
    if (!caps.isMain) {
      return this.state?.syncMeta?.localThemeMode || 'auto';
    }
    return this.state?.profile?.themeMode || 'auto';
  }

  setSidebarOpen(open) {
    this.sidebarOpen = Boolean(open);
    if (typeof document === 'undefined') return;
    const sidebar = document.getElementById('desk-sidebar');
    const backdrop = document.getElementById('desk-sidebar-backdrop');
    const menuBtn = document.querySelector?.('[data-action="toggle-sidebar"]');
    sidebar?.classList?.toggle?.('open', this.sidebarOpen);
    backdrop?.classList?.toggle?.('open', this.sidebarOpen);
    menuBtn?.setAttribute?.('aria-expanded', String(this.sidebarOpen));
    document.body?.classList?.toggle?.('drawer-open', this.sidebarOpen);
  }

  async boot() {
    this.state = await this.store.init();
    this.applyTheme(this.getActiveThemeMode());
    this.render();
    this.bindGlobalEvents();
    this.registerServiceWorker();

    if (this.sync?.legacyOutboxHold) {
      await this.openLegacyOutboxHoldModal();
    } else if (this.getCapabilities().canShowOnboarding && !this.state.profile.onboardingCompleted) {
      // First-run onboarding for main student if never completed
      this.openOnboardingModal();
    }

    // Skip immediate startup sync if we just synced during pairWithCode() or entered in offline grace
    // (entry.js handles background offline re-verification via single-flight refresh).
    if (!this.skipInitialSync && this.initialMode !== 'offline') {
      void this.sync
        .syncNow()
        .then(async (res) => {
          if (res?.legacyHold) {
            await this.openLegacyOutboxHoldModal();
          } else if (res?.ok) {
            await this.refreshStateFromBackgroundSync();
          }
        })
        .catch(() => {
          /* status handled by sync controller */
        });
    }
  }

  registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  destroy() {
    if (this._syncDebounce) {
      clearTimeout(this._syncDebounce);
      this._syncDebounce = null;
    }
    if (this._previewTimer) {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
    if (this._previewRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._previewRaf);
      this._previewRaf = null;
    }
    if (this._vvHandler && typeof window !== 'undefined' && window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this._vvHandler);
      window.visualViewport.removeEventListener('scroll', this._vvHandler);
      this._vvHandler = null;
    }
    if (this._globalListeners && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._globalListeners.onKeyDown);
      window.removeEventListener('online', this._globalListeners.onOnline);
      window.removeEventListener('offline', this._globalListeners.onOffline);
      this._globalListeners = null;
    }
    if (typeof document !== 'undefined') {
      document.body?.classList?.remove?.('drawer-open', 'modal-open');
    }
    try {
      this.focusCtrl?.destroy?.();
    } catch {
      /* ignore focus audio cleanup errors */
    }
    try {
      this.sync?.destroy?.();
    } catch {
      /* ignore sync cleanup errors */
    }
    this.closeModal();
  }

  relock(reason = 'locked') {
    if (this._relocking) return;
    this._relocking = true;
    this.destroy();
    if (typeof this.onRelock === 'function') {
      this.onRelock(reason);
      return;
    }
    if (typeof window !== 'undefined' && window.location) {
      window.location.reload();
    }
  }

  applyTheme(mode = 'auto') {
    const clean = mode === 'dark' || mode === 'light' ? mode : 'auto';
    if (clean === 'auto') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', clean);
    }
    const osDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = clean === 'dark' || (clean === 'auto' && osDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#171613' : '#F5F2EB');
  }

  toast(message) {
    const host = document.getElementById('toast-root');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  scheduleSync() {
    if (this._syncDebounce) clearTimeout(this._syncDebounce);
    this._syncDebounce = setTimeout(async () => {
      try {
        const res = await this.sync.syncNow();
        if (res?.ok) {
          await this.refreshStateFromBackgroundSync();
        }
      } catch {
        /* status already surfaced by cloud-sync */
      }
    }, 1200);
  }

  /**
   * Capture active drafts against the pre-sync baseline BEFORE loading pulled store updates
   * so untouched editors never get falsely marked dirty against newer remote revisions.
   */
  async refreshStateFromBackgroundSync() {
    this.captureActiveEditorDrafts();
    this.state = await this.store.loadAll();
    this.applyTheme(this.getActiveThemeMode());
    this.renderAfterBackgroundSync({ draftsAlreadyCaptured: true });
  }

  isModalOpen() {
    const host = typeof document !== 'undefined' ? document.getElementById('modal-root') : null;
    return Boolean(host && !host.hidden);
  }

  /** True when the student is typing inside a Reviewer Studio / Lesson Planner field. */
  isEditingForm() {
    if (this.activeView !== 'studio' && this.activeView !== 'lesson') return false;
    const el = typeof document !== 'undefined' ? document.activeElement : null;
    const root = document.getElementById('pedagogo-v2-root');
    if (!el || !root || !root.contains(el)) return false;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable === true;
  }

  /** Copy unsaved editor values into ctx drafts so a programmatic re-render never loses text. */
  captureActiveEditorDrafts() {
    if (this.activeView === 'studio') {
      const titleEl = document.getElementById('studio-rev-title');
      const mdEl = document.getElementById('studio-rev-markdown');
      if (!titleEl || !mdEl) return;
      const subjectId = document.getElementById('studio-rev-subject')?.value || '';
      const base =
        this.ctx.studioDraft || this.state.reviewers.find((r) => r.id === this.ctx.activeReviewerId) || {};
      const baseRevision =
        this.ctx.studioDraft?.baseRevision ??
        this.ctx.activeReviewerBaseRevision ??
        (base.id ? Number(base.revision || 0) : 0);
      const dirty =
        titleEl.value !== (base.title || '') ||
        mdEl.value !== (base.contentMarkdown || '') ||
        subjectId !== (base.subjectId || '');
      if (this.ctx.studioDraft || dirty) {
        this.ctx.studioDraft = {
          ...base,
          baseRevision,
          title: titleEl.value,
          subjectId,
          contentMarkdown: mdEl.value,
        };
      }
    } else if (this.activeView === 'lesson') {
      if (!document.getElementById('lp-title')) return;
      const base = this.ctx.lessonDraft || this.state.lessonPlans.find((p) => p.id === this.ctx.activeLessonId) || {};
      const draft = this.readLessonFormIntoDraft();
      const sectionEntries = Array.from(document.querySelectorAll('[data-lp-section]')).map((el) => [
        el.dataset.lpSection,
        el.value,
      ]);
      const dirty = isLessonDraftDirty(draft, base, {
        sectionEntries,
        defaultSchoolHeader: this.state.profile?.schoolDefault || '',
      });
      if (this.ctx.lessonDraft || dirty) this.ctx.lessonDraft = draft;
    }
  }

  /** Background sync re-render: never clobber an active editor or detach focus behind an open modal. */
  renderAfterBackgroundSync({ draftsAlreadyCaptured = false } = {}) {
    if (this.isEditingForm()) {
      this.updateSyncBadge();
      return;
    }
    if (this.isModalOpen()) {
      this._pendingBackgroundRender = true;
      this.updateSyncBadge();
      return;
    }
    this._pendingBackgroundRender = false;
    if (!draftsAlreadyCaptured) {
      this.captureActiveEditorDrafts();
    }
    if (!this.ctx.studioDraft && this.ctx.activeReviewerId) {
      const freshRev = this.state.reviewers.find((r) => r.id === this.ctx.activeReviewerId);
      if (freshRev) this.ctx.activeReviewerBaseRevision = Number(freshRev.revision || 0);
    }
    if (!this.ctx.lessonDraft && this.ctx.activeLessonId) {
      const freshLp = this.state.lessonPlans.find((p) => p.id === this.ctx.activeLessonId);
      if (freshLp) this.ctx.activeLessonBaseRevision = Number(freshLp.revision || 0);
    }
    this.render();
  }

  async reloadAndRender({ triggerSync = false } = {}) {
    this.state = await this.store.loadAll();
    this.render();
    if (triggerSync) this.scheduleSync();
  }

  updateSyncBadge() {
    const badge = document.getElementById('topbar-sync-pill');
    if (!badge) return;
    const dotClass =
      this.syncStatus.status === 'offline'
        ? 'offline'
        : this.syncStatus.status === 'paused'
          ? 'paused'
          : '';
    badge.innerHTML = `<span class="sync-dot ${dotClass}"></span><span>${escapeHtml(this.syncStatus.message)}</span>`;
  }

  render() {
    const root = document.getElementById('pedagogo-v2-root');
    if (!root || !this.state) return;

    if (this._previewTimer) {
      clearTimeout(this._previewTimer);
      this._previewTimer = null;
    }
    if (this._previewRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._previewRaf);
      this._previewRaf = null;
    }

    const caps = this.getCapabilities();
    const viewCtx = { ...this.ctx, capabilities: caps };
    const meta = this.state.syncMeta || {};
    const effectiveRole = this.sync?.identity?.role || meta.role || null;
    const actorLabel = this.sync?.identity?.actorLabel || meta.actorLabel || (caps.isMain ? 'Violet' : 'Green');
    const ownerLabel = this.sync?.identity?.workspaceOwnerLabel || meta.workspaceOwnerLabel || this.state.profile?.displayName || 'Violet';
    const rolePillHtml = effectiveRole
      ? `<span id="topbar-role-pill" class="pill ${caps.isMain ? 'pill-violet' : 'pill-helper'}">${escapeHtml(actorLabel)} · ${caps.isMain ? 'Main' : 'Helper'}</span>`
      : '';

    const openTasks = this.state.tasks.filter((t) => !t.completed).length;
    const navHtml = NAV_ITEMS.map((item) => {
      const badge =
        item.id === 'tasks' && openTasks > 0
          ? `<span class="nav-badge">${openTasks}</span>`
          : item.id === 'subjects' && this.state.subjects.length > 0
            ? `<span class="nav-badge">${this.state.subjects.length}</span>`
            : '';
      return `
        <button type="button" class="nav-btn" data-nav="${item.id}" ${this.activeView === item.id ? 'aria-current="page"' : ''}>
          <span>${escapeHtml(item.label)}</span>
          ${badge}
        </button>`;
    }).join('');

    let mainHtml = '';
    if (this.activeView === 'today') mainHtml = renderTodayView(this.state, viewCtx);
    else if (this.activeView === 'subjects') mainHtml = renderSubjectsView(this.state);
    else if (this.activeView === 'tasks') mainHtml = renderTasksView(this.state, viewCtx);
    else if (this.activeView === 'studio') mainHtml = renderStudioView(this.state, viewCtx);
    else if (this.activeView === 'practice') mainHtml = renderPracticeView(this.state, viewCtx);
    else if (this.activeView === 'lesson') mainHtml = renderLessonView(this.state, viewCtx);

    const subText = caps.isMain
      ? this.degreeLabel(this.state.profile.degreeTrack)
      : `Helping on ${ownerLabel}'s Desk`;

    root.innerHTML = `
      <div class="app-shell">
        <div id="desk-sidebar-backdrop" class="sidebar-backdrop ${this.sidebarOpen ? 'open' : ''}" aria-hidden="true"></div>
        <aside id="desk-sidebar" class="sidebar ${this.sidebarOpen ? 'open' : ''}" aria-label="Primary navigation">
          <div class="brand-block">
            <div class="row-between">
              <div class="brand-wordmark">
                <span class="brand-dot" aria-hidden="true"></span>
                <span>Pedagogo Desk</span>
              </div>
              <button type="button" class="btn btn-sm mobile-drawer-close" data-action="close-sidebar" aria-label="Close menu">Close</button>
            </div>
            <div class="brand-sub">${escapeHtml(subText)}</div>
          </div>

          <nav class="nav-list">${navHtml}</nav>

          <div class="sidebar-utilities">
            <button type="button" class="btn btn-soft btn-sm" data-action="open-science-ref">Science Reference</button>
            <button type="button" class="btn btn-sm" data-action="open-search-modal">Search (Ctrl+K)</button>
            <button type="button" class="btn btn-sm" data-action="open-focus-modal">Focus Session</button>
            <button type="button" class="btn btn-sm" data-action="open-settings-modal">${caps.canManageBackup ? 'Sync, Backup &amp; Settings' : 'Sync &amp; Settings'}</button>
          </div>
        </aside>

        <div class="main-stage">
          <header class="topbar">
            <div class="topbar-left">
              <button type="button" class="btn btn-sm mobile-menu-btn" data-action="toggle-sidebar" aria-label="Toggle menu" aria-expanded="${this.sidebarOpen}">Menu</button>
              <button type="button" id="topbar-sync-pill" class="pill topbar-pill-btn" data-action="open-settings-modal" title="Sync status and Nest pairing">
                <span class="sync-dot ${this.syncStatus.status === 'offline' ? 'offline' : this.syncStatus.status === 'paused' ? 'paused' : ''}"></span>
                <span>${escapeHtml(this.syncStatus.message)}</span>
              </button>
              ${rolePillHtml}
            </div>
            <div class="topbar-right">
              <button type="button" class="btn btn-soft btn-sm" data-action="sync-now">Sync</button>
            </div>
          </header>

          <main class="workspace-content" id="workspace-main">${mainHtml}</main>
        </div>
      </div>
    `;

    this.bindViewEvents();
  }

  degreeLabel() {
    return 'BSEd Major in Science';
  }

  bindGlobalEvents() {
    if (this._globalListeners && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._globalListeners.onKeyDown);
      window.removeEventListener('online', this._globalListeners.onOnline);
      window.removeEventListener('offline', this._globalListeners.onOffline);
    }
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.openSearchModal();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        this.openScienceReferenceModal();
      } else if (e.key === 'Escape') {
        this.closeModal();
        if (this.sidebarOpen) {
          this.setSidebarOpen(false);
        }
      }
    };
    const onOnline = () => this.scheduleSync();
    const onOffline = () => this.sync.setStatus('offline', 'Offline · ready to study');
    this._globalListeners = { onKeyDown, onOnline, onOffline };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (typeof window !== 'undefined' && window.visualViewport) {
      const updateVv = () => {
        const vv = window.visualViewport;
        if (!vv || !document?.documentElement?.style?.setProperty) return;
        document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
        const kbInset = Math.max(0, Math.round((window.innerHeight || vv.height) - vv.height - (vv.offsetTop || 0)));
        document.documentElement.style.setProperty('--kb-inset', `${kbInset}px`);
      };
      this._vvHandler = updateVv;
      updateVv();
      window.visualViewport.addEventListener('resize', updateVv);
      window.visualViewport.addEventListener('scroll', updateVv);
    }
  }

  bindViewEvents() {
    const root = document.getElementById('pedagogo-v2-root');
    if (!root) return;

    const backdrop = typeof document !== 'undefined' ? document.getElementById('desk-sidebar-backdrop') : null;
    if (backdrop) {
      backdrop.addEventListener('click', () => this.setSidebarOpen(false));
    }

    // Navigation buttons
    root.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeView = btn.dataset.nav;
        this.setSidebarOpen(false);
        this.render();
        if (typeof window !== 'undefined') window.scrollTo?.(0, 0);
      });
    });

    // Helper inline Cheer Note composer (updates cheer-card in place without full re-render or profile outbox)
    const cheerForm = typeof document !== 'undefined' ? document.getElementById('form-cheer-note') : null;
    const cheerInput = typeof document !== 'undefined' ? document.getElementById('cheer-note-input') : null;
    if (cheerInput) {
      cheerInput.addEventListener('input', () => {
        const countEl = root.querySelector?.('[data-cheer-count]');
        if (countEl) countEl.textContent = `${cheerInput.value.length}/280`;
      });
    }
    if (cheerForm && cheerInput) {
      cheerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const statusEl = root.querySelector?.('[data-cheer-status]');
        const updatedEl = root.querySelector?.('[data-cheer-updated]');
        const submitBtn = typeof document !== 'undefined' ? document.getElementById('btn-send-cheer') : null;
        if (!cheerInput.value.trim()) {
          if (statusEl) statusEl.textContent = 'Write a short note first (1 to 280 chars).';
          cheerInput.focus?.();
          return;
        }
        if (submitBtn) submitBtn.disabled = true;
        if (statusEl) statusEl.textContent = 'Sending...';
        try {
          const saved = await this.sync.sendCheerNote(cheerInput.value);
          this.state = await this.store.loadAll();
          if (statusEl) statusEl.textContent = 'Sent!';
          if (updatedEl) {
            updatedEl.textContent = saved?.updatedAt
              ? `Saved ${new Date(saved.updatedAt).toLocaleDateString()}`
              : 'One-way encouragement';
          }
          this.toast('Cheer note sent!');
        } catch (err) {
          if (statusEl) statusEl.textContent = err?.message || 'Could not send while offline';
          this.toast(err?.message || 'Could not send cheer note.');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    // Studio file input & dropzone
    const dropzone = document.getElementById('studio-dropzone');
    const fileInput = document.getElementById('studio-file-input');
    const pickBtn = document.getElementById('btn-studio-pick-file');
    if (pickBtn && fileInput) {
      pickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        fileInput.click();
      });
    }
    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) void this.handleStudioFile(file);
      });
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (file) void this.handleStudioFile(file);
      });
    }

    // Studio live preview (debounced 150ms + rAF for <=200ms INP smoothness on mobile) & symbol toolbar
    const revTextarea = document.getElementById('studio-rev-markdown');
    const revPreview = document.getElementById('studio-live-preview');
    if (revTextarea && revPreview) {
      revTextarea.addEventListener('input', () => {
        if (this._previewTimer) clearTimeout(this._previewTimer);
        this._previewTimer = setTimeout(() => {
          this._previewTimer = null;
          const flush = () => {
            this._previewRaf = null;
            revPreview.innerHTML = renderRichStudyMarkdown(revTextarea.value);
          };
          if (typeof requestAnimationFrame === 'function') {
            if (this._previewRaf && typeof cancelAnimationFrame === 'function') {
              cancelAnimationFrame(this._previewRaf);
            }
            this._previewRaf = requestAnimationFrame(flush);
          } else {
            flush();
          }
        }, 150);
      });
    }
    root.querySelectorAll('[data-insert-symbol]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById('studio-rev-markdown');
        if (!target) return;
        const sym = btn.dataset.insertSymbol || '';
        const start = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        target.value = target.value.slice(0, start) + sym + target.value.slice(end);
        target.focus();
        target.setSelectionRange(start + sym.length, start + sym.length);
        target.dispatchEvent(new Event('input'));
      });
    });

    // Filters
    const studioFilter = document.getElementById('studio-filter-subject');
    if (studioFilter) {
      studioFilter.addEventListener('change', () => {
        this.ctx.studioSubjectFilter = studioFilter.value;
        this.render();
      });
    }
    const pracSub = document.getElementById('practice-subject-select');
    if (pracSub) {
      pracSub.addEventListener('change', () => {
        this.ctx.practiceSubjectId = pracSub.value;
        this.ctx.drillIndex = 0;
        this.ctx.drillAnswerShown = false;
        this.render();
      });
    }
    root.querySelectorAll('[data-practice-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.ctx.practiceMode = btn.dataset.practiceMode;
        this.ctx.drillAnswerShown = false;
        this.render();
      });
    });
    root.querySelectorAll('[data-task-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.ctx.taskFilter = btn.dataset.taskFilter;
        this.render();
      });
    });
    root.querySelectorAll('[data-lp-template]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const draft = this.readLessonFormIntoDraft();
        draft.templateType = btn.dataset.lpTemplate;
        this.ctx.lessonDraft = draft;
        this.render();
      });
    });

    // Delegated data-action clicks
    root.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => void this.handleAction(btn.dataset.action, btn.dataset));
    });
  }

  async handleAction(action, data) {
    const caps = this.getCapabilities();
    switch (action) {
      case 'toggle-sidebar':
        this.setSidebarOpen(!this.sidebarOpen);
        break;

      case 'close-sidebar':
        this.setSidebarOpen(false);
        break;

      case 'toggle-theme': {
        const next = this.getActiveThemeMode() === 'dark' ? 'light' : 'dark';
        if (caps.canEditProfile) {
          await this.store.saveEntity('profile', { ...this.state.profile, themeMode: next }, { entityType: 'profile' });
          this.applyTheme(next);
          await this.reloadAndRender({ triggerSync: true });
        } else {
          await this.store.saveSyncMeta({ localThemeMode: next });
          this.state = await this.store.loadAll();
          this.applyTheme(next);
        }
        break;
      }

      case 'sync-now': {
        const res = await this.sync.syncNow();
        if (res?.legacyHold) {
          await this.openLegacyOutboxHoldModal();
        } else if (res?.ok) {
          this.toast('Synced cleanly with The Nest.');
          await this.refreshStateFromBackgroundSync();
        } else if (res?.unpaired) {
          this.openSettingsModal();
        }
        break;
      }

      case 'toggle-light-day': {
        if (!caps.canToggleLightDay) {
          this.toast('Light day is reserved for the main student.');
          return;
        }
        const todayIso = isoDateOnly(new Date());
        const nextDate = this.state.profile.lightDayDate === todayIso ? null : todayIso;
        await this.store.saveEntity('profile', { ...this.state.profile, lightDayDate: nextDate }, { entityType: 'profile' });
        this.toast(nextDate ? 'Light day active — keeping today gentle.' : 'Standard 3-slot plan restored.');
        await this.reloadAndRender({ triggerSync: true });
        break;
      }

      case 'shrink-slot': {
        if (this.ctx.shrunkSlots.has(data.slotId)) this.ctx.shrunkSlots.delete(data.slotId);
        else this.ctx.shrunkSlots.add(data.slotId);
        this.render();
        break;
      }

      case 'swap-slot': {
        const idx = Number(data.slotIdx);
        if (!Number.isInteger(idx) || idx < 0) return;
        const plan = buildDailyFocusPlan({
          subjects: this.state.subjects,
          tasks: this.state.tasks,
          reviewers: this.state.reviewers,
          studyItems: this.state.studyItems,
          profile: this.state.profile,
          completedTodayMins: this.ctx.completedTodayMins || 0,
        });
        const swapRes = computeNextSlotSwap(plan.slots, plan.backupSlots, this.ctx.swappedSlots, idx);
        if (!swapRes.changed) {
          this.toast('No other focus backup available.');
          return;
        }
        this.ctx.swappedSlots = swapRes.nextSwaps;
        this.render();
        this.toast('Swapped focus slot.');
        break;
      }

      case 'start-slot': {
        this.activeView = data.view || 'practice';
        if (data.view === 'practice' && data.target) {
          this.ctx.practiceSubjectId = data.target;
          this.ctx.practiceMode = 'recall';
        } else if (data.view === 'studio' && data.target) {
          const rev = this.state.reviewers.find((r) => r.id === data.target);
          this.ctx.activeReviewerId = data.target;
          this.ctx.activeReviewerBaseRevision = rev ? Number(rev.revision || 0) : 0;
          this.ctx.studioDraft = null;
        }
        this.render();
        break;
      }

      case 'resume-last': {
        const r = this.state.profile.lastResume;
        if (!r) return;
        this.activeView = r.view || 'studio';
        if (r.view === 'studio' && r.entityId) {
          const rev = this.state.reviewers.find((x) => x.id === r.entityId);
          this.ctx.activeReviewerId = r.entityId;
          this.ctx.activeReviewerBaseRevision = rev ? Number(rev.revision || 0) : 0;
          this.ctx.studioDraft = null;
        } else if (r.view === 'practice') {
          this.ctx.practiceSubjectId = r.subjectId || 'ALL';
          this.ctx.practiceMode = r.mode || 'recall';
        }
        this.render();
        break;
      }

      case 'practice-subject':
        this.activeView = 'practice';
        this.ctx.practiceSubjectId = data.subjectId || 'ALL';
        this.ctx.practiceMode = 'recall';
        this.ctx.drillIndex = 0;
        this.ctx.drillAnswerShown = false;
        this.render();
        break;

      // Subjects, CHED Science Catalog, Timetable & Exam Dates
      case 'open-ched-catalog':
        this.openChedCatalogModal();
        break;
      case 'new-subject':
        this.openSubjectModal(null);
        break;
      case 'edit-subject':
        this.openSubjectModal(this.state.subjects.find((s) => s.id === data.subjectId) || null);
        break;
      case 'delete-subject': {
        const s = this.state.subjects.find((x) => x.id === data.subjectId);
        if (!s) return;
        this.openConfirmModal(
          `Remove "${s.code || s.title}"?`,
          'Its timetable slots will be removed. Saved reviewers stay accessible under General.',
          async () => {
            await this.store.softDeleteEntity('subjects', s.id, { entityType: 'subject' });
            this.toast('Subject removed.');
            await this.reloadAndRender({ triggerSync: true });
          },
        );
        break;
      }
      case 'add-slot-for':
        this.openSlotModal(data.subjectId);
        break;
      case 'delete-slot': {
        const s = this.state.subjects.find((x) => x.id === data.subjectId);
        if (!s) return;
        const nextSlots = (s.scheduleSlots || []).filter((sl) => sl.id !== data.slotId);
        await this.store.saveEntity('subjects', { ...s, scheduleSlots: nextSlots }, { entityType: 'subject' });
        this.toast('Class slot removed.');
        await this.reloadAndRender({ triggerSync: true });
        break;
      }
      case 'add-exam-for':
        this.openExamModal(data.subjectId);
        break;
      case 'delete-exam': {
        const s = this.state.subjects.find((x) => x.id === data.subjectId);
        if (!s) return;
        const nextExams = (s.examDates || []).filter((ex) => ex.id !== data.examId);
        await this.store.saveEntity('subjects', { ...s, examDates: nextExams }, { entityType: 'subject' });
        this.toast('Exam date removed.');
        await this.reloadAndRender({ triggerSync: true });
        break;
      }

      // Reviewer Studio
      case 'new-blank-reviewer':
        this.ctx.activeReviewerId = null;
        this.ctx.activeReviewerBaseRevision = 0;
        this.ctx.studioDraft = {
          id: null,
          baseRevision: 0,
          title: '',
          subjectId: this.ctx.studioSubjectFilter !== 'ALL' ? this.ctx.studioSubjectFilter : '',
          contentMarkdown: '',
          sourceFileMeta: null,
          extractionWarnings: [],
          completeness: 'complete',
          suggestedCards: [],
        };
        this.render();
        break;
      case 'open-reviewer': {
        const rev = this.state.reviewers.find((r) => r.id === data.reviewerId);
        if (!rev) return;
        this.ctx.activeReviewerId = rev.id;
        this.ctx.activeReviewerBaseRevision = Number(rev.revision || 0);
        this.ctx.studioDraft = null;
        await this.updateLastResume({
          view: 'studio',
          entityId: rev.id,
          title: rev.title,
          detail: 'Compact Reviewer & Formula Sheet',
        });
        this.render();
        break;
      }
      case 'save-reviewer':
        await this.saveActiveReviewer();
        break;
      case 'delete-reviewer': {
        const rev = this.state.reviewers.find((r) => r.id === data.reviewerId);
        if (!rev) return;
        this.openConfirmModal(`Delete "${rev.title}"?`, 'This removes the compact reviewer from your desk.', async () => {
          await this.store.softDeleteEntity('reviewers', rev.id, { entityType: 'reviewer' });
          if (this.ctx.activeReviewerId === rev.id) {
            this.ctx.activeReviewerId = null;
            this.ctx.activeReviewerBaseRevision = null;
            this.ctx.studioDraft = null;
          }
          this.toast('Reviewer deleted.');
          await this.reloadAndRender({ triggerSync: true });
        });
        break;
      }
      case 'send-suggested-cards':
        await this.sendSuggestedCardsToPractice();
        break;
      case 'copy-study-prompt':
        this.openCopyPromptModal();
        break;
      case 'view-notebook-photo':
        await this.openPhotoModal(data.photoKey);
        break;

      // Practice & Formulas
      case 'new-study-item':
        this.openStudyItemModal(null, data.itemType || 'formula');
        break;
      case 'edit-study-item':
        this.openStudyItemModal(this.state.studyItems.find((i) => i.id === data.itemId) || null);
        break;
      case 'delete-study-item': {
        const it = this.state.studyItems.find((i) => i.id === data.itemId);
        if (!it) return;
        this.openConfirmModal('Remove Study Item?', `Remove "${it.prompt.slice(0, 60)}" from your deck?`, async () => {
          await this.store.softDeleteEntity('study_items', it.id, { entityType: 'study_item' });
          this.toast('Study item removed.');
          await this.reloadAndRender({ triggerSync: true });
        });
        break;
      }
      case 'reveal-next-step': {
        const cur = this.ctx.revealedSteps.get(data.itemId) || 0;
        this.ctx.revealedSteps.set(data.itemId, cur + 1);
        this.render();
        break;
      }
      case 'reset-steps':
        this.ctx.revealedSteps.set(data.itemId, 0);
        this.render();
        break;
      case 'toggle-practical':
        if (this.ctx.revealedPracticals.has(data.itemId)) this.ctx.revealedPracticals.delete(data.itemId);
        else this.ctx.revealedPracticals.add(data.itemId);
        this.render();
        break;
      case 'reveal-drill-answer':
        this.ctx.drillAnswerShown = true;
        this.render();
        break;
      case 'next-drill-card':
        this.ctx.drillIndex = (this.ctx.drillIndex || 0) + 1;
        this.ctx.drillAnswerShown = false;
        this.render();
        break;
      case 'rate-item':
      case 'drill-rate': {
        if (!caps.canRateStudyItems) {
          this.toast('Mastery rating is reserved for the main student.');
          return;
        }
        const item = this.state.studyItems.find((i) => i.id === data.itemId);
        if (!item) return;
        const updated = rateStudyItem(item, data.rating, { usedHint: data.usedHint === 'true' });
        await this.store.saveEntity('study_items', updated, { entityType: 'study_item' });
        this.ctx.completedTodayMins += 1;
        await this.updateLastResume({
          view: 'practice',
          subjectId: item.subjectId || 'ALL',
          mode: this.ctx.practiceMode,
          title: `Practice · ${item.prompt.slice(0, 48)}`,
          detail: `Last rated: ${updated.confidence}`,
        });
        if (action === 'drill-rate') {
          this.ctx.drillIndex = (this.ctx.drillIndex || 0) + 1;
          this.ctx.drillAnswerShown = false;
        }
        this.toast(updated.confidence === 'solid' ? 'Marked Solid — nice work!' : 'Saved as Shaky for gentle review.');
        await this.reloadAndRender({ triggerSync: true });
        break;
      }

      // Tasks, Pre-Lab Prep & Lab Reports
      case 'new-task':
        this.openTaskModal(null, 'study');
        break;
      case 'new-lab-report':
        this.openTaskModal(null, 'lab_report');
        break;
      case 'edit-task':
        this.openTaskModal(this.state.tasks.find((t) => t.id === data.taskId) || null);
        break;
      case 'print-lab-report':
        this.openLabReportPrintModal(this.state.tasks.find((t) => t.id === data.taskId) || null);
        break;
      case 'toggle-task': {
        const t = this.state.tasks.find((x) => x.id === data.taskId);
        if (!t) return;
        await this.store.saveEntity('tasks', { ...t, completed: !t.completed }, { entityType: 'task' });
        await this.reloadAndRender({ triggerSync: true });
        break;
      }
      case 'delete-task': {
        const t = this.state.tasks.find((x) => x.id === data.taskId);
        if (!t) return;
        this.openConfirmModal('Remove Task?', `Remove "${t.title}"?`, async () => {
          await this.store.softDeleteEntity('tasks', t.id, { entityType: 'task' });
          this.toast('Task removed.');
          await this.reloadAndRender({ triggerSync: true });
        });
        break;
      }

      // Demo Lesson Planner (7Es Science Default)
      case 'new-lesson':
        this.ctx.activeLessonId = null;
        this.ctx.activeLessonBaseRevision = 0;
        this.ctx.lessonDraft = {
          id: null,
          baseRevision: 0,
          templateType: '7Es',
          title: '',
          topic: '',
          subjectId: '',
          gradeLevel: 'Grade 8',
          schoolHeader: this.state.profile.schoolDefault || '',
          scienceDomain: DEPED_SCIENCE_DOMAINS[0],
          anchoringPhenomenon: '',
          labSafetyPrecautions: '',
          commonMisconceptions: '',
          objectives: '',
          sections: {},
          imsChecklist: [],
          ppstStrands: ['1.1', '4.1'],
        };
        this.render();
        break;
      case 'open-lesson': {
        const lp = this.state.lessonPlans.find((p) => p.id === data.lessonId);
        this.ctx.activeLessonId = data.lessonId;
        this.ctx.activeLessonBaseRevision = lp ? Number(lp.revision || 0) : 0;
        this.ctx.lessonDraft = null;
        this.render();
        break;
      }
      case 'save-lesson':
        await this.saveActiveLessonPlan();
        break;
      case 'delete-lesson': {
        const p = this.state.lessonPlans.find((x) => x.id === data.lessonId);
        if (!p) return;
        this.openConfirmModal('Delete Demo Lesson Plan?', `Remove "${p.title || 'this plan'}"?`, async () => {
          await this.store.softDeleteEntity('lesson_plans', p.id, { entityType: 'lesson_plan' });
          if (this.ctx.activeLessonId === p.id) {
            this.ctx.activeLessonId = null;
            this.ctx.activeLessonBaseRevision = null;
            this.ctx.lessonDraft = null;
          }
          this.toast('Demo lesson plan deleted.');
          await this.reloadAndRender({ triggerSync: true });
        });
        break;
      }
      case 'print-lesson':
        window.print();
        break;

      // Utility Modals
      case 'open-science-ref':
        this.openScienceReferenceModal();
        break;
      case 'open-paste-modal':
        this.openPasteAnnouncementModal();
        break;
      case 'open-focus-modal':
        this.openFocusModal();
        break;
      case 'open-settings-modal':
        this.openSettingsModal();
        break;
      case 'open-search-modal':
        this.openSearchModal();
        break;
    }
  }

  async updateLastResume(lastResume) {
    if (!this.getCapabilities().canUpdateLastResume) return;
    await this.store.saveEntity(
      'profile',
      { ...this.state.profile, lastResume: { ...lastResume, savedAt: new Date().toISOString() } },
      { entityType: 'profile' },
    );
    this.state = await this.store.loadAll();
  }

  async handleStudioFile(file) {
    this.ctx.studioBusy = true;
    this.render();
    try {
      const parsed = await DocumentParser.parseFile(file);
      const extracted = DocumentSummarizer.extractSourceAnchoredReviewer(parsed);
      this.ctx.activeReviewerId = null;
      this.ctx.activeReviewerBaseRevision = 0;
      this.ctx.studioDraft = {
        id: null,
        baseRevision: 0,
        title: extracted.title,
        subjectId: this.ctx.studioSubjectFilter !== 'ALL' ? this.ctx.studioSubjectFilter : '',
        contentMarkdown: extracted.markdown,
        sourceFileMeta: {
          filename: parsed.filename,
          fileType: parsed.fileType,
          totalUnits: parsed.totalUnits,
          unitLabel: parsed.unitLabel,
        },
        completeness: extracted.completeness,
        extractionWarnings: extracted.extractionWarnings,
        suggestedCards: extracted.suggestedCards,
      };
      this.toast(
        extracted.extractionWarnings.length > 0
          ? `Extracted "${parsed.filename}" with ${extracted.extractionWarnings.length} note(s) to check.`
          : `Extracted "${parsed.filename}" offline (${parsed.totalUnits} ${parsed.unitLabel.toLowerCase()}).`,
      );
    } catch (err) {
      this.toast(err?.message || 'Could not extract that file.');
    } finally {
      this.ctx.studioBusy = false;
      this.render();
    }
  }

  async saveActiveReviewer() {
    const title = document.getElementById('studio-rev-title')?.value?.trim();
    const subjectId = document.getElementById('studio-rev-subject')?.value || null;
    const contentMarkdown = document.getElementById('studio-rev-markdown')?.value || '';
    if (!title) {
      this.toast('Give your reviewer a title first.');
      return;
    }
    const base = this.ctx.studioDraft || this.state.reviewers.find((r) => r.id === this.ctx.activeReviewerId) || {};
    const expectedRevision =
      this.ctx.studioDraft?.baseRevision ??
      this.ctx.activeReviewerBaseRevision ??
      (base.id ? Number(base.revision || 0) : 0);
    const record = await this.store.saveEntity(
      'reviewers',
      {
        id: base.id || createId('rev'),
        subjectId,
        title,
        contentMarkdown,
        sourceFileMeta: base.sourceFileMeta || null,
        extractionWarnings: base.extractionWarnings || [],
        completeness: base.completeness || 'complete',
        photoAttachments: base.photoAttachments || [],
      },
      { entityType: 'reviewer', expectedRevision },
    );
    this.ctx.activeReviewerId = record.id;
    this.ctx.activeReviewerBaseRevision = record.revision;
    this.ctx.studioDraft = null;
    await this.updateLastResume({
      view: 'studio',
      entityId: record.id,
      title: record.title,
      detail: 'Compact Reviewer & Formula Sheet',
    });
    this.toast('Compact reviewer saved.');
    await this.reloadAndRender({ triggerSync: true });
  }

  async sendSuggestedCardsToPractice() {
    const cards = this.ctx.studioDraft?.suggestedCards || [];
    if (cards.length === 0) return;
    const subjectId = document.getElementById('studio-rev-subject')?.value || null;
    for (const c of cards) {
      await this.store.saveEntity(
        'study_items',
        {
          id: createId('item'),
          subjectId,
          itemType: c.itemType || 'recall',
          prompt: c.prompt,
          answer: c.answer,
          steps: [],
          sourceSlideRef: c.sourceSlideRef || '',
          confidence: 'new',
          leitnerBox: 1,
          hintCount: 0,
        },
        { entityType: 'study_item' },
      );
    }
    this.ctx.studioDraft.suggestedCards = [];
    this.toast(`Added ${cards.length} source-anchored items to Practice & Formulas.`);
    await this.reloadAndRender({ triggerSync: true });
  }

  readLessonFormIntoDraft() {
    const base = this.ctx.lessonDraft || this.state.lessonPlans.find((p) => p.id === this.ctx.activeLessonId) || {};
    const baseRevision =
      this.ctx.lessonDraft?.baseRevision ??
      this.ctx.activeLessonBaseRevision ??
      (base.id ? Number(base.revision || 0) : 0);
    const sections = { ...(base.sections || {}) };
    document.querySelectorAll('[data-lp-section]').forEach((el) => {
      sections[el.dataset.lpSection] = el.value;
    });
    const ppstStrands = Array.from(document.querySelectorAll('input[name="lp-ppst"]:checked')).map((i) => i.value);
    const imsRaw = document.getElementById('lp-ims')?.value || '';
    const imsChecklist = imsRaw.split('\n').map((s) => s.trim()).filter(Boolean);

    const scienceDomain = document.getElementById('lp-domain')?.value || DEPED_SCIENCE_DOMAINS[0];
    const anchoringPhenomenon = document.getElementById('lp-phenomenon')?.value?.trim() || '';
    const labSafetyPrecautions = document.getElementById('lp-safety')?.value?.trim() || '';
    const commonMisconceptions = document.getElementById('lp-misconceptions')?.value?.trim() || '';
    sections._scienceDomain = scienceDomain;
    sections._anchoringPhenomenon = anchoringPhenomenon;
    sections._labSafetyPrecautions = labSafetyPrecautions;
    sections._commonMisconceptions = commonMisconceptions;

    return {
      ...base,
      baseRevision,
      title: document.getElementById('lp-title')?.value?.trim() || '',
      schoolHeader: document.getElementById('lp-school')?.value?.trim() || '',
      subjectId: document.getElementById('lp-subject')?.value || null,
      gradeLevel: document.getElementById('lp-grade')?.value?.trim() || 'Grade 8',
      topic: document.getElementById('lp-topic')?.value?.trim() || '',
      scienceDomain,
      anchoringPhenomenon,
      labSafetyPrecautions,
      commonMisconceptions,
      objectives: document.getElementById('lp-objectives')?.value?.trim() || '',
      sections,
      imsChecklist,
      ppstStrands,
    };
  }

  async saveActiveLessonPlan() {
    const draft = this.readLessonFormIntoDraft();
    if (!draft.title) {
      this.toast('Add a Science lesson plan title first.');
      return;
    }
    const { baseRevision, revision: _ignoredRev, ...payload } = draft;
    const expectedRevision =
      baseRevision ??
      this.ctx.activeLessonBaseRevision ??
      (payload.id ? Number(this.state.lessonPlans.find((p) => p.id === payload.id)?.revision || 0) : 0);
    const saved = await this.store.saveEntity(
      'lesson_plans',
      {
        ...payload,
        id: payload.id || createId('lp'),
        templateType: payload.templateType || '7Es',
      },
      { entityType: 'lesson_plan', expectedRevision },
    );
    this.ctx.activeLessonId = saved.id;
    this.ctx.activeLessonBaseRevision = saved.revision;
    this.ctx.lessonDraft = null;
    this.toast('Demo lesson plan saved.');
    await this.reloadAndRender({ triggerSync: true });
  }

  // =========================================================================
  // Accessible Modals (Focus Trap + Escape + Backdrop Click)
  // =========================================================================

  openModal(htmlContent, { onMount = null, onClose = null } = {}) {
    this.closeModal();
    const host = document.getElementById('modal-root');
    if (!host) return;
    const prevFocus = document.activeElement;
    host.innerHTML = `<div class="modal-panel">${htmlContent}</div>`;
    host.hidden = false;
    document.body?.classList?.add?.('modal-open');

    const panel = host.querySelector('.modal-panel');
    const heading = panel?.querySelector?.('h1, h2, h3');
    if (heading) {
      if (!heading.id) heading.id = 'modal-panel-title';
      host.setAttribute('aria-labelledby', heading.id);
      host.removeAttribute('aria-label');
    } else {
      host.removeAttribute('aria-labelledby');
      host.setAttribute('aria-label', 'Dialog');
    }
    const getFocusable = () =>
      Array.from(
        panel.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'),
      );

    const onKeyDown = (e) => {
      if (e.key !== 'Tab') return;
      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    const onBackdrop = (e) => {
      if (e.target === host) this.closeModal();
    };
    panel.addEventListener('keydown', onKeyDown);
    host.addEventListener('click', onBackdrop);

    host.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', () => this.closeModal()));
    const firstEl = getFocusable()[0];
    if (firstEl) firstEl.focus();

    this._activeModalCleanup = () => {
      panel.removeEventListener('keydown', onKeyDown);
      host.removeEventListener('click', onBackdrop);
      if (typeof onClose === 'function') onClose();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
    };

    if (typeof onMount === 'function') onMount(panel);
  }

  closeModal() {
    const host = document.getElementById('modal-root');
    if (!host || host.hidden) return;
    host.hidden = true;
    host.innerHTML = '';
    host.removeAttribute('aria-labelledby');
    host.removeAttribute('aria-label');
    document.body?.classList?.remove?.('modal-open');
    if (typeof this._activeModalCleanup === 'function') {
      const fn = this._activeModalCleanup;
      this._activeModalCleanup = null;
      fn();
    }
    if (this._pendingBackgroundRender) {
      this._pendingBackgroundRender = false;
      this.renderAfterBackgroundSync({ draftsAlreadyCaptured: true });
    }
  }

  openConfirmModal(title, message, onConfirm) {
    this.openModal(
      `
      <h2>${escapeHtml(title)}</h2>
      <p class="muted">${escapeHtml(message)}</p>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Cancel</button>
        <button type="button" class="btn btn-danger" id="btn-confirm-ok">Confirm</button>
      </div>`,
      {
        onMount: (panel) => {
          panel.querySelector('#btn-confirm-ok')?.addEventListener('click', async () => {
            this.closeModal();
            await onConfirm();
          });
        },
      },
    );
  }

  openOnboardingModal() {
    if (!this.getCapabilities().canShowOnboarding) return;
    const p = this.state.profile;
    this.openModal(
      `
      <span class="pill pill-green" style="width:fit-content;">BSEd Major in Science</span>
      <h2>Welcome to Pedagogo Desk</h2>
      <p class="muted">Your private, offline-first study workspace built specifically for a BSEd Science college student — zero sample clutter, editable anytime.</p>
      <form id="form-onboarding" class="stack">
        <div class="field">
          <label for="ob-name">Your first name (for greetings)</label>
          <input id="ob-name" class="input" type="text" value="${escapeHtml(p.displayName || '')}" placeholder="e.g., Thea">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ob-sem">Current Semester</label>
            <input id="ob-sem" class="input" type="text" value="${escapeHtml(p.semesterLabel || '1st Sem · BSEd Science')}" placeholder="e.g., 1st Sem 2026–2027">
          </div>
          <div class="field">
            <label for="ob-goal">Semester Goal Line</label>
            <input id="ob-goal" class="input" type="text" value="${escapeHtml(p.semesterGoal || 'BSEd Science · Future Science Educator')}">
          </div>
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="submit" class="btn" data-ob-next="blank">Start Blank</button>
          <button type="submit" class="btn btn-primary" data-ob-next="catalog">Pick My Science Subjects →</button>
        </div>
      </form>`,
      {
        onMount: (panel) => {
          let nextAction = 'catalog';
          panel.querySelectorAll('[data-ob-next]').forEach((b) => {
            b.addEventListener('click', () => {
              nextAction = b.dataset.obNext || 'blank';
            });
          });
          panel.querySelector('#form-onboarding')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            await this.store.saveEntity(
              'profile',
              {
                ...this.state.profile,
                displayName: panel.querySelector('#ob-name')?.value?.trim() || '',
                degreeTrack: 'BSED_SCIENCE',
                semesterLabel: panel.querySelector('#ob-sem')?.value?.trim() || 'Current Semester',
                semesterGoal: panel.querySelector('#ob-goal')?.value?.trim() || 'BSEd Science · Future Science Educator',
                onboardingCompleted: true,
              },
              { entityType: 'profile' },
            );
            this.closeModal();
            this.toast('BSEd Science workspace ready — welcome!');
            await this.reloadAndRender({ triggerSync: true });
            if (nextAction === 'catalog') {
              this.openChedCatalogModal();
            }
          });
        },
      },
    );
  }

  openChedCatalogModal() {
    const existingCodes = new Set(this.state.subjects.map((s) => String(s.code || '').toUpperCase()));
    const groupsHtml = BSED_SCIENCE_BRANCHES.filter((b) => b.id !== 'general')
      .map((branch) => {
        const items = CHED_BSED_SCIENCE_CATALOG.filter((c) => c.branch === branch.id);
        if (items.length === 0) return '';
        return `
          <div class="stack" style="gap:6px;">
            <strong style="font-size:0.88rem;color:var(--study-on-accent-soft);">${escapeHtml(branch.label)}</strong>
            <div class="grid-2" style="gap:8px;">
              ${items
                .map((item) => {
                  const already = existingCodes.has(item.code.toUpperCase());
                  return `
                    <label class="slot-card" style="padding:8px 10px;cursor:pointer;${already ? 'opacity:0.6;' : ''}">
                      <span class="row" style="align-items:flex-start;flex-wrap:nowrap;gap:8px;">
                        <input type="checkbox" name="ched-course" value="${escapeHtml(item.code)}" ${already ? 'disabled checked' : ''}>
                        <span>
                          <strong>${escapeHtml(item.code)}</strong> ${item.hasLab ? '<span class="pill pill-warn" style="font-size:0.68rem;padding:1px 6px;">Lec+Lab</span>' : ''}<br>
                          <span class="muted" style="font-size:0.8rem;">${escapeHtml(item.title)}</span>
                        </span>
                      </span>
                    </label>`;
                })
                .join('')}
            </div>
          </div>`;
      })
      .join('');

    this.openModal(
      `
      <span class="pill pill-green" style="width:fit-content;">CHED CMO No. 75, s. 2017</span>
      <h2>Pick Your BSEd Science Major Subjects</h2>
      <p class="muted">Check only the subjects you are taking this semester — all course codes and titles stay 100% editable afterwards.</p>
      <form id="form-ched-catalog" class="stack" style="max-height:58dvh;overflow-y:auto;padding-right:4px;">
        ${groupsHtml}
      </form>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Cancel</button>
        <button type="button" class="btn btn-primary" id="btn-add-ched-selected">Add Selected Subjects</button>
      </div>`,
      {
        onMount: (panel) => {
          panel.querySelector('#btn-add-ched-selected')?.addEventListener('click', async () => {
            const picked = Array.from(panel.querySelectorAll('input[name="ched-course"]:checked:not(:disabled)')).map(
              (el) => el.value,
            );
            if (picked.length === 0) {
              this.closeModal();
              return;
            }
            for (const code of picked) {
              const meta = CHED_BSED_SCIENCE_CATALOG.find((c) => c.code === code);
              if (!meta) continue;
              await this.store.saveEntity(
                'subjects',
                {
                  id: createId('sub'),
                  code: meta.code,
                  title: meta.title,
                  scienceBranch: meta.branch,
                  colorToken: meta.colorToken,
                  instructor: '',
                  scheduleSlots: [],
                  examDates: [],
                },
                { entityType: 'subject' },
              );
            }
            this.closeModal();
            this.activeView = 'subjects';
            this.toast(`Added ${picked.length} BSEd Science subject${picked.length === 1 ? '' : 's'}!`);
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openSubjectModal(existing) {
    const colorOpts = SUBJECT_COLOR_PALETTE.map(
      (c) => `<option value="${c.id}" ${(existing?.colorToken || 'green') === c.id ? 'selected' : ''}>${c.label}</option>`,
    ).join('');
    const branchOpts = BSED_SCIENCE_BRANCHES.map(
      (b) => `<option value="${b.id}" ${(existing?.scienceBranch || 'biology') === b.id ? 'selected' : ''}>${escapeHtml(b.label)}</option>`,
    ).join('');
    this.openModal(
      `
      <h2>${existing ? 'Edit Science Subject' : 'Add Science Subject'}</h2>
      <form id="form-subject" class="stack">
        <div class="grid-2">
          <div class="field">
            <label for="sub-code">Subject Code</label>
            <input id="sub-code" class="input" required value="${escapeHtml(existing?.code || '')}" placeholder="e.g., CHEM 101 / BIO 201">
          </div>
          <div class="field">
            <label for="sub-branch">Science Discipline</label>
            <select id="sub-branch" class="select">${branchOpts}</select>
          </div>
        </div>
        <div class="field">
          <label for="sub-title">Subject Title</label>
          <input id="sub-title" class="input" required value="${escapeHtml(existing?.title || '')}" placeholder="e.g., Inorganic Chemistry / General Zoology">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="sub-inst">Instructor (Optional)</label>
            <input id="sub-inst" class="input" value="${escapeHtml(existing?.instructor || '')}" placeholder="Prof. Name">
          </div>
          <div class="field">
            <label for="sub-color">Color Pill</label>
            <select id="sub-color" class="select">${colorOpts}</select>
          </div>
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="button" class="btn" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">Save Subject</button>
        </div>
      </form>`,
      {
        onMount: (panel) => {
          const branchSel = panel.querySelector('#sub-branch');
          const colorSel = panel.querySelector('#sub-color');
          branchSel?.addEventListener('change', () => {
            const match = BSED_SCIENCE_BRANCHES.find((b) => b.id === branchSel.value);
            if (match && colorSel) colorSel.value = match.colorToken;
          });
          panel.querySelector('#form-subject')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            await this.store.saveEntity(
              'subjects',
              {
                id: existing?.id || createId('sub'),
                code: panel.querySelector('#sub-code').value.trim(),
                title: panel.querySelector('#sub-title').value.trim(),
                scienceBranch: panel.querySelector('#sub-branch').value || 'biology',
                colorToken: panel.querySelector('#sub-color').value,
                instructor: panel.querySelector('#sub-inst').value.trim(),
                scheduleSlots: existing?.scheduleSlots || [],
                examDates: existing?.examDates || [],
              },
              { entityType: 'subject' },
            );
            this.closeModal();
            this.toast('Science subject saved.');
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openSlotModal(subjectId) {
    const subj = this.state.subjects.find((s) => s.id === subjectId);
    if (!subj) return;
    this.openModal(
      `
      <h2>Add Lecture or Lab Time · ${escapeHtml(subj.code)}</h2>
      <form id="form-slot" class="stack">
        <div class="grid-2">
          <div class="field">
            <label for="slot-day">Day of Week</label>
            <select id="slot-day" class="select">
              <option value="1">Monday</option><option value="2">Tuesday</option><option value="3">Wednesday</option>
              <option value="4">Thursday</option><option value="5">Friday</option><option value="6">Saturday</option><option value="7">Sunday</option>
            </select>
          </div>
          <div class="field">
            <label for="slot-kind">Session Type</label>
            <select id="slot-kind" class="select">
              <option value="lecture">Lecture (Lec)</option>
              <option value="lab">Laboratory (Lab)</option>
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="slot-start">Start Time</label>
            <input id="slot-start" class="input" type="time" value="08:30" required>
          </div>
          <div class="field">
            <label for="slot-end">End Time</label>
            <input id="slot-end" class="input" type="time" value="10:00" required>
          </div>
        </div>
        <div class="field">
          <label for="slot-room">Room / Laboratory</label>
          <input id="slot-room" class="input" placeholder="e.g., Chem Lab 2 / Bio Room 304">
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="button" class="btn" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">Add Slot</button>
        </div>
      </form>`,
      {
        onMount: (panel) => {
          panel.querySelector('#form-slot')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const [sh, sm] = panel.querySelector('#slot-start').value.split(':').map(Number);
            const [eh, em] = panel.querySelector('#slot-end').value.split(':').map(Number);
            const nextSlots = [
              ...(subj.scheduleSlots || []),
              {
                id: createId('slot'),
                dayOfWeek: Number(panel.querySelector('#slot-day').value),
                slotKind: panel.querySelector('#slot-kind').value === 'lab' ? 'lab' : 'lecture',
                startHour: sh,
                startMinute: sm,
                endHour: eh,
                endMinute: em,
                room: panel.querySelector('#slot-room').value.trim(),
              },
            ];
            await this.store.saveEntity('subjects', { ...subj, scheduleSlots: nextSlots }, { entityType: 'subject' });
            this.closeModal();
            this.toast('Class time added.');
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openExamModal(subjectId) {
    const subj = this.state.subjects.find((s) => s.id === subjectId);
    if (!subj) return;
    this.openModal(
      `
      <h2>Add Quiz or Exam · ${escapeHtml(subj.code)}</h2>
      <form id="form-exam" class="stack">
        <div class="field">
          <label for="exam-title">Quiz / Exam Title</label>
          <input id="exam-title" class="input" required placeholder="e.g., Midterm Exam / Quiz 2">
        </div>
        <div class="field">
          <label for="exam-date">Exam Date</label>
          <input id="exam-date" class="input" type="date" required value="${isoDateOnly(new Date(Date.now() + 5 * 86400000))}">
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="button" class="btn" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">Save Exam Date</button>
        </div>
      </form>`,
      {
        onMount: (panel) => {
          panel.querySelector('#form-exam')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const nextExams = [
              ...(subj.examDates || []),
              {
                id: createId('ex'),
                title: panel.querySelector('#exam-title').value.trim(),
                date: panel.querySelector('#exam-date').value,
              },
            ];
            await this.store.saveEntity('subjects', { ...subj, examDates: nextExams }, { entityType: 'subject' });
            this.closeModal();
            this.toast('Exam sprint scheduled calmly.');
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openStudyItemModal(existing, defaultType = 'formula') {
    const type = existing?.itemType || defaultType;
    const toolbar = SCIENCE_SYMBOL_TOOLBAR.map(
      (sym) => `<button type="button" class="sym-btn" data-modal-sym="${escapeHtml(sym.insert)}" title="${escapeHtml(sym.title)}">${escapeHtml(sym.label)}</button>`,
    ).join('');
    const allPhotos = this.state.reviewers.flatMap((r) =>
      (r.photoAttachments || []).map((p) => ({ ...p, reviewerTitle: r.title })),
    );

    this.openModal(
      `
      <h2>${existing ? 'Edit Science Study Item' : 'Add Science Study Item'}</h2>
      <form id="form-study-item" class="stack">
        <div class="grid-2">
          <div class="field">
            <label for="si-type">Mode / Type</label>
            <select id="si-type" class="select">
              <option value="formula" ${type === 'formula' ? 'selected' : ''}>Science Law / Equation Card</option>
              <option value="worked_example" ${type === 'worked_example' ? 'selected' : ''}>Step-by-Step Worked Example</option>
              <option value="recall" ${type === 'recall' ? 'selected' : ''}>Concept / Quiz Recall Card</option>
              <option value="specimen_id" ${type === 'specimen_id' ? 'selected' : ''}>Lab Practical / Specimen ID Card</option>
            </select>
          </div>
          <div class="field">
            <label for="si-subject">Science Subject</label>
            <select id="si-subject" class="select">
              <option value="">General Science</option>
              ${this.state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${(existing?.subjectId || this.ctx.practiceSubjectId) === s.id ? 'selected' : ''}>${escapeHtml(s.code)} — ${escapeHtml(s.title)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="si-prompt">Question, Specimen Prompt, or Problem Statement</label>
          <textarea id="si-prompt" class="textarea" required style="min-height:74px;" placeholder="e.g., Find moles of H2SO4 in 49.04 g / Identify the organelle labeled A in onion root tip">${escapeHtml(existing?.prompt || '')}</textarea>
        </div>
        <div class="field">
          <label for="si-answer">Equation, Answer, Specimen ID, or Steps (for Worked Examples, 1 step per line)</label>
          <div class="symbol-toolbar">${toolbar}</div>
          <textarea id="si-answer" class="textarea" required style="min-height:110px;" placeholder="e.g., 2H2(g) + O2(g) -> 2H2O(l)  or  PV = nRT  or  *Mitosis — Metaphase*">${escapeHtml(type === 'worked_example' && Array.isArray(existing?.steps) && existing.steps.length ? existing.steps.join('\n') : existing?.answer || '')}</textarea>
        </div>
        ${
          allPhotos.length > 0
            ? `
            <div class="field">
              <label for="si-photo">Link Synced Specimen / Lab Photo (Optional — for Lab Practical ID)</label>
              <select id="si-photo" class="select">
                <option value="">None</option>
                ${allPhotos
                  .map(
                    (ph) =>
                      `<option value="${escapeHtml(ph.objectKey)}" ${existing?.photoAttachment?.objectKey === ph.objectKey ? 'selected' : ''}>${escapeHtml(ph.caption || 'Photo')} · ${escapeHtml(ph.reviewerTitle)} (${Math.max(1, Math.round((ph.bytes || 0) / 1024))} KB)</option>`,
                  )
                  .join('')}
              </select>
            </div>`
            : ''
        }
        <div class="field">
          <label for="si-source">Source Slide / Lab Manual Page (Optional)</label>
          <input id="si-source" class="input" value="${escapeHtml(existing?.sourceSlideRef || '')}" placeholder="e.g., [Slide 4] or Lab Manual Exp. 3">
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="button" class="btn" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">Save Study Item</button>
        </div>
      </form>`,
      {
        onMount: (panel) => {
          panel.querySelectorAll('[data-modal-sym]').forEach((b) => {
            b.addEventListener('click', () => {
              const ta = panel.querySelector('#si-answer');
              const s = b.dataset.modalSym || '';
              const start = ta.selectionStart ?? ta.value.length;
              ta.value = ta.value.slice(0, start) + s + ta.value.slice(ta.selectionEnd ?? start);
              ta.focus();
            });
          });
          panel.querySelector('#form-study-item')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const chosenType = panel.querySelector('#si-type').value;
            const ansRaw = panel.querySelector('#si-answer').value.trim();
            const steps = chosenType === 'worked_example' ? ansRaw.split('\n').map((x) => x.trim()).filter(Boolean) : [];
            const chosenPhotoKey = panel.querySelector('#si-photo')?.value || '';
            const chosenPhoto = chosenPhotoKey ? allPhotos.find((p) => p.objectKey === chosenPhotoKey) || existing?.photoAttachment || null : null;
            await this.store.saveEntity(
              'study_items',
              {
                id: existing?.id || createId('item'),
                subjectId: panel.querySelector('#si-subject').value || null,
                itemType: chosenType,
                prompt: panel.querySelector('#si-prompt').value.trim(),
                answer: ansRaw,
                steps,
                photoAttachment: chosenPhoto
                  ? { objectKey: chosenPhoto.objectKey, bytes: chosenPhoto.bytes, caption: chosenPhoto.caption }
                  : null,
                sourceSlideRef: panel.querySelector('#si-source').value.trim(),
                confidence: existing?.confidence || 'new',
                leitnerBox: existing?.leitnerBox || 1,
                hintCount: existing?.hintCount || 0,
              },
              { entityType: 'study_item' },
            );
            this.closeModal();
            this.toast('Science study item saved.');
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openTaskModal(existing, defaultKind = 'study') {
    const initKind = existing?.taskKind || defaultKind || 'study';
    const labFieldsHtml = LAB_REPORT_TEMPLATE_SECTIONS.map(
      (sec) => `
        <div class="field">
          <label for="lr-${escapeHtml(sec.key)}">${escapeHtml(sec.label)}</label>
          <textarea id="lr-${escapeHtml(sec.key)}" class="textarea" data-lab-sec="${escapeHtml(sec.key)}" style="min-height:66px;">${escapeHtml(existing?.labReport?.[sec.key] || '')}</textarea>
        </div>`,
    ).join('');

    this.openModal(
      `
      <h2>${existing ? 'Edit Science Task / Lab' : initKind === 'lab_report' ? 'New Lab Prep / Lab Report' : 'Add Science Task'}</h2>
      <form id="form-task" class="stack">
        <div class="grid-2">
          <div class="field">
            <label for="t-kind">Type</label>
            <select id="t-kind" class="select">
              <option value="study" ${initKind === 'study' ? 'selected' : ''}>Study Assignment / Reading</option>
              <option value="lab_prep" ${initKind === 'lab_prep' ? 'selected' : ''}>Pre-Lab Prep &amp; PPE Checklist</option>
              <option value="lab_report" ${initKind === 'lab_report' ? 'selected' : ''}>Structured Lab Report Draft</option>
            </select>
          </div>
          <div class="field">
            <label for="t-subject">Science Subject</label>
            <select id="t-subject" class="select">
              <option value="">General Science</option>
              ${this.state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${existing?.subjectId === s.id ? 'selected' : ''}>${escapeHtml(s.code)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="t-title">Title</label>
          <input id="t-title" class="input" required value="${escapeHtml(existing?.title || '')}" placeholder="e.g., Exp. 3 Acid-Base Titration Lab Report">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="t-due">Due Date</label>
            <input id="t-due" class="input" type="date" value="${escapeHtml(existing?.dueAt ? String(existing.dueAt).slice(0, 10) : '')}">
          </div>
          <div class="field">
            <label for="t-mins">Est. Minutes</label>
            <input id="t-mins" class="input" type="number" min="5" max="240" value="${Number(existing?.estimatedMinutes || (initKind === 'lab_report' ? 45 : 20))}">
          </div>
        </div>
        <div class="field">
          <div class="row-between">
            <label for="t-mats">Materials / Lab Apparatus / PPE (comma-separated)</label>
            <button type="button" class="btn btn-soft btn-sm" id="btn-fill-prelab">Fill Pre-Lab Safety PPE</button>
          </div>
          <input id="t-mats" class="input" value="${escapeHtml((existing?.materials || []).join(', '))}" placeholder="e.g., lab gown, goggles, titration flask, lab manual">
        </div>
        <div class="field">
          <label for="t-notes">Quick Notes</label>
          <textarea id="t-notes" class="textarea" style="min-height:66px;">${escapeHtml(existing?.notes || '')}</textarea>
        </div>
        <div id="lab-report-fields" class="stack" ${initKind === 'lab_report' ? '' : 'hidden'}>
          <h3>Lab Report Draft Sections</h3>
          ${labFieldsHtml}
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="button" class="btn" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">Save</button>
        </div>
      </form>`,
      {
        onMount: (panel) => {
          const kindSel = panel.querySelector('#t-kind');
          const labBox = panel.querySelector('#lab-report-fields');
          const matsInput = panel.querySelector('#t-mats');
          kindSel?.addEventListener('change', () => {
            if (labBox) labBox.hidden = kindSel.value !== 'lab_report';
          });
          panel.querySelector('#btn-fill-prelab')?.addEventListener('click', () => {
            if (matsInput) matsInput.value = PRE_LAB_SAFETY_DEFAULTS.join(', ');
          });
          panel.querySelector('#form-task')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const subId = panel.querySelector('#t-subject').value || null;
            const subj = this.state.subjects.find((s) => s.id === subId);
            const dueVal = panel.querySelector('#t-due').value;
            const mats = panel.querySelector('#t-mats').value.split(',').map((m) => m.trim()).filter(Boolean);
            const taskKind = panel.querySelector('#t-kind').value || 'study';
            const labReport = {};
            if (taskKind === 'lab_report') {
              panel.querySelectorAll('[data-lab-sec]').forEach((el) => {
                labReport[el.dataset.labSec] = el.value.trim();
              });
            }
            await this.store.saveEntity(
              'tasks',
              {
                id: existing?.id || createId('tsk'),
                subjectId: subId,
                subjectCode: subj?.code || 'Science',
                taskKind,
                title: panel.querySelector('#t-title').value.trim(),
                dueAt: dueVal ? `${dueVal}T23:59:00.000Z` : null,
                estimatedMinutes: Number(panel.querySelector('#t-mins').value || 20),
                materials: mats,
                labReport: taskKind === 'lab_report' ? labReport : undefined,
                notes: panel.querySelector('#t-notes').value.trim(),
                completed: Boolean(existing?.completed),
              },
              { entityType: 'task' },
            );
            this.closeModal();
            this.toast(taskKind === 'lab_report' ? 'Lab report saved.' : 'Task saved.');
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openLabReportPrintModal(task) {
    if (!task) return;
    const subj = this.state.subjects.find((s) => s.id === task.subjectId);
    const sections = LAB_REPORT_TEMPLATE_SECTIONS.map(
      (sec) => `
        <div class="stack" style="gap:4px;">
          <strong>${escapeHtml(sec.label)}</strong>
          <div class="prose-body">${renderRichStudyMarkdown(task.labReport?.[sec.key] || '—')}</div>
        </div>`,
    ).join('');
    let fallbackTimer = null;
    const cleanupPrint = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      window.removeEventListener('afterprint', cleanupPrint);
      document.body.classList.remove('printing-modal');
    };
    this.openModal(
      `
      <span class="pill pill-green" style="width:fit-content;">${escapeHtml(subj?.code || task.subjectCode || 'Science Lab Report')}</span>
      <h2>${escapeHtml(task.title)}</h2>
      <p class="muted">${escapeHtml(this.state.profile.displayName || 'BSEd Science Student')} · ${escapeHtml(this.state.profile.schoolDefault || 'BSEd Major in Science')}</p>
      <div class="stack" style="gap:10px;border-top:1px solid var(--nest-border);padding-top:10px;">
        ${sections}
      </div>
      <div class="row no-print" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Close</button>
        <button type="button" class="btn btn-primary" id="btn-print-lab-now">Print / Save PDF</button>
      </div>`,
      {
        onMount: (panel) => {
          panel.querySelector('#btn-print-lab-now')?.addEventListener('click', () => {
            cleanupPrint();
            document.body.classList.add('printing-modal');
            // Fallback in case afterprint never fires (some mobile browsers)
            fallbackTimer = setTimeout(cleanupPrint, 60000);
            window.addEventListener('afterprint', cleanupPrint, { once: true });
            try {
              window.print();
            } catch {
              cleanupPrint();
            }
          });
        },
        onClose: () => cleanupPrint(),
      },
    );
  }

  /** Instant Offline Science Reference Overlay (Periodic Table + Molar Mass + SI Constants + Unit Converter) */
  openScienceReferenceModal() {
    const renderPeriodicRows = (q) => {
      const list = searchPeriodicElements(q).slice(0, 36);
      if (list.length === 0) return '<p class="muted">No matching element found.</p>';
      return `<div class="ptable-grid">${list
        .map(
          (el) => `
            <div class="ptable-cell">
              <div class="row-between" style="font-size:0.72rem;color:var(--nest-muted);"><span>${el.number}</span><span>${el.mass}</span></div>
              <strong style="font-size:1.1rem;color:var(--study-on-accent-soft);">${escapeHtml(el.symbol)}</strong>
              <div style="font-size:0.74rem;line-height:1.2;">${escapeHtml(el.name)}</div>
            </div>`,
        )
        .join('')}</div>`;
    };

    const constantsHtml = SCIENCE_CONSTANTS.map(
      (c) => `
        <div class="slot-card" style="padding:8px 12px;">
          <div>
            <strong>${escapeHtml(c.symbol)}</strong> — ${escapeHtml(c.name)}
          </div>
          <code class="inline-code">${escapeHtml(c.value)}</code>
        </div>`,
    ).join('');

    this.openModal(
      `
      <div class="row-between">
        <div>
          <span class="pill pill-green">100% Offline Science Reference</span>
          <h2 style="margin-top:4px;">Periodic Table, Molar Mass &amp; Constants</h2>
        </div>
        <button type="button" class="btn btn-sm" data-close-modal>Close</button>
      </div>

      <div class="seg-tabs" role="tablist" aria-label="Science reference tabs">
        <button type="button" class="seg-tab" role="tab" aria-selected="true" data-ref-tab="periodic">Periodic Table &amp; Molar Mass</button>
        <button type="button" class="seg-tab" role="tab" aria-selected="false" data-ref-tab="units">SI Constants &amp; Unit Converter</button>
      </div>

      <div id="ref-pane-periodic" class="stack">
        <div class="card" style="padding:12px;background:var(--nest-canvas);">
          <label for="ref-molar-input" style="font-weight:700;font-size:0.86rem;">Instant Molar Mass Calculator (g/mol)</label>
          <div class="row">
            <input id="ref-molar-input" class="input" style="flex:1;" value="H2SO4" placeholder="e.g., H2SO4, Ca(OH)2, CuSO4·5H2O, C6H12O6">
          </div>
          <div id="ref-molar-out" class="muted" style="font-size:0.86rem;"></div>
        </div>
        <div class="field">
          <label for="ref-el-search">Search All 118 Elements (symbol, name, atomic #, or category)</label>
          <input id="ref-el-search" class="input" type="search" placeholder="e.g., Na, Carbon, 26, Halogen, Noble Gas…">
        </div>
        <div id="ref-el-list" style="max-height:260px;overflow-y:auto;">${renderPeriodicRows('')}</div>
      </div>

      <div id="ref-pane-units" class="stack" hidden>
        <div class="card" style="padding:12px;background:var(--nest-canvas);">
          <strong style="font-size:0.88rem;">Quick SI Unit Converter</strong>
          <div class="grid-3">
            <select id="ref-u-group" class="select">
              <option value="temperature">Temperature</option>
              <option value="pressure">Pressure</option>
              <option value="energy">Energy</option>
              <option value="mass">Mass</option>
              <option value="volume">Volume</option>
              <option value="length">Length</option>
            </select>
            <input id="ref-u-val" class="input" type="number" step="any" value="25">
            <div id="ref-u-res" class="pill pill-green" style="justify-content:center;font-size:0.95rem;">298.15 K</div>
          </div>
          <div class="grid-2">
            <select id="ref-u-from" class="select"></select>
            <select id="ref-u-to" class="select"></select>
          </div>
        </div>
        <div class="stack" style="max-height:240px;overflow-y:auto;gap:6px;">
          ${constantsHtml}
        </div>
      </div>`,
      {
        onMount: (panel) => {
          const tabs = panel.querySelectorAll('[data-ref-tab]');
          const pPer = panel.querySelector('#ref-pane-periodic');
          const pUni = panel.querySelector('#ref-pane-units');
          tabs.forEach((t) => {
            t.addEventListener('click', () => {
              const chosen = t.dataset.refTab;
              tabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.refTab === chosen)));
              pPer.hidden = chosen !== 'periodic';
              pUni.hidden = chosen !== 'units';
            });
          });

          const molarIn = panel.querySelector('#ref-molar-input');
          const molarOut = panel.querySelector('#ref-molar-out');
          const updateMolar = () => {
            const res = calculateMolarMass(molarIn.value);
            if (!res.ok) {
              molarOut.innerHTML = `<span style="color:var(--nest-danger);">${escapeHtml(res.error)}</span>`;
              return;
            }
            const parts = res.breakdown.map((b) => `${b.symbol}: ${b.count}×${b.atomicMass}`).join(' · ');
            molarOut.innerHTML = `<strong style="color:var(--study-on-accent-soft);font-size:1rem;">${res.molarMass} g/mol</strong> <span class="muted">(${escapeHtml(parts)})</span>`;
          };
          updateMolar();
          molarIn?.addEventListener('input', updateMolar);

          const elSearch = panel.querySelector('#ref-el-search');
          const elList = panel.querySelector('#ref-el-list');
          elSearch?.addEventListener('input', () => {
            elList.innerHTML = renderPeriodicRows(elSearch.value);
          });

          const uGroup = panel.querySelector('#ref-u-group');
          const uFrom = panel.querySelector('#ref-u-from');
          const uTo = panel.querySelector('#ref-u-to');
          const uVal = panel.querySelector('#ref-u-val');
          const uRes = panel.querySelector('#ref-u-res');

          const populateUnits = () => {
            const units = SCIENCE_UNITS_BY_GROUP[uGroup.value] || ['°C', 'K'];
            const opts = units.map((u) => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
            uFrom.innerHTML = opts;
            uTo.innerHTML = opts;
            if (units.length > 1) uTo.value = units[1];
            recalcUnits();
          };
          const recalcUnits = () => {
            const converted = convertScienceUnit(Number(uVal.value), uFrom.value, uTo.value);
            uRes.textContent = converted === null ? '—' : `${converted} ${uTo.value}`;
          };
          populateUnits();
          uGroup?.addEventListener('change', populateUnits);
          uFrom?.addEventListener('change', recalcUnits);
          uTo?.addEventListener('change', recalcUnits);
          uVal?.addEventListener('input', recalcUnits);
        },
      },
    );
  }

  openPasteAnnouncementModal() {
    this.openModal(
      `
      <h2>Paste from Messenger / Google Classroom</h2>
      <p class="muted">Paste raw class GC text below — Pedagogo extracts the subject, deadline, and whether it's a Quiz/Exam or Task automatically offline.</p>
      <div class="field">
        <label for="gc-raw">Class Announcement</label>
        <textarea id="gc-raw" class="textarea" placeholder="e.g., Reminder class: CHEM 101 Quiz 2 on Friday, cover Stoichiometry & Limiting Reactants. Bring lab gown!"></textarea>
      </div>
      <div id="gc-preview" class="notice-info" hidden></div>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Cancel</button>
        <button type="button" class="btn btn-primary" id="btn-gc-save" disabled>Save Extracted Item</button>
      </div>`,
      {
        onMount: (panel) => {
          const ta = panel.querySelector('#gc-raw');
          const prev = panel.querySelector('#gc-preview');
          const saveBtn = panel.querySelector('#btn-gc-save');
          let parsed = null;

          ta?.addEventListener('input', () => {
            parsed = parseMessengerAnnouncement(ta.value, this.state.subjects);
            if (!parsed.title) {
              prev.hidden = true;
              saveBtn.disabled = true;
              return;
            }
            prev.hidden = false;
            saveBtn.disabled = false;
            prev.innerHTML = `<strong>Detected ${parsed.kind === 'exam' ? 'Quiz / Exam' : 'School Task'}:</strong> ${escapeHtml(parsed.title)}<br>Subject: ${escapeHtml(parsed.subjectCode || 'General')} · Date: ${escapeHtml(parsed.dueDate || 'Flexible')}`;
          });

          saveBtn?.addEventListener('click', async () => {
            if (!parsed || !parsed.title) return;
            if (parsed.kind === 'exam' && parsed.subjectId && parsed.dueDate) {
              const subj = this.state.subjects.find((s) => s.id === parsed.subjectId);
              if (subj) {
                const nextExams = [...(subj.examDates || []), { id: createId('ex'), title: parsed.title, date: parsed.dueDate }];
                await this.store.saveEntity('subjects', { ...subj, examDates: nextExams }, { entityType: 'subject' });
                this.closeModal();
                this.toast('Exam date added to your Exam Sprints!');
                await this.reloadAndRender({ triggerSync: true });
                return;
              }
            }
            await this.store.saveEntity(
              'tasks',
              {
                id: createId('tsk'),
                subjectId: parsed.subjectId,
                subjectCode: parsed.subjectCode || 'School',
                title: parsed.title,
                dueAt: parsed.dueDate ? `${parsed.dueDate}T23:59:00.000Z` : null,
                estimatedMinutes: 25,
                materials: [],
                notes: parsed.notes,
                completed: false,
              },
              { entityType: 'task' },
            );
            this.closeModal();
            this.toast('Captured into School Tasks!');
            await this.reloadAndRender({ triggerSync: true });
          });
        },
      },
    );
  }

  openCopyPromptModal() {
    const title = document.getElementById('studio-rev-title')?.value || '';
    const md = document.getElementById('studio-rev-markdown')?.value || '';
    const subId = document.getElementById('studio-rev-subject')?.value || '';
    const subj = this.state.subjects.find((s) => s.id === subId);

    const buildText = (goal) =>
      DocumentSummarizer.buildCopyStudyPrompt({
        title,
        subjectName: subj ? `${subj.code} — ${subj.title}` : '',
        excerpt: md,
        goal,
      });

    this.openModal(
      `
      <h2>Copy Science Study Prompt (\$0 Bridge)</h2>
      <p class="muted">Zero API keys or surprise bills. Copy this accuracy-checked Science prompt and paste into free Gemini or ChatGPT web whenever you want extra help with a tough Chemistry, Biology, Physics, or Earth Science concept.</p>
      <div class="field">
        <label for="cp-goal">What do you need help with?</label>
        <select id="cp-goal" class="select">
          <option value="explain_step_by_step">Explain step-by-step, check units &amp; add classroom analogy</option>
          <option value="worked_example">Generate 2 practice Science worked examples</option>
          <option value="simplify_reviewer">Simplify lecture into Laws, Reactions &amp; Key Terms</option>
        </select>
      </div>
      <div class="field">
        <label for="cp-out">Ready-to-paste prompt</label>
        <textarea id="cp-out" class="textarea" style="min-height:170px;">${escapeHtml(buildText('explain_step_by_step'))}</textarea>
      </div>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Close</button>
        <button type="button" class="btn btn-primary" id="btn-cp-copy">Copy Prompt</button>
      </div>`,
      {
        onMount: (panel) => {
          const sel = panel.querySelector('#cp-goal');
          const out = panel.querySelector('#cp-out');
          sel?.addEventListener('change', () => {
            out.value = buildText(sel.value);
          });
          panel.querySelector('#btn-cp-copy')?.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(out.value);
              this.toast('Study prompt copied to clipboard!');
            } catch {
              out.select();
              this.toast('Selected prompt — press Ctrl+C to copy.');
            }
          });
        },
      },
    );
  }

  openFocusModal() {
    this.openModal(
      `
      <div class="row-between">
        <h2>Focus &amp; Calm Session</h2>
        <button type="button" class="btn btn-sm" id="btn-focus-zen">Zen Fullscreen</button>
      </div>
      <div class="card card-tinted" style="align-items:center;text-align:center;">
        <div id="focus-digits" class="display-title tabular" style="font-size:3rem;">${this.focusCtrl.formatRemaining()}</div>
        <div class="row">
          <button type="button" class="btn btn-sm" data-focus-mins="5">5m</button>
          <button type="button" class="btn btn-sm" data-focus-mins="15">15m</button>
          <button type="button" class="btn btn-sm" data-focus-mins="25">25m</button>
        </div>
        <div class="row" style="margin-top:6px;">
          <button type="button" class="btn btn-primary" id="btn-focus-toggle">${this.focusCtrl.running ? 'Pause' : 'Start'}</button>
          <button type="button" class="btn" id="btn-focus-reset">Reset</button>
        </div>
      </div>
      <div class="row-between">
        <div class="row">
          <span class="muted">Ambient:</span>
          <button type="button" class="btn btn-sm" data-ambient="RAIN">Rain</button>
          <button type="button" class="btn btn-sm" data-ambient="BREEZE">Breeze</button>
          <button type="button" class="btn btn-sm" data-ambient="OFF">Off</button>
        </div>
        <button type="button" class="btn btn-soft btn-sm" id="btn-breath-start">1-Min Breath</button>
      </div>
      <div id="breath-box" class="notice-info" hidden></div>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Close</button>
      </div>`,
      {
        onMount: (panel) => {
          const digits = panel.querySelector('#focus-digits');
          const toggle = panel.querySelector('#btn-focus-toggle');
          const breathBox = panel.querySelector('#breath-box');

          panel.querySelectorAll('[data-focus-mins]').forEach((b) => {
            b.addEventListener('click', () => {
              this.focusCtrl.setMinutes(Number(b.dataset.focusMins));
              digits.textContent = this.focusCtrl.formatRemaining();
              toggle.textContent = 'Start';
            });
          });
          toggle?.addEventListener('click', () => {
            if (this.focusCtrl.running) {
              this.focusCtrl.pause();
              toggle.textContent = 'Start';
            } else {
              toggle.textContent = 'Pause';
              this.focusCtrl.start(
                () => {
                  digits.textContent = this.focusCtrl.formatRemaining();
                },
                (mins) => {
                  this.ctx.completedTodayMins += mins;
                  toggle.textContent = 'Start';
                  this.toast(`Nice ${mins}-min session! Take a gentle break.`);
                  this.render();
                },
              );
            }
          });
          panel.querySelector('#btn-focus-reset')?.addEventListener('click', () => {
            this.focusCtrl.reset();
            digits.textContent = this.focusCtrl.formatRemaining();
            toggle.textContent = 'Start';
          });
          panel.querySelectorAll('[data-ambient]').forEach((b) => {
            b.addEventListener('click', () => {
              const mode = this.focusCtrl.toggleAmbient(b.dataset.ambient);
              this.toast(mode === 'OFF' ? 'Ambient audio off.' : `Ambient ${mode.toLowerCase()} on.`);
            });
          });
          panel.querySelector('#btn-breath-start')?.addEventListener('click', () => {
            breathBox.hidden = false;
            this.focusCtrl.startBreathing(
              (step, left) => {
                breathBox.innerHTML = `<strong>${escapeHtml(step.label)}</strong> · ${left}s<br><span class="muted">${escapeHtml(step.sub)}</span>`;
              },
              () => {
                breathBox.innerHTML = '<strong>Centered &amp; ready.</strong> Take your time.';
              },
            );
          });
          panel.querySelector('#btn-focus-zen')?.addEventListener('click', () => {
            if (!document.fullscreenElement) panel.requestFullscreen?.().catch(() => {});
            else document.exitFullscreen?.().catch(() => {});
          });
        },
        onClose: () => {
          this.focusCtrl.stopBreathing();
          if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        },
      },
    );
  }

  async openPhotoModal(objectKey) {
    this.openModal(
      `
      <h2>Notebook / Whiteboard Photo</h2>
      <div id="photo-view-body" class="notice-info">Loading private photo…</div>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Close</button>
      </div>`,
      {
        onMount: async (panel) => {
          const body = panel.querySelector('#photo-view-body');
          try {
            const url = await this.sync.getNotebookPhotoUrl(objectKey);
            if (!url) throw new Error('Pair with The Nest to view synced photos.');
            body.className = '';
            body.innerHTML = `<img src="${escapeHtml(url)}" alt="Handwritten notebook or whiteboard solution" loading="lazy" decoding="async" style="max-width:100%;border-radius:12px;">`;
          } catch (err) {
            body.className = 'notice-warn';
            body.textContent = err?.message || 'Could not load notebook photo while offline or unpaired.';
          }
        },
      },
    );
  }

  openSearchModal() {
    this.openModal(
      `
      <h2>Quick Search</h2>
      <input id="qs-input" class="input" type="search" placeholder="Search subjects, reviewers, formulas, tasks, lesson plans…">
      <div id="qs-results" class="stack" style="max-height:360px;overflow-y:auto;"></div>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Close</button>
      </div>`,
      {
        onMount: (panel) => {
          const input = panel.querySelector('#qs-input');
          const out = panel.querySelector('#qs-results');
          const runSearch = () => {
            const q = (input.value || '').trim().toLowerCase();
            if (!q) {
              out.innerHTML = '<p class="muted">Type any formula, subject code, topic, or task title.</p>';
              return;
            }
            const hits = [];
            for (const s of this.state.subjects) {
              if (`${s.code} ${s.title}`.toLowerCase().includes(q))
                hits.push({ kind: 'Subject', title: `${s.code} — ${s.title}`, view: 'subjects' });
            }
            for (const r of this.state.reviewers) {
              if (`${r.title} ${r.contentMarkdown}`.toLowerCase().includes(q))
                hits.push({ kind: 'Reviewer', title: r.title, view: 'studio', id: r.id });
            }
            for (const i of this.state.studyItems) {
              if (`${i.prompt} ${i.answer}`.toLowerCase().includes(q))
                hits.push({ kind: i.itemType === 'formula' ? 'Formula' : 'Study Item', title: i.prompt, view: 'practice', subjectId: i.subjectId });
            }
            for (const t of this.state.tasks) {
              if (`${t.title} ${t.notes}`.toLowerCase().includes(q))
                hits.push({ kind: 'Task', title: t.title, view: 'tasks' });
            }
            for (const p of this.state.lessonPlans) {
              if (`${p.title} ${p.topic} ${p.objectives}`.toLowerCase().includes(q))
                hits.push({ kind: 'Lesson Plan', title: p.title, view: 'lesson', id: p.id });
            }

            out.innerHTML =
              hits.length > 0
                ? hits
                    .slice(0, 14)
                    .map(
                      (h, idx) => `
                        <button type="button" class="slot-card" data-hit-idx="${idx}" style="cursor:pointer;text-align:left;width:100%;">
                          <div><span class="pill pill-green">${escapeHtml(h.kind)}</span> <strong style="margin-left:6px;">${escapeHtml(h.title.slice(0, 72))}</strong></div>
                        </button>`,
                    )
                    .join('')
                : '<p class="muted">No matches found.</p>';

            out.querySelectorAll('[data-hit-idx]').forEach((btn) => {
              btn.addEventListener('click', () => {
                const h = hits[Number(btn.dataset.hitIdx)];
                this.closeModal();
                this.activeView = h.view;
                if (h.view === 'studio' && h.id) {
                  const rev = this.state.reviewers.find((r) => r.id === h.id);
                  this.ctx.activeReviewerId = h.id;
                  this.ctx.activeReviewerBaseRevision = rev ? Number(rev.revision || 0) : 0;
                  this.ctx.studioDraft = null;
                } else if (h.view === 'lesson' && h.id) {
                  const lp = this.state.lessonPlans.find((p) => p.id === h.id);
                  this.ctx.activeLessonId = h.id;
                  this.ctx.activeLessonBaseRevision = lp ? Number(lp.revision || 0) : 0;
                  this.ctx.lessonDraft = null;
                } else if (h.view === 'practice' && h.subjectId) {
                  this.ctx.practiceSubjectId = h.subjectId;
                }
                this.render();
              });
            });
          };
          runSearch();
          input?.addEventListener('input', runSearch);
        },
      },
    );
  }

  async openLegacyOutboxHoldModal(info = null) {
    const outbox = await this.store.getOutbox().catch(() => []);
    const pendingCount = Number(info?.pendingCount ?? outbox.length);
    this.openModal(
      `
      <span class="pill pill-warn" style="width:fit-content;">Sync Paused for Review</span>
      <h2>Review Saved Browser Edits</h2>
      <p class="muted">
        This browser holds <strong>${pendingCount}</strong> unsynced study edit(s) from before the 2-role workspace upgrade.
        Save a JSON copy first or clear this old browser queue to sync cleanly with your connected Nest workspace.
      </p>
      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn btn-sm" id="btn-legacy-export">Download JSON First</button>
        <button type="button" class="btn btn-primary btn-sm" id="btn-legacy-clear">Clear Legacy Queue &amp; Sync</button>
      </div>`,
      {
        onMount: (panel) => {
          panel.querySelector('#btn-legacy-export')?.addEventListener('click', async () => {
            try {
              const bundle = await this.sync.exportLegacyOutboxBundle();
              const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `pedagogo-legacy-queue-${isoDateOnly(new Date())}.json`;
              a.click();
              URL.revokeObjectURL(url);
              this.toast('Saved legacy queue JSON copy.');
            } catch (err) {
              this.toast(err?.message || 'Could not export queue.');
            }
          });
          panel.querySelector('#btn-legacy-clear')?.addEventListener('click', async () => {
            const btn = panel.querySelector('#btn-legacy-clear');
            if (btn) btn.disabled = true;
            try {
              const res = await this.sync.clearLegacyOutboxAndSync();
              this.closeModal();
              this.toast(res?.ok ? 'Legacy queue cleared & synced.' : 'Legacy queue cleared.');
              await this.reloadAndRender();
            } catch (err) {
              if (btn) btn.disabled = false;
              this.toast(err?.message || 'Could not clear queue.');
            }
          });
        },
      },
    );
  }

  openSettingsModal() {
    const p = this.state.profile;
    const caps = this.getCapabilities();
    const meta = this.state.syncMeta || {};
    const paired = Boolean(this.syncStatus.paired || meta.pairedAt);
    const pairLabel = meta.pairedLabel || 'Device';
    const ownerLabel = this.sync?.identity?.workspaceOwnerLabel || meta.workspaceOwnerLabel || p.displayName || 'Main Student';
    const localTheme = this.getActiveThemeMode();

    const profileSectionHtml = caps.canEditProfile
      ? `
      <form id="form-settings-profile" class="stack" style="padding:12px;border:1px solid var(--nest-border);border-radius:14px;">
        <h3>2. Profile, Appearance &amp; Rest Cap</h3>
        <div class="grid-2">
          <div class="field">
            <label for="set-name">First Name</label>
            <input id="set-name" class="input" value="${escapeHtml(p.displayName || '')}">
          </div>
          <div class="field">
            <label for="set-sem">Current Semester</label>
            <input id="set-sem" class="input" value="${escapeHtml(p.semesterLabel || 'Current Semester')}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="set-theme">Reading Appearance</label>
            <select id="set-theme" class="select">
              <option value="auto" ${(p.themeMode || 'auto') === 'auto' ? 'selected' : ''}>Auto (Match Device)</option>
              <option value="light" ${p.themeMode === 'light' ? 'selected' : ''}>Paper Light</option>
              <option value="dark" ${p.themeMode === 'dark' ? 'selected' : ''}>Night Study</option>
            </select>
          </div>
          <div class="field">
            <label for="set-goal">Semester Goal Line</label>
            <input id="set-goal" class="input" value="${escapeHtml(p.semesterGoal || '')}">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label for="set-cap">Daily Study Cap (mins)</label>
            <input id="set-cap" class="input" type="number" min="30" max="480" value="${Number(p.dailyStudyCapMins || 120)}">
          </div>
          <div class="field">
            <label for="set-qstart">Quiet Hours Start</label>
            <input id="set-qstart" class="input" type="time" value="${escapeHtml(p.quietHoursStart || '22:00')}">
          </div>
          <div class="field">
            <label for="set-qend">Quiet Hours End</label>
            <input id="set-qend" class="input" type="time" value="${escapeHtml(p.quietHoursEnd || '07:00')}">
          </div>
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="submit" class="btn btn-primary btn-sm">Save Preferences</button>
        </div>
      </form>`
      : `
      <form id="form-helper-theme" class="stack" style="padding:12px;border:1px solid var(--nest-border);border-radius:14px;">
        <h3>2. Workspace Summary &amp; Local Appearance</h3>
        <div class="notice-info">
          <strong>${escapeHtml(ownerLabel)}'s Study Workspace</strong> · ${escapeHtml(p.semesterLabel || 'Current Semester')} · Daily cap ${Number(p.dailyStudyCapMins || 120)} min · Quiet hours ${escapeHtml(p.quietHoursStart || '22:00')}-${escapeHtml(p.quietHoursEnd || '07:00')}.
          <br><span class="muted">Profile settings belong to the main student. Your appearance choice below applies to this browser only.</span>
        </div>
        <div class="field">
          <label for="set-local-theme">Reading Appearance (This Browser)</label>
          <select id="set-local-theme" class="select">
            <option value="auto" ${localTheme === 'auto' ? 'selected' : ''}>Auto (Match Device)</option>
            <option value="light" ${localTheme === 'light' ? 'selected' : ''}>Paper Light</option>
            <option value="dark" ${localTheme === 'dark' ? 'selected' : ''}>Night Study</option>
          </select>
        </div>
        <div class="row" style="justify-content:flex-end;">
          <button type="submit" class="btn btn-primary btn-sm">Save Appearance</button>
        </div>
      </form>`;

    const backupSectionHtml = caps.canManageBackup
      ? `
      <section class="stack" style="padding:12px;border:1px solid var(--nest-border);border-radius:14px;">
        <h3>3. Encrypted Offline Backup (.pedagogo.enc · AES-256-GCM)</h3>
        <div class="field">
          <label for="bk-pass">Passphrase (min 8 chars — never leaves this device)</label>
          <input id="bk-pass" class="input" type="password" placeholder="Enter passphrase to encrypt or restore">
        </div>
        <div class="row">
          <button type="button" class="btn btn-soft btn-sm" id="btn-bk-export">Download Encrypted Backup</button>
          <label class="btn btn-sm" style="cursor:pointer;">
            Restore .pedagogo.enc
            <input id="bk-file-input" type="file" accept=".enc,.json" hidden>
          </label>
        </div>
      </section>`
      : '';

    this.openModal(
      `
      <h2>${caps.canManageBackup ? 'Sync, Encrypted Backup &amp; Settings' : 'Sync &amp; Settings'}</h2>

      ${
        this.sync?.legacyOutboxHold
          ? `<div class="notice-warn row-between">
              <span><strong>Pending legacy queue:</strong> Review old local edits before syncing.</span>
              <button type="button" class="btn btn-sm" id="btn-open-legacy-hold">Review Queue</button>
            </div>`
          : ''
      }

      <section class="stack" style="padding:12px;border:1px solid var(--nest-border);border-radius:14px;">
        <h3>1. The Nest Connection &amp; Shared Device Safety</h3>
        <p class="muted">This browser stays paired via same-origin HttpOnly cookies. On a shared or public computer, use Disconnect &amp; Wipe This Browser before leaving.</p>
        ${
          paired
            ? `<div class="stack">
                <div class="row-between">
                  <span class="pill ${caps.isMain ? 'pill-violet' : 'pill-helper'}">Paired · ${escapeHtml(pairLabel)}</span>
                  <div class="row">
                    <button type="button" class="btn btn-soft btn-sm" id="btn-set-sync">Sync Now</button>
                    <button type="button" class="btn btn-sm" id="btn-set-disconnect">Lock &amp; Disconnect</button>
                  </div>
                </div>
                <div class="row-between" style="padding-top:8px;border-top:1px solid var(--nest-border);">
                  <span class="muted">Shared computer? Remove all cached local data on this browser.</span>
                  <button type="button" class="btn btn-danger btn-sm" id="btn-set-wipe">Disconnect &amp; Wipe This Browser</button>
                </div>
                <div id="wipe-confirm-box" class="notice-warn stack" hidden>
                  <span><strong>Confirm browser wipe:</strong> This signs out this browser and permanently erases all local study records and offline caches stored here. Your synced copy in The Nest remains safe.</span>
                  <div class="row" style="justify-content:flex-end;">
                    <button type="button" class="btn btn-sm" id="btn-wipe-cancel">Cancel</button>
                    <button type="button" class="btn btn-danger btn-sm" id="btn-wipe-confirm">Confirm Wipe &amp; Lock</button>
                  </div>
                </div>
              </div>`
            : `<form id="form-pair" class="row">
                <input id="pair-code-input" class="input" style="flex:1;text-transform:uppercase;letter-spacing:0.12em;" maxlength="8" placeholder="6-CHAR CODE" required>
                <button type="submit" class="btn btn-primary btn-sm">Connect Desk</button>
              </form>`
        }
      </section>

      ${profileSectionHtml}
      ${backupSectionHtml}

      <div class="row" style="justify-content:flex-end;">
        <button type="button" class="btn" data-close-modal>Close</button>
      </div>`,
      {
        onMount: (panel) => {
          panel.querySelector('#btn-open-legacy-hold')?.addEventListener('click', () => {
            void this.openLegacyOutboxHoldModal();
          });
          panel.querySelector('#form-pair')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
              await this.sync.pairWithCode(panel.querySelector('#pair-code-input').value);
              this.closeModal();
              if (this.sync?.legacyOutboxHold) {
                await this.openLegacyOutboxHoldModal();
                return;
              }
              this.toast('Device paired with The Nest!');
              await this.reloadAndRender();
            } catch (err) {
              this.toast(err?.message || 'Pairing failed — check the code.');
            }
          });
          panel.querySelector('#btn-set-sync')?.addEventListener('click', async () => {
            const res = await this.sync.syncNow();
            if (res?.legacyHold) {
              await this.openLegacyOutboxHoldModal();
            } else if (res?.ok) {
              await this.refreshStateFromBackgroundSync();
              this.toast('Sync complete.');
            } else if (res?.offline) {
              this.toast('Offline — edits stay saved locally until you reconnect.');
            } else if (res?.unpaired) {
              this.toast('Connect this desk from The Nest Study Hub first.');
            } else if (!res?.revoked) {
              this.toast(res?.error || 'Sync paused — please retry.');
            }
          });
          panel.querySelector('#btn-set-disconnect')?.addEventListener('click', async () => {
            await this.sync.disconnect();
            this.closeModal();
            this.relock('locked');
          });
          const wipeConfirmBox = panel.querySelector('#wipe-confirm-box');
          panel.querySelector('#btn-set-wipe')?.addEventListener('click', () => {
            if (wipeConfirmBox) wipeConfirmBox.hidden = false;
          });
          panel.querySelector('#btn-wipe-cancel')?.addEventListener('click', () => {
            if (wipeConfirmBox) wipeConfirmBox.hidden = true;
          });
          panel.querySelector('#btn-wipe-confirm')?.addEventListener('click', async () => {
            await this.sync.disconnect({ wipe: true });
            await wipeBrowserData(this.store);
            this.closeModal();
            this.relock('wiped');
          });
          panel.querySelector('#form-helper-theme')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const nextTheme = panel.querySelector('#set-local-theme')?.value || 'auto';
            await this.store.saveSyncMeta({ localThemeMode: nextTheme });
            this.applyTheme(nextTheme);
            this.closeModal();
            this.toast('Local reading appearance saved.');
            await this.reloadAndRender();
          });
          panel.querySelector('#form-settings-profile')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!this.getCapabilities().canEditProfile) return;
            const nextTheme = panel.querySelector('#set-theme')?.value || 'auto';
            await this.store.saveEntity(
              'profile',
              {
                ...this.state.profile,
                displayName: panel.querySelector('#set-name').value.trim(),
                degreeTrack: 'BSED_SCIENCE',
                semesterLabel: panel.querySelector('#set-sem')?.value?.trim() || 'Current Semester',
                themeMode: nextTheme,
                dailyStudyCapMins: Number(panel.querySelector('#set-cap').value || 120),
                quietHoursStart: panel.querySelector('#set-qstart').value || '22:00',
                quietHoursEnd: panel.querySelector('#set-qend').value || '07:00',
                semesterGoal: panel.querySelector('#set-goal').value.trim(),
              },
              { entityType: 'profile' },
            );
            this.applyTheme(nextTheme);
            this.closeModal();
            this.toast('Preferences saved.');
            await this.reloadAndRender({ triggerSync: true });
          });

          if (caps.canManageBackup) {
            panel.querySelector('#btn-bk-export')?.addEventListener('click', async () => {
              if (!this.getCapabilities().canManageBackup) return;
              try {
                const pass = panel.querySelector('#bk-pass').value;
                const snap = await this.store.exportSnapshot();
                const enc = await encryptBackupPayload(snap, pass);
                const blob = new Blob([enc], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `pedagogo-backup-${isoDateOnly(new Date())}.pedagogo.enc`;
                a.click();
                URL.revokeObjectURL(url);
                await this.store.saveSyncMeta({ lastBackupAt: new Date().toISOString() });
                this.toast('Encrypted .pedagogo.enc backup downloaded!');
              } catch (err) {
                this.toast(err?.message || 'Backup export failed.');
              }
            });

            panel.querySelector('#bk-file-input')?.addEventListener('change', async (e) => {
              if (!this.getCapabilities().canManageBackup) return;
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const pass = panel.querySelector('#bk-pass').value;
                const raw = await file.text();
                const snapshot = await decryptBackupPayload(raw, pass);
                await this.store.restoreSnapshot(snapshot);
                this.closeModal();
                this.toast('Study data restored cleanly from encrypted backup!');
                await this.reloadAndRender();
              } catch (err) {
                this.toast(err?.message || 'Could not restore backup.');
              }
            });
          }
        },
      },
    );
  }
}

export async function bootPedagogoApp(options = {}) {
  const app = new PedagogoV2App(options);
  await app.boot();
  return app;
}
