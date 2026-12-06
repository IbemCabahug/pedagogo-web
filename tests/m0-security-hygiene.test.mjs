import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { escapeHtml, sanitizeUrl, sanitizeHtmlFragment, safeMarkdownToHtml } from '../src/utils/sanitize.js';
import { PPST_DOMAINS, PPST_STRANDS, getPpstStrand } from '../src/data/ppst-strands.js';
import { estimateRemainingBytes, estimateOriginStorage, slimEntry } from '../src/storage-guard.js';
import { DocumentParser, extractOfficeMathFromXml } from '../src/document-parser.js';
import { DocumentSummarizer, isFormulaLine, extractDefinitionFromLine } from '../src/document-summarizer.js';
import { DEVICE_NOTICE_COPY } from '../src/device-notice.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('sanitize: escapeHtml neutralizes XSS payloads', () => {
  const payload = `<img src=x onerror="alert('xss')">&`;
  const escaped = escapeHtml(payload);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped.includes('"'), false);
  assert.equal(escaped.includes("'"), false);
});

test('sanitize: sanitizeUrl blocks javascript:, data:, and vbscript:', () => {
  assert.equal(sanitizeUrl('javascript:alert(1)'), '#');
  assert.equal(sanitizeUrl('  JaVaScRiPt:\n alert(1)'), '#');
  assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), '#');
  assert.equal(sanitizeUrl('vbscript:msgbox(1)'), '#');
  assert.equal(sanitizeUrl('https://example.edu/notes'), 'https://example.edu/notes');
  assert.equal(sanitizeUrl('/desk/'), '/desk/');
});

test('sanitize: sanitizeHtmlFragment strips scripts, iframes, svgs, and inline event handlers', () => {
  const dirty = `<p onclick="evil()">Hello</p><script>alert(1)</script><iframe src="https://evil.test"></iframe><a href="javascript:steal()">link</a><img src="x" onerror="pwn()">`;
  const clean = sanitizeHtmlFragment(dirty);
  assert.equal(/<script/i.test(clean), false);
  assert.equal(/<iframe/i.test(clean), false);
  assert.equal(/onclick=/i.test(clean), false);
  assert.equal(/onerror=/i.test(clean), false);
  assert.equal(/javascript:/i.test(clean), false);
  assert.match(clean, /Hello/);
});

test('sanitize: safeMarkdownToHtml escapes raw HTML before markdown formatting', () => {
  const md = `### **Topic** <script>alert(1)</script>\n- Formula check [Slide 3] <img src=x onerror=alert(1)>`;
  const html = safeMarkdownToHtml(md);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img'), false);
  assert.match(html, /<strong>Topic<\/strong>/);
  assert.match(html, /data-target-unit="3"/);
});

test('PPST registry matches official DepEd DO 42 s. 2017 (7 domains, 37 strands, corrected labels)', () => {
  assert.equal(PPST_DOMAINS.length, 7);
  assert.equal(PPST_STRANDS.length, 37);
  assert.match(getPpstStrand('3.3').label, /disabilities, giftedness and talents/i);
  assert.match(getPpstStrand('3.4').label, /difficult circumstances/i);
  assert.match(getPpstStrand('3.5').label, /indigenous groups/i);
  assert.match(getPpstStrand('5.4').label, /Communication of learner needs, progress/i);
  assert.match(getPpstStrand('1.5').label, /higher-order thinking/i);
});

test('storage-guard: estimateRemainingBytes never returns NaN', async () => {
  const syncRem = estimateRemainingBytes();
  assert.equal(Number.isNaN(syncRem), false);
  const asyncEst = await estimateOriginStorage();
  if (asyncEst !== null) {
    assert.equal(Number.isNaN(asyncEst.remaining), false);
  }
  const { slimmed, dropped } = slimEntry({ id: '1', doc: { rawText: 'abc', formattedHtml: '<p>x</p>' } });
  assert.equal('rawText' in slimmed.doc, false);
  assert.ok(dropped.includes('doc.rawText'));
});

