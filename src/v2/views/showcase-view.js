/**
 * Pedagogo Desk V2 — Public Showcase Landing Page & Nest Pairing Unlock Modal
 *
 * Privacy & security invariants:
 * - Contains ZERO personal names, ZERO school info, and ZERO real study records.
 * - Provides NO guest/local bypass: unlocking requires a live 5-minute 6-char code
 *   generated from The Nest Android app (Study Hub -> Connect Laptop).
 * - Loaded strictly by `entry.js` BEFORE `app.js` or `./sw.js` are ever fetched.
 */

import { escapeHtml } from '../../utils/sanitize.js';

export const SHOWCASE_TABS = [
  { id: 'today', label: "Today's Study" },
  { id: 'labs', label: 'Lab Prep & Reports' },
  { id: 'science', label: 'Periodic Table & Formulas' },
  { id: 'studio', label: 'Reviewer Studio' },
  { id: 'lesson', label: '7Es Demo Lesson' },
];

function renderPreviewPanel(tabId) {
  if (tabId === 'labs') {
    return `
      <div class="sc-preview-split">
        <div class="sc-preview-col">
          <h3 class="sc-preview-heading">Pre-lab safety readiness</h3>
          <p class="muted">Review apparatus, PPE, and disposal steps before stepping into the laboratory.</p>
          <ul class="sc-check-list">
            <li>Safety goggles and closed-toe shoes verified</li>
            <li>Reagent bottles checked for molarity and hazard labels</li>
            <li>Acid neutralization and glassware disposal bench located</li>
            <li>Sample titration data table prepared in lab notebook</li>
          </ul>
        </div>
        <div class="sc-preview-col sc-preview-divider">
          <h3 class="sc-preview-heading">Structured IMRAD lab report</h3>
          <p class="muted">Draft observations offline and print cleanly to PDF when complete.</p>
          <dl class="sc-spec-list">
            <div><dt>Title &amp; Purpose</dt><dd>Acid-Base Titration of Unknown Vinegar Concentration</dd></div>
            <div><dt>Materials &amp; Method</dt><dd>25 mL burette, 0.10 M NaOH standard, phenolphthalein indicator</dd></div>
            <div><dt>Results &amp; Error Check</dt><dd>Mean titer 14.20 mL across 3 concordant trials (tabular precision)</dd></div>
          </dl>
        </div>
      </div>
    `;
  }

  if (tabId === 'science') {
    const sampleElements = [
      { n: 1, sym: 'H', name: 'Hydrogen', mass: '1.008' },
      { n: 6, sym: 'C', name: 'Carbon', mass: '12.011' },
      { n: 8, sym: 'O', name: 'Oxygen', mass: '15.999' },
      { n: 11, sym: 'Na', name: 'Sodium', mass: '22.990' },
      { n: 17, sym: 'Cl', name: 'Chlorine', mass: '35.45' },
      { n: 26, sym: 'Fe', name: 'Iron', mass: '55.845' },
    ];
    return `
      <div class="sc-preview-split">
        <div class="sc-preview-col">
          <h3 class="sc-preview-heading">Offline 118-element IUPAC lookup</h3>
          <p class="muted">Search by symbol, element name, or chemical family with zero internet required.</p>
          <div class="sc-elem-grid" aria-label="Sample periodic elements">
            ${sampleElements
              .map(
                (el) => `
                  <div class="sc-elem-tile">
                    <span class="sc-elem-num tabular">${el.n}</span>
                    <strong class="sc-elem-sym">${el.sym}</strong>
                    <span class="sc-elem-name">${el.name}</span>
                    <span class="sc-elem-mass tabular">${el.mass}</span>
                  </div>`,
              )
              .join('')}
          </div>
        </div>
        <div class="sc-preview-col sc-preview-divider">
          <h3 class="sc-preview-heading">Molar mass &amp; equation rendering</h3>
          <p class="muted">Check stoichiometry, unit conversions, and physical laws while studying.</p>
          <div class="formula-callout" style="margin:6px 0;">
            <span class="math-expr">PV = nRT</span>
          </div>
          <div class="sc-calc-row">
            <span>Sample molar mass: <strong>NaCl</strong></span>
            <strong class="tabular">58.44 g/mol</strong>
          </div>
          <div class="sc-calc-row">
            <span>Temperature conversion: <strong>25 °C</strong></span>
            <strong class="tabular">298.15 K</strong>
          </div>
        </div>
      </div>
    `;
  }

  if (tabId === 'studio') {
    return `
      <div class="sc-preview-split">
        <div class="sc-preview-col">
          <h3 class="sc-preview-heading">Source-anchored reviewers</h3>
          <p class="muted">Extract key terms and equations from DOCX, PPTX, or PDF decks locally in the browser.</p>
          <div class="sc-note-excerpt">
            <p><strong>Ideal Gas Law</strong> relates pressure, volume, moles, and Kelvin temperature in one expression. <span class="source-pill">Slide 4</span></p>
            <div class="formula-callout"><span class="math-expr">PV = nRT &nbsp;&nbsp; (R = 0.0821 L·atm/mol·K)</span></div>
            <p class="muted">Always convert Celsius readings to Kelvin before substituting into gas law problems.</p>
          </div>
        </div>
        <div class="sc-preview-col sc-preview-divider">
          <h3 class="sc-preview-heading">Active recall &amp; spaced practice</h3>
          <p class="muted">Turn reviewer formulas into quick recall drills and lab practical prompts.</p>
          <div class="sc-recall-item">
            <span class="muted">Prompt</span>
            <strong>Why must temperature be expressed in Kelvin for Charles's Law?</strong>
          </div>
          <div class="sc-recall-item">
            <span class="muted">Key check</span>
            <span>Absolute zero (0 K) prevents negative or zero denominators in V<sub>1</sub>/T<sub>1</sub> = V<sub>2</sub>/T<sub>2</sub>.</span>
          </div>
        </div>
      </div>
    `;
  }

  if (tabId === 'lesson') {
    const stages = [
      { stage: 'Elicit', detail: 'Quick diagnostic question on crisp vs wilted lettuce leaves in water.' },
      { stage: 'Engage', detail: 'Predict what happens to potato strips placed in pure water vs salt solution.' },
      { stage: 'Explore', detail: 'Measure mass change after 20 minutes and record results in pairs.' },
      { stage: 'Explain', detail: 'Connect semi-permeable membranes and water potential to student data.' },
      { stage: 'Elaborate', detail: 'Relate osmosis to intravenous saline solutions and plant turgor pressure.' },
      { stage: 'Evaluate & Extend', detail: 'Short exit check plus home kitchen observation activity.' },
    ];
    return `
      <div class="sc-lesson-grid">
        <div class="sc-lesson-head">
          <h3 class="sc-preview-heading">7Es Science Demo Lesson: Osmosis in Plant Cells</h3>
          <p class="muted">Structured for practice teaching, instructional materials planning, and clean print-to-PDF handouts.</p>
        </div>
        <ol class="sc-7e-list">
          ${stages
            .map(
              (item) => `
                <li>
                  <strong>${escapeHtml(item.stage)}</strong>
                  <span>${escapeHtml(item.detail)}</span>
                </li>`,
            )
            .join('')}
        </ol>
      </div>
    `;
  }

  // Default: 'today'
  return `
    <div class="sc-preview-split">
      <div class="sc-preview-col">
        <h3 class="sc-preview-heading">Calm daily study focus</h3>
        <p class="muted">Three focused blocks paced against your daily study cap, with quiet hours built in.</p>
        <div class="sc-slot-list">
          <div class="sc-slot-row">
            <div>
              <strong>General Chemistry: Gas Laws drill</strong>
              <div class="muted">Practice 6 worked problems and verify Kelvin conversions</div>
            </div>
            <span class="sc-slot-time tabular">25 min</span>
          </div>
          <div class="sc-slot-row">
            <div>
              <strong>Cell Biology: Pre-lab microscope checklist</strong>
              <div class="muted">Review wet-mount staining steps before afternoon laboratory</div>
            </div>
            <span class="sc-slot-time tabular">15 min</span>
          </div>
          <div class="sc-slot-row">
            <div>
              <strong>Physics Optics: Ray diagram reviewer</strong>
              <div class="muted">Summarize concave mirror focal rules from lecture slides</div>
            </div>
            <span class="sc-slot-time tabular">20 min</span>
          </div>
        </div>
      </div>
      <div class="sc-preview-col sc-preview-divider">
        <h3 class="sc-preview-heading">Built to keep study calm</h3>
        <p class="muted">Offline-first IndexedDB storage keeps every reviewer and schedule available even with weak campus Wi-Fi.</p>
        <dl class="sc-spec-list">
          <div><dt>Daily study cap</dt><dd class="tabular">120 minutes balanced across priority subjects</dd></div>
          <div><dt>Quiet hours</dt><dd class="tabular">22:00 to 07:00 protected for rest</dd></div>
          <div><dt>Cloud sync</dt><dd>Private delta sync exclusively through The Nest</dd></div>
        </dl>
      </div>
    </div>
  `;
}

