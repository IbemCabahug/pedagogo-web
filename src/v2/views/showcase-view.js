/**
 * Pedagogo Desk V2 — Public Showcase Landing Page & Nest Phone-Code Dialog
 *
 * Design & privacy invariants:
 * - Zero personal names, zero school names, zero real study records.
 * - Zero dark-mode toggle button in the header (follows OS `prefers-color-scheme` automatically).
 * - Concrete, factual copy with zero repeated buzzwords or marketing filler.
 * - Provides NO guest/local bypass: opening the workspace requires a 5-minute 6-char code
 *   generated in The Nest Android app (Study Hub -> Connect Laptop).
 */

import { escapeHtml } from '../../utils/sanitize.js';

export const SHOWCASE_TABS = [
  { id: 'today', label: 'Daily Plan' },
  { id: 'labs', label: 'Lab Prep & Reports' },
  { id: 'science', label: 'Periodic Table' },
  { id: 'studio', label: 'Reviewer Studio' },
  { id: 'lesson', label: '7Es Lesson Sheet' },
];

function renderPreviewPanel(tabId) {
  if (tabId === 'labs') {
    return `
      <div class="sc-preview-split">
        <div class="sc-preview-col">
          <h3 class="sc-preview-heading">Pre-lab safety checklist</h3>
          <p class="muted">Confirm PPE, reagent molarities, and disposal benches before lab starts.</p>
          <ul class="sc-check-list">
            <li>Safety goggles, lab coat, and closed-toe shoes packed</li>
            <li>0.10 M NaOH standard and phenolphthalein labels verified</li>
            <li>Acid neutralization and broken-glass container located</li>
            <li>Three-trial titration table ruled in lab notebook</li>
          </ul>
        </div>
        <div class="sc-preview-col sc-preview-divider">
          <h3 class="sc-preview-heading">IMRAD lab report draft</h3>
          <p class="muted">Write observations in IndexedDB offline and print to PDF when finished.</p>
          <dl class="sc-spec-list">
            <div><dt>Experiment</dt><dd>Acid-Base Titration of Commercial Vinegar</dd></div>
            <div><dt>Apparatus</dt><dd>25 mL burette, 250 mL Erlenmeyer flask, white tile</dd></div>
            <div><dt>Recorded titer</dt><dd class="tabular">14.20 mL mean across 3 concordant trials</dd></div>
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
          <h3 class="sc-preview-heading">118 IUPAC elements stored locally</h3>
          <p class="muted">Filter by atomic number, symbol, name, or family with no internet connection.</p>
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
          <h3 class="sc-preview-heading">Molar mass &amp; SI conversions</h3>
          <p class="muted">Check compound masses, Kelvin offsets, and standard constants while solving.</p>
          <div class="formula-callout" style="margin:6px 0;">
            <span class="math-expr">PV = nRT</span>
          </div>
          <div class="sc-calc-row">
            <span>Molar mass of <strong>NaCl</strong></span>
            <strong class="tabular">58.44 g/mol</strong>
          </div>
          <div class="sc-calc-row">
            <span>Temperature <strong>25 °C</strong></span>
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
          <h3 class="sc-preview-heading">Lecture notes with slide citations</h3>
          <p class="muted">Extract text and formulas from DOCX, PPTX, or PDF files locally inside your browser.</p>
          <div class="sc-note-excerpt prose-body">
            <p><strong>Ideal Gas Law</strong> links pressure, volume, moles, and Kelvin temperature in one expression. <span class="source-pill">Slide 4</span></p>
            <div class="formula-callout"><span class="math-expr">PV = nRT &nbsp;&nbsp; (R = 0.0821 L·atm/mol·K)</span></div>
            <p class="muted">Convert Celsius readings to Kelvin before substituting into gas equations.</p>
          </div>
        </div>
        <div class="sc-preview-col sc-preview-divider">
          <h3 class="sc-preview-heading">Recall &amp; practical prompts</h3>
          <p class="muted">Turn saved equations and specimen notes into short active-recall cards.</p>
          <div class="sc-recall-item">
            <span class="muted">Question</span>
            <strong>Why must temperature use Kelvin in Charles's Law?</strong>
          </div>
          <div class="sc-recall-item">
            <span class="muted">Answer</span>
            <span>Absolute zero (0 K) avoids negative or zero denominators in V<sub>1</sub>/T<sub>1</sub> = V<sub>2</sub>/T<sub>2</sub>.</span>
          </div>
        </div>
      </div>
    `;
  }

  if (tabId === 'lesson') {
    const stages = [
      { stage: 'Elicit', detail: 'Ask why wilted lettuce leaves turn crisp again in cold water.' },
      { stage: 'Engage', detail: 'Predict mass change of potato strips in distilled water vs 10% brine.' },
      { stage: 'Explore', detail: 'Weigh strips before and after 20 minutes and chart class readings.' },
      { stage: 'Explain', detail: 'Link semi-permeable membranes and water potential to the data.' },
      { stage: 'Elaborate', detail: 'Connect osmotic balance to IV saline solutions and plant turgor.' },
      { stage: 'Evaluate & Extend', detail: '5-item exit ticket plus a kitchen salt-curing observation sheet.' },
    ];
    return `
      <div class="sc-lesson-grid">
        <div class="sc-lesson-head">
          <h3 class="sc-preview-heading">7Es Science Demo Lesson: Osmosis in Plant Cells</h3>
          <p class="muted">Formatted for practice teaching, materials checklists, and clean print-to-PDF handouts.</p>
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
        <h3 class="sc-preview-heading">Three study blocks, capped at 120 minutes</h3>
        <p class="muted">Paced against upcoming exam dates with quiet hours from 22:00 to 07:00.</p>
        <div class="sc-slot-list">
          <div class="sc-slot-row">
            <div>
              <strong>General Chemistry: 6 gas-law problems</strong>
              <div class="muted">Worked examples with Kelvin and atm-to-kPa checks</div>
            </div>
            <span class="sc-slot-time tabular">25 min</span>
          </div>
          <div class="sc-slot-row">
            <div>
              <strong>Cell Biology: Wet-mount microscope prep</strong>
              <div class="muted">Review methylene blue staining steps before 1:30 PM lab</div>
            </div>
            <span class="sc-slot-time tabular">15 min</span>
          </div>
          <div class="sc-slot-row">
            <div>
              <strong>Physics Optics: Concave mirror ray diagrams</strong>
              <div class="muted">Summarize focal-point rules from lecture slides 12 to 18</div>
            </div>
            <span class="sc-slot-time tabular">20 min</span>
          </div>
        </div>
      </div>
      <div class="sc-preview-col sc-preview-divider">
        <h3 class="sc-preview-heading">Stored in this browser, backed up encrypted</h3>
        <p class="muted">Reviewers and schedules stay readable in IndexedDB when campus Wi-Fi drops.</p>
        <dl class="sc-spec-list">
          <div><dt>Local storage</dt><dd>IndexedDB across 8 object stores with AES-256-GCM .pedagogo.enc export</dd></div>
          <div><dt>Quiet hours</dt><dd class="tabular">22:00 to 07:00 protected for sleep</dd></div>
          <div><dt>Sync scope</dt><dd>HttpOnly session cookie paired to The Nest only</dd></div>
        </dl>
      </div>
    </div>
  `;
}

export function renderShowcaseMarkup({
  activeTab = 'today',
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
            <button type="button" class="btn btn-primary btn-sm" data-open-connect>
              Sign in with The Nest
            </button>
          </div>
        </div>
      </header>

      <main class="sc-main">
        <section class="sc-hero" aria-labelledby="sc-hero-title">
          <h1 id="sc-hero-title" class="sc-hero-title">A quiet study desk for science majors</h1>
          <p class="sc-hero-copy">
            Keep lecture reviewers, 118 IUPAC elements, lab safety checklists, and 7Es demo lesson sheets offline in your browser, synced only through The Nest.
          </p>
          <div class="sc-hero-cta">
            <button type="button" class="btn btn-primary sc-cta-btn" data-open-connect>
              Connect your phone
            </button>
            <p class="sc-private-note">Private notebook. Public sign-up is disabled.</p>
          </div>
          ${
            notice
              ? `<div class="notice-warn sc-notice" role="status">${escapeHtml(notice)}</div>`
              : ''
          }
        </section>

        <section class="sc-stage-wrap" aria-label="Sample study desk views">
          <div class="sc-stage">
            <div class="sc-stage-bar">
              <div class="seg-tabs" role="tablist" aria-label="Sample desk sections">
                ${tabsHtml}
              </div>
              <span class="sc-sample-caption">Sample textbook data</span>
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
          <h2 id="sc-access-title">How to connect from The Nest</h2>
          <ol class="sc-steps">
            <li>
              <strong>Open The Nest on Android</strong>
              <p class="muted">Your 6-word Nest key stays on your phone and is never typed into a web browser.</p>
            </li>
            <li>
              <strong>Open Study Hub and tap Connect Desk</strong>
              <p class="muted">Generate a single-use 6-character code from your own Nest account that expires after 5 minutes.</p>
            </li>
            <li>
              <strong>Enter the code on this browser</strong>
              <p class="muted">The browser stays paired for up to 30 days of offline study and can be wiped anytime in Settings.</p>
            </li>
          </ol>
        </section>
      </main>

      <footer class="sc-footer">
        <div class="sc-footer-inner">
          <span>Pedagogo Desk</span>
          <span class="muted">Private companion to The Nest · Offline IndexedDB storage</span>
        </div>
      </footer>
    </div>
  `;
}

export function mountPublicShowcase({
  rootEl,
  modalRoot,
  notice = '',
  onConnect = null,
} = {}) {
  let activeTab = 'today';
  let modalOpen = false;
  let submitting = false;
  let lastTriggerEl = null;

  const closeConnectModal = () => {
    if (!modalRoot) return;
    modalOpen = false;
    modalRoot.hidden = true;
    modalRoot.removeAttribute('aria-labelledby');
    modalRoot.innerHTML = '';
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
    }
  };

  const openConnectModal = (triggerEl = null) => {
    if (!modalRoot) return;
    lastTriggerEl = triggerEl || document.activeElement;
    modalOpen = true;
    modalRoot.setAttribute('aria-labelledby', 'connect-modal-title');
    modalRoot.hidden = false;
    modalRoot.innerHTML = `
      <div class="modal-panel sc-unlock-modal" role="document">
        <div class="row-between">
          <h2 id="connect-modal-title">Enter phone code</h2>
          <button type="button" class="btn btn-sm" id="btn-unlock-close" aria-label="Close pairing dialog">Close</button>
        </div>
        <p class="muted">
          In The Nest Android app, open <strong>Study Hub -&gt; Connect Desk</strong> and enter the 6-character code below.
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
            <label for="unlock-label-input">Device label (optional)</label>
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
            <button type="submit" class="btn btn-primary" id="btn-unlock-submit">Open Desk</button>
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

    modalRoot.querySelector('#btn-unlock-close')?.addEventListener('click', closeConnectModal);
    modalRoot.querySelector('#btn-unlock-cancel')?.addEventListener('click', closeConnectModal);

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting) return;
      const rawCode = String(codeInput?.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (rawCode.length < 6) {
        if (errorBox) {
          errorBox.textContent = 'Enter the 6-character code from Study Hub -> Connect Laptop.';
          errorBox.hidden = false;
        }
        codeInput?.focus();
        return;
      }

      submitting = true;
      if (errorBox) errorBox.hidden = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Connecting...';
      }

      try {
        await onConnect?.(rawCode, String(labelInput?.value || '').trim() || 'Laptop Browser');
        closeConnectModal();
      } catch (err) {
        if (errorBox) {
          errorBox.textContent =
            err?.message || 'That code could not be verified. Check the characters or generate a fresh one in The Nest.';
          errorBox.hidden = false;
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Open Desk';
        }
      } finally {
        submitting = false;
      }
    });
  };

  const onKeyDown = (e) => {
    if (!modalOpen) return;
    if (e.key === 'Escape' && !submitting) {
      closeConnectModal();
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
      closeConnectModal();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  modalRoot?.addEventListener('click', onBackdropClick);

  const render = () => {
    if (!rootEl) return;
    rootEl.innerHTML = renderShowcaseMarkup({
      activeTab,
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

    rootEl.querySelectorAll('[data-open-connect]').forEach((btn) => {
      btn.addEventListener('click', () => openConnectModal(btn));
    });
  };

  render();

  return {
    destroy() {
      closeConnectModal();
      window.removeEventListener('keydown', onKeyDown);
      modalRoot?.removeEventListener('click', onBackdropClick);
    },
  };
}