test('document-parser: extracts PPTX Office Math XML and flags visual-only slides honestly', () => {
  const mathSlideXml = `
    <p:sld>
      <p:sp>
        <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:txBody><a:p><a:r><a:t>Quadratic Formula</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:txBody><a:p><a:r><a:t>Discriminant determines root nature.</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <m:oMath><m:r><m:t>x = (-b ± √(b^2 - 4ac)) / 2a</m:t></m:r></m:oMath>
    </p:sld>`;
  const parsed = DocumentParser.parseSlideXml(mathSlideXml, 1);
  assert.equal(parsed.slideTitle, 'Quadratic Formula');
  assert.equal(parsed.equations.length, 1);
  assert.match(parsed.equations[0], /b\^2 - 4ac/);
  assert.equal(extractOfficeMathFromXml(mathSlideXml).length, 1);

  const imageOnlyXml = `<p:sld><p:pic><p:blipFill><a:blip r:embed="rId1"/></p:blipFill></p:pic></p:sld>`;
  const imgSlide = DocumentParser.parseSlideXml(imageOnlyXml, 2);
  assert.equal(imgSlide.imageCount >= 1, true);
  assert.equal(imgSlide.bodyLines.length, 0);
});

test('document-summarizer: deterministic source-anchored extraction preserves citations, formulas, and zero AI keys', () => {
  assert.equal(DocumentSummarizer.hasApiKey(), false);
  assert.equal(DocumentSummarizer.getApiKey(), '');
  assert.equal(isFormulaLine('F = m * a'), true);
  assert.equal(isFormulaLine('2H2 + O2 → 2H2O'), true);
  assert.equal(extractDefinitionFromLine('Molarity is defined as moles of solute per liter of solution.').term, 'Molarity');

  const doc = {
    filename: 'GenChem_Week2.pptx',
    fileType: 'PPTX',
    unitLabel: 'Slides',
    totalUnits: 2,
    completeness: 'partial',
    extractionWarnings: [{ unitNumber: 2, type: 'visual_or_image_equation_slide', message: 'Slide 2 is image-only.' }],
    units: [
      {
        unitNumber: 1,
        title: 'Ideal Gas Law',
        text: 'Molarity is defined as moles of solute per liter of solution.\nPV = nRT\nTemperature must always be converted to Kelvin before substituting into the gas equation.',
        equations: ['PV = nRT'],
      },
      {
        unitNumber: 2,
        title: 'Phase Diagram',
        text: '(Visual / diagram slide — inspect original deck)',
        equations: [],
      },
    ],
  };

  const result = DocumentSummarizer.extractSourceAnchoredReviewer(doc);
  assert.equal(result.completeness, 'partial');
  assert.equal(result.extractionWarnings.length, 1);
  assert.ok(result.formulas.some((f) => f.expression === 'PV = nRT' && f.citation === '[Slide 1]'));
  assert.ok(result.definitions.some((d) => d.term === 'Molarity' && d.citation === '[Slide 1]'));
  assert.match(result.markdown, /\[Slide 1\]/);
  assert.match(result.markdown, /Extraction Notes/);

  const prompt = DocumentSummarizer.buildCopyStudyPrompt({
    title: 'Ideal Gas Law',
    subjectName: 'Chem 101',
    excerpt: 'PV = nRT',
  });
  assert.match(prompt, /double-check every sign and arithmetic step/i);
  assert.match(prompt, /PV = nRT/);
});

test('device-notice points to The Nest rather than retired Pedagogo mobile app', () => {
  assert.match(DEVICE_NOTICE_COPY.title, /The Nest/i);
  assert.equal(/coming soon/i.test(DEVICE_NOTICE_COPY.comingSoon), false);
});

test('static hygiene: zero client API keys, zero PeerJS imports, zero ZKTeco fields', () => {
  const files = fs
    .readdirSync(path.join(rootDir, 'src'))
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(rootDir, 'src', f));
  files.push(path.join(rootDir, 'index.html'));

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(/VITE_GEMINI_API_KEY/.test(content), false, `Found VITE_GEMINI_API_KEY in ${file}`);
    assert.equal(/from ['"]peerjs['"]/.test(content), false, `Found peerjs import in ${file}`);
    assert.equal(/input-student-biometric|input-student-rfid|ZKTeco/i.test(content), false, `Found ZKTeco/RFID in ${file}`);
  }
});