export function renderShowcaseMarkup({
  activeTab = 'today',
  isDark = false,
  notice = '',
} = {}) {
  const safeTab = SHOWCASE_TABS.some((t) => t.id === activeTab) ? activeTab : 'today';
  const tabsHtml = SHOWCASE_TABS.map(
    (tab) => `
      <button
        type="button"
        class="seg-tab"
        role="tab"
        id="sc-tab-${tab.id}"
        aria-selected="${tab.id === safeTab ? 'true' : 'false'}"
        aria-controls="sc-panel-${tab.id}"
        data-sc-tab="${tab.id}"
      >${escapeHtml(tab.label)}</button>`,
  ).join('');

  return `
    <div class="sc-page">
      <header class="sc-header">
        <div class="sc-header-inner">
          <div class="sc-brand">
            <span class="brand-dot" aria-hidden="true"></span>
            <span class="sc-brand-name">Pedagogo Desk</span>
          </div>
          <div class="sc-header-actions">
            <button type="button" class="btn btn-sm" id="sc-theme-toggle" aria-label="Switch color theme">
              ${isDark ? 'Light Mode' : 'Dark Mode'}
            </button>
            <button type="button" class="btn btn-primary btn-sm" data-open-unlock>
              Unlock with The Nest
            </button>
          </div>
        </div>
      </header>

      <main class="sc-main">
        <section class="sc-hero" aria-labelledby="sc-hero-title">
          <h1 id="sc-hero-title" class="sc-hero-title">A calm study desk for future science educators</h1>
          <p class="sc-hero-copy">
            Organize reviewers, drill science formulas, prepare lab reports, and outline 7Es demo lessons offline. Synced privately through The Nest.
          </p>
          <div class="sc-hero-cta">
            <button type="button" class="btn btn-primary sc-cta-btn" data-open-unlock>
              Unlock with The Nest
            </button>
            <p class="sc-private-note">Private workspace. Access requires a paired phone in The Nest.</p>
          </div>
          ${
            notice
              ? `<div class="notice-warn sc-notice" role="status">${escapeHtml(notice)}</div>`
              : ''
          }
        </section>

        <section class="sc-stage-wrap" aria-label="Workspace preview">
          <div class="sc-stage">
            <div class="sc-stage-bar">
              <div class="seg-tabs" role="tablist" aria-label="Workspace preview sections">
                ${tabsHtml}
              </div>
              <span class="sc-sample-caption">Interactive sample preview</span>
            </div>
            <div
              class="sc-stage-body"
              role="tabpanel"
              id="sc-panel-${safeTab}"
              aria-labelledby="sc-tab-${safeTab}"
            >
              ${renderPreviewPanel(safeTab)}
            </div>
          </div>
        </section>

        <section class="sc-access" aria-labelledby="sc-access-title">
          <h2 id="sc-access-title">Unlock from your phone in three steps</h2>
          <ol class="sc-steps">
            <li>
              <strong>Open The Nest on your phone</strong>
              <p class="muted">Sign in to your Nest space on Android. Master keys are never entered in a web browser.</p>
            </li>
            <li>
              <strong>Create a temporary 6-character code</strong>
              <p class="muted">Go to Study Hub and select Connect Laptop to generate a single-use code valid for 5 minutes.</p>
            </li>
            <li>
              <strong>Enter the code on this browser</strong>
              <p class="muted">Your browser stays paired for offline study and can be disconnected or wiped anytime from Settings.</p>
            </li>
          </ol>
        </section>
      </main>

      <footer class="sc-footer">
        <div class="sc-footer-inner">
          <span>Pedagogo Desk</span>
          <span class="muted">Private companion to The Nest · Offline-first study workspace</span>
        </div>
      </footer>
    </div>
  `;
}

export function mountPublicShowcase({
  rootEl,
  modalRoot,
  notice = '',
  isDark = false,
  onToggleTheme = null,
  onUnlock = null,
} = {}) {
  let activeTab = 'today';
  let currentDark = Boolean(isDark);
  let modalOpen = false;
  let submitting = false;
  let lastTriggerEl = null;

  const closeUnlockModal = () => {
    if (!modalRoot) return;
    modalOpen = false;
    modalRoot.hidden = true;
    modalRoot.removeAttribute('aria-labelledby');
    modalRoot.innerHTML = '';
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
    }
  };

  const openUnlockModal = (triggerEl = null) => {
    if (!modalRoot) return;
    lastTriggerEl = triggerEl || document.activeElement;
    modalOpen = true;
    modalRoot.setAttribute('aria-labelledby', 'unlock-modal-title');
    modalRoot.hidden = false;
    modalRoot.innerHTML = `
      <div class="modal-panel sc-unlock-modal" role="document">
        <div class="row-between">
          <h2 id="unlock-modal-title">Unlock with The Nest</h2>
          <button type="button" class="btn btn-sm" id="btn-unlock-close" aria-label="Close unlock dialog">Close</button>
        </div>
        <p class="muted">
          Open <strong>Study Hub -&gt; Connect Laptop</strong> in The Nest Android app and enter the temporary 6-character code below.
        </p>
        <form id="form-nest-unlock" class="stack" novalidate>
          <div class="field">
            <label for="unlock-code-input">6-character pairing code</label>
            <input
              id="unlock-code-input"
              class="input sc-code-input tabular"
              type="text"
              inputmode="text"
              autocomplete="one-time-code"
              spellcheck="false"
              maxlength="12"
              placeholder="ABC123"
              required
            >
          </div>
          <div class="field">
            <label for="unlock-label-input">Browser name (optional)</label>
            <input
              id="unlock-label-input"
              class="input"
              type="text"
              maxlength="48"
              placeholder="Study Laptop"
            >
          </div>
          <div id="unlock-error" class="notice-warn" role="alert" hidden></div>
          <div class="row" style="justify-content:flex-end;margin-top:4px;">
            <button type="button" class="btn" id="btn-unlock-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-unlock-submit">Unlock Workspace</button>
          </div>
        </form>
      </div>
    `;

    const codeInput = modalRoot.querySelector('#unlock-code-input');
    const labelInput = modalRoot.querySelector('#unlock-label-input');
    const errorBox = modalRoot.querySelector('#unlock-error');
    const submitBtn = modalRoot.querySelector('#btn-unlock-submit');
    const form = modalRoot.querySelector('#form-nest-unlock');

    codeInput?.focus();
    codeInput?.addEventListener('input', () => {
      codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9 -]/g, '');
      if (errorBox) errorBox.hidden = true;
    });

    modalRoot.querySelector('#btn-unlock-close')?.addEventListener('click', closeUnlockModal);
    modalRoot.querySelector('#btn-unlock-cancel')?.addEventListener('click', closeUnlockModal);

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting) return;
      const rawCode = String(codeInput?.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (rawCode.length < 6) {
        if (errorBox) {
          errorBox.textContent = 'Enter the 6-character pairing code from The Nest Study Hub.';
          errorBox.hidden = false;
        }
        codeInput?.focus();
        return;
      }

      submitting = true;
      if (errorBox) errorBox.hidden = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Unlocking...';
      }

      try {
        await onUnlock?.(rawCode, String(labelInput?.value || '').trim() || 'Laptop Browser');
        closeUnlockModal();
      } catch (err) {
        if (errorBox) {
          errorBox.textContent =
            err?.message || 'That code could not be verified. Check the code or generate a new one in The Nest.';
          errorBox.hidden = false;
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Unlock Workspace';
        }
      } finally {
        submitting = false;
      }
    });
  };

  const onKeyDown = (e) => {
    if (!modalOpen) return;
    if (e.key === 'Escape' && !submitting) {
      closeUnlockModal();
      return;
    }
    if (e.key === 'Tab' && modalRoot) {
      const focusables = Array.from(
        modalRoot.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const onBackdropClick = (e) => {
    if (e.target === modalRoot && modalOpen && !submitting) {
      closeUnlockModal();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  modalRoot?.addEventListener('click', onBackdropClick);

  const render = () => {
    if (!rootEl) return;
    rootEl.innerHTML = renderShowcaseMarkup({
      activeTab,
      isDark: currentDark,
      notice,
    });

    const tabButtons = Array.from(rootEl.querySelectorAll('[data-sc-tab]'));
    tabButtons.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.scTab;
        render();
      });
      btn.addEventListener('keydown', (e) => {
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabButtons.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          activeTab = SHOWCASE_TABS[nextIdx].id;
          render();
          rootEl.querySelector(`#sc-tab-${activeTab}`)?.focus();
        }
      });
    });

    rootEl.querySelectorAll('[data-open-unlock]').forEach((btn) => {
      btn.addEventListener('click', () => openUnlockModal(btn));
    });

    rootEl.querySelector('#sc-theme-toggle')?.addEventListener('click', () => {
      currentDark = !currentDark;
      onToggleTheme?.(currentDark ? 'dark' : 'light');
      render();
    });
  };

  render();

  return {
    destroy() {
      closeUnlockModal();
      window.removeEventListener('keydown', onKeyDown);
      modalRoot?.removeEventListener('click', onBackdropClick);
    },
  };
}
