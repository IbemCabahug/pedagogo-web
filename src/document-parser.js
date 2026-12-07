/**
 * Pedagogo Desk V2: In-Browser Document Parser (100% Client-Side, Offline-First)
 *
 * - Lazy-loads pdfjs-dist, mammoth, and jszip so zero heavy parser bundles enter
 *   the initial critical path on modest laptops / prepaid mobile data.
 * - Preserves spatial 2-column PDF reconstruction, DOCX headings/tables, and
 *   PPTX slide titles, bullets, Office Math XML (`m:oMath`), and speaker notes.
 * - Explicitly detects scanned PDFs, image-only slides, embedded images/equations,
 *   and sparse/corrupt structures — never silently presenting partial extraction as complete.
 */

let _pdfjsPromise = null;
async function getPdfJs() {
  if (!_pdfjsPromise) {
    _pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.mjs?url'),
    ]).then(([pdfjsLib, workerMod]) => {
      const workerUrl = workerMod?.default || workerMod;
      if (pdfjsLib?.GlobalWorkerOptions && workerUrl) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjsLib;
    });
  }
  return _pdfjsPromise;
}

// Perf (§13 preserved): Dynamic loaders for mammoth & JSZip.
let _mammothPromise = null;
async function getMammoth() {
  if (!_mammothPromise) {
    _mammothPromise = import('mammoth').then((m) => m.default || m);
  }
  return _mammothPromise;
}

let _jszipPromise = null;
async function getJSZip() {
  if (!_jszipPromise) {
    _jszipPromise = import('jszip').then((m) => m.default || m);
  }
  return _jszipPromise;
}

/**
 * Pure helper: extract Office Math XML (`<m:oMath>` / `<m:t>`) text runs cleanly
 * from raw PPTX/DOCX XML so equations don't vanish silently. Works in DOM & Node.
 */
export function extractOfficeMathFromXml(xmlString) {
  const raw = String(xmlString || '');
  if (!raw || (!raw.includes('oMath') && !raw.includes('<m:t'))) return [];
  const equations = [];
  const blockRe = /<m:oMath\b[^>]*>([\s\S]*?)<\/m:oMath>/gi;
  let match;
  while ((match = blockRe.exec(raw)) !== null) {
    const inner = match[1] || '';
    const tokens = [];
    const tRe = /<m:t\b[^>]*>([\s\S]*?)<\/m:t>/gi;
    let tm;
    while ((tm = tRe.exec(inner)) !== null) {
      const decoded = decodeXmlEntities(tm[1]);
      if (decoded) tokens.push(decoded);
    }
    const expr = tokens.join('').replace(/\s+/g, ' ').trim();
    if (expr.length >= 2) equations.push(expr);
  }
  return equations;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024; // 25 MiB mobile safety cap

export class DocumentParser {
  /**
   * Parse an uploaded File object and return structured, source-referenced text
   * plus explicit `extractionWarnings` and `completeness` flags.
   */
  static async parseFile(file) {
    if (!file || !file.name) {
      throw this.friendlyError('Please choose a document file to open.');
    }
    const filename = file.name;
    if (typeof file.size === 'number' && file.size > MAX_DOCUMENT_BYTES) {
      throw this.friendlyError(
        `"${filename}" is larger than 25 MB. Split large PDFs or slide decks before opening on mobile or laptop.`,
      );
    }
    const extension = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
    const sourceFile = typeof File !== 'undefined' && file instanceof File ? file : null;
    const arrayBuffer = await file.arrayBuffer();

    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw this.friendlyError(`"${filename}" appears to be empty (0 bytes). Check the file and try again.`);
    }
    if (arrayBuffer.byteLength > MAX_DOCUMENT_BYTES) {
      throw this.friendlyError(
        `"${filename}" is larger than 25 MB. Split large PDFs or slide decks before opening on mobile or laptop.`,
      );
    }

    switch (extension) {
      case 'pdf': {
        const doc = await this.parsePdf(arrayBuffer, filename);
        if (sourceFile) doc.sourceFile = sourceFile;
        return doc;
      }
      case 'docx': {
        const doc = await this.parseDocx(arrayBuffer, filename);
        if (sourceFile) doc.sourceFile = sourceFile;
        return doc;
      }
      case 'pptx': {
        const doc = await this.parsePptx(arrayBuffer, filename);
        if (sourceFile) doc.sourceFile = sourceFile;
        return doc;
      }
      case 'txt':
      case 'md': {
        const doc = await this.parsePlainText(file, filename);
        if (sourceFile) doc.sourceFile = sourceFile;
        return doc;
      }
      default:
        throw this.friendlyError(
          `Unsupported file format (.${extension || 'unknown'}). Upload a .pdf, .pptx, .docx, .txt, or .md file — or attach handwritten photos using Notebook Snaps.`,
        );
    }
  }

  /**
   * Extracts text page-by-page from a PDF document with spatial layout reconstruction
   * and honest detection of scanned pages and image-based equations/figures.
   */
  static async parsePdf(arrayBuffer, filename) {
    let pdf = null;
    try {
      const pdfjsLib = await getPdfJs();
      const pdfBytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
      const loadingTask = pdfjsLib.getDocument({
        data: pdfBytes,
        useSystemFonts: true,
      });
      pdf = await loadingTask.promise;
      const numPages = pdf.numPages;
      const pageTexts = [];
      const pageImageCounts = [];

      const OPS = pdfjsLib.OPS || {};
      const imageOps = new Set(
        [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].filter(
          (v) => typeof v === 'number',
        ),
      );

      for (let i = 1; i <= numPages; i++) {
        let page = null;
        try {
          page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          const viewport = page.getViewport({ scale: 1.0 });
          pageTexts.push(this.extractPageTextSpatially(textContent.items, viewport).trim());

          let imgCount = 0;
          if (imageOps.size > 0 && typeof page.getOperatorList === 'function') {
            try {
              const opList = await page.getOperatorList();
              const fns = opList?.fnArray || [];
              for (let k = 0; k < fns.length; k++) {
                if (imageOps.has(fns[k])) imgCount++;
              }
            } catch {
              // Non-fatal: continue with text-based heuristics.
            }
          }
          pageImageCounts.push(imgCount);
        } finally {
          try {
            page?.cleanup?.();
          } catch {
            // Ignore cleanup failure
          }
        }
        if (typeof globalThis.scheduler?.yield === 'function') {
          await globalThis.scheduler.yield();
        } else {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }

      const assessment = this.assessPdfPages(pageTexts, numPages);
      const extractionWarnings = [];
      const units = [];
      let fullText = '';

      if (assessment.isScanned) {
        extractionWarnings.push({
          unitNumber: null,
          type: 'scanned_document',
          message: `This PDF looks scanned (${assessment.readablePages} of ${numPages} pages have selectable text). Offline text extraction cannot read photographed pages or image equations — consider typing key formulas manually or snapping notebook photos.`,
        });
      }

      for (let i = 0; i < numPages; i++) {
        const pageNo = i + 1;
        const pageText = pageTexts[i] || '';
        const compactLen = pageText.replace(/\s+/g, '').length;
        const imgCount = pageImageCounts[i] || 0;
        const hasGarbledMath = /[\uFFFD]{2,}/.test(pageText);

        let unitWarning = null;
        if (!assessment.isScanned && compactLen < 40 && imgCount > 0) {
          unitWarning = `Page ${pageNo} has ${imgCount} image(s) and minimal selectable text — check original PDF for diagrams or image-based equations.`;
          extractionWarnings.push({
            unitNumber: pageNo,
            type: 'possible_image_equations',
            message: unitWarning,
          });
        } else if (!assessment.isScanned && imgCount >= 2 && /formula|equation|solve|proof|derive|reaction/i.test(pageText)) {
          unitWarning = `Page ${pageNo} contains embedded figures/images alongside math or science terms — double-check formulas against the original PDF.`;
          extractionWarnings.push({
            unitNumber: pageNo,
            type: 'possible_image_equations',
            message: unitWarning,
          });
        } else if (hasGarbledMath) {
          unitWarning = `Page ${pageNo} has unsupported PDF symbol encodings () — verify mathematical symbols against the original file.`;
          extractionWarnings.push({
            unitNumber: pageNo,
            type: 'unsupported_symbol_encoding',
            message: unitWarning,
          });
        }

        const unitText = assessment.isScanned
          ? (pageText ? `${pageText}\n\n` : '') + `-- [Page ${pageNo} of ${numPages}: scanned image — no selectable text] --`
          : pageText;

        units.push({
          unitNumber: pageNo,
          title: `Page ${pageNo}`,
          text: unitText,
          imageCount: imgCount,
          warning: unitWarning,
        });

        fullText += `\n\n--- [Page ${pageNo} of ${numPages}] ---\n\n` + unitText;
      }

      const strippedContent = fullText
        .replace(/--- \[Page \d+ of \d+\] ---/g, '')
        .replace(/-- \[Page \d+ of \d+: scanned image[^\]]*\] --/g, '')
        .trim();
      const hasSelectableText = !assessment.isScanned && Boolean(strippedContent) && strippedContent.length >= 10;
      const completeness = assessment.isScanned
        ? 'scanned'
        : extractionWarnings.length > 0
          ? 'partial'
          : 'complete';

      return {
        filename,
        fileType: 'PDF',
        mimeType: 'application/pdf',
        totalUnits: numPages,
        unitLabel: 'Pages',
        rawText: fullText.trim(),
        hasSelectableText,
        isScanned: assessment.isScanned,
        completeness,
        extractionWarnings,
        units,
      };
    } catch (err) {
      console.error('PDF parsing error:', err);
      throw this.friendlyParseError(err, filename);
    } finally {
      if (pdf) {
        try {
          await pdf.cleanup?.(false);
        } catch {
          // Ignore PDF cleanup error
        }
        try {
          await pdf.destroy?.();
        } catch {
          // Ignore PDF destroy error
        }
      }
    }
  }

  /**
   * Classifies a parsed PDF as scanned vs readable text. Pure — headless-testable.
   */
  static assessPdfPages(pageTexts, numPages) {
    const texts = Array.isArray(pageTexts) ? pageTexts : [];
    const chars = texts.map((t) => (t || '').replace(/\s+/g, '').length);
    const totalChars = chars.reduce((acc, n) => acc + n, 0);
    const readablePages = chars.filter((n) => n >= 120).length;
    const pages = Math.max(1, Number(numPages) || texts.length || 1);
    return {
      isScanned: totalChars < 10 || (totalChars < 150 && readablePages / pages < 0.05),
      readablePages,
    };
  }

  static friendlyError(message) {
    const e = new Error(message);
    e.friendly = true;
    return e;
  }

  static friendlyParseError(err, filename) {
    if (err && err.friendly) return err;
    const msg = String((err && err.message) || err || '');
    if (/password/i.test(msg)) {
      return this.friendlyError(
        'This PDF is password-protected. Save a copy without a password, then open it again.',
      );
    }
    if (/invalid pdf|pdf header|structure|corrupt|damaged|xref/i.test(msg)) {
      return this.friendlyError(
        `This PDF looks damaged or is not a valid PDF ("${filename}"). Try re-downloading or re-exporting it.`,
      );
    }
    return this.friendlyError(
      `Could not read "${filename}" as a PDF. Try re-downloading or exporting it again.`,
    );
  }

  static extractPageTextSpatially(items, viewport) {
    if (!items || items.length === 0) return '';

    const pageWidth = viewport?.width || 612;
    const pageHeight = viewport?.height || 792;

    const validItems = items
      .filter((item) => item.str !== undefined && item.str.trim().length > 0)
      .map((item) => {
        const x = item.transform[4];
        const y = item.transform[5];
        const width = item.width || 0;
        const height = item.height || Math.abs(item.transform[0]) || 12;
        return {
          str: this.cleanLigatures(item.str),
          x,
          y,
          width,
          height,
          right: x + width,
          top: y + height,
        };
      });

    if (validItems.length === 0) return '';

    const contentItems = validItems.filter((item) => {
      const isHeaderZone = item.y > pageHeight - 35;
      const isFooterZone = item.y < 35;
      if (isHeaderZone || isFooterZone) {
        const str = item.str.trim();
        if (/^(page\s+)?\d+(\s+of\s+\d+)?$/i.test(str)) return false;
      }
      return true;
    });

    const itemsToProcess = contentItems.length > 0 ? contentItems : validItems;

    const midMin = pageWidth * 0.42;
    const midMax = pageWidth * 0.58;
    let leftCount = 0;
    let rightCount = 0;

    for (const item of itemsToProcess) {
      if (item.right <= midMax && item.x < midMin) leftCount++;
      else if (item.x >= midMin && item.right > midMax) rightCount++;
    }

    const isTwoColumn =
      leftCount > 6 && rightCount > 6 && (leftCount + rightCount) / itemsToProcess.length > 0.65;

    let columns = [];
    if (isTwoColumn) {
      const col1 = [];
      const col2 = [];
      for (const item of itemsToProcess) {
        if (item.x < pageWidth * 0.5) col1.push(item);
        else col2.push(item);
      }
      columns = [col1, col2];
    } else {
      columns = [itemsToProcess];
    }

    const columnTexts = columns.map((colItems) => {
      const sortedCol = [...colItems].sort((a, b) => b.y - a.y || a.x - b.x);
      const lines = [];
      let currentLine = [];
      let currentY = null;

      for (const item of sortedCol) {
        if (currentY === null || Math.abs(item.y - currentY) > 5) {
          if (currentLine.length > 0) lines.push(currentLine);
          currentLine = [item];
          currentY = item.y;
        } else {
          currentLine.push(item);
        }
      }
      if (currentLine.length > 0) lines.push(currentLine);

      const lineStrings = lines
        .map((lineItems) => {
          lineItems.sort((a, b) => a.x - b.x);
          let lineStr = '';
          for (let i = 0; i < lineItems.length; i++) {
            const it = lineItems[i];
            if (i > 0) {
              const prev = lineItems[i - 1];
              if (it.x - prev.right > 2) lineStr += ' ';
            }
            lineStr += it.str;
          }
          return lineStr.trim();
        })
        .filter(Boolean);

      const processedLines = [];
      for (let i = 0; i < lineStrings.length; i++) {
        let line = lineStrings[i];
        if (line.endsWith('-') && i + 1 < lineStrings.length) {
          const nextLine = lineStrings[i + 1];
          const nextFirstWord = nextLine.split(/\s+/)[0];
          if (/^[a-z]/.test(nextFirstWord)) {
            line = line.slice(0, -1) + nextFirstWord;
            lineStrings[i + 1] = nextLine.slice(nextFirstWord.length).trim();
          }
        }
        if (line) processedLines.push(line);
      }

      return processedLines.join('\n');
    });

    return columnTexts.filter(Boolean).join('\n\n');
  }

  static cleanLigatures(text) {
    if (!text) return '';
    return text
      .replace(/\uFB00/g, 'ff')
      .replace(/\uFB01/g, 'fi')
      .replace(/\uFB02/g, 'fl')
      .replace(/\uFB03/g, 'ffi')
      .replace(/\uFB04/g, 'ffl')
      .replace(/\uFB05/g, 'ft')
      .replace(/\uFB06/g, 'st');
  }

  /**
   * Extracts structured headings, paragraphs, tables, and Office Math from Word (.docx).
   * Explicitly warns when embedded images/equations exist in the document.
   */
  static async parseDocx(arrayBuffer, filename) {
    try {
      const mammoth = await getMammoth();
      const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
      const html = htmlResult.value || '';
      const formattedHtml = html;

      // Also check raw word/document.xml for Office Math equations (<m:oMath>) that mammoth skips.
      let officeMath = [];
      let imageCount = 0;
      try {
        const JSZip = await getJSZip();
        const zip = await JSZip.loadAsync(arrayBuffer);
        if (zip.files['word/document.xml']) {
          const docXml = await zip.files['word/document.xml'].async('string');
          officeMath = extractOfficeMathFromXml(docXml);
          imageCount = (docXml.match(/<a:blip\b/gi) || []).length;
        }
      } catch {
        // Non-fatal: mammoth text still succeeds.
      }

      const extractionWarnings = [];
      if (imageCount > 0) {
        extractionWarnings.push({
          unitNumber: null,
          type: 'embedded_images',
          message: `This Word file contains ${imageCount} embedded image(s)/diagram(s). If any equations or charts are stored as images, verify them against the original .docx.`,
        });
      }

      const units = [];
      let fullMarkdown = '';

      if (typeof DOMParser !== 'undefined') {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        let currentSectionTitle = 'Overview';
        let currentSectionText = [];

        const flushSection = (newTitle) => {
          if (currentSectionText.length > 0) {
            const text = currentSectionText.join('\n\n').trim();
            if (text) {
              units.push({
                unitNumber: units.length + 1,
                title: currentSectionTitle,
                text,
              });
              fullMarkdown += `\n\n### ${currentSectionTitle}\n\n` + text;
            }
            currentSectionText = [];
          }
          currentSectionTitle = newTitle || `Section ${units.length + 1}`;
        };

        for (const node of doc.body.children) {
          const tagName = node.tagName.toLowerCase();
          if (/^h[1-4]$/.test(tagName)) {
            flushSection(node.textContent.trim());
          } else if (tagName === 'p') {
            const pText = node.textContent.trim();
            if (pText) currentSectionText.push(pText);
          } else if (tagName === 'ul' || tagName === 'ol') {
            const lis = Array.from(node.querySelectorAll('li')).map((li) => `• ${li.textContent.trim()}`);
            if (lis.length > 0) currentSectionText.push(lis.join('\n'));
          } else if (tagName === 'table') {
            const rows = Array.from(node.querySelectorAll('tr')).map((tr) => {
              const cells = Array.from(tr.querySelectorAll('th, td')).map((td) =>
                td.textContent.trim().replace(/\|/g, '-'),
              );
              return `| ${cells.join(' | ')} |`;
            });
            if (rows.length > 0) {
              const colCount = node.querySelector('tr')?.children.length || 2;
              const sep = '| ' + Array(colCount).fill(':---').join(' | ') + ' |';
              rows.splice(1, 0, sep);
              currentSectionText.push(rows.join('\n'));
            }
          }
        }
        flushSection();
      }

      if (units.length === 0) {
        const rawResult = await mammoth.extractRawText({ arrayBuffer });
        const rawText = (rawResult.value || '').trim();
        const paragraphs = rawText.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
        paragraphs.forEach((para, idx) => {
          units.push({
            unitNumber: idx + 1,
            title: `Section ${idx + 1}`,
            text: para.trim(),
          });
        });
        fullMarkdown = rawText;
      }

      if (officeMath.length > 0) {
        const eqBlock = officeMath.map((eq) => `Formula: ${eq}`).join('\n');
        units.push({
          unitNumber: units.length + 1,
          title: 'Extracted Document Equations',
          text: eqBlock,
        });
        fullMarkdown += `\n\n### Extracted Document Equations\n\n${eqBlock}`;
      }

      if (units.length === 0) {
        extractionWarnings.push({
          unitNumber: null,
          type: 'empty_text',
          message: 'No readable text was found in this .docx file (it may consist only of embedded images).',
        });
      }

      const completeness =
        units.length === 0 ? 'scanned' : extractionWarnings.length > 0 ? 'partial' : 'complete';

      return {
        filename,
        fileType: 'DOCX',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        totalUnits: units.length,
        unitLabel: 'Sections',
        rawText: fullMarkdown.trim(),
        formattedHtml,
        completeness,
        extractionWarnings,
        units,
      };
    } catch (err) {
      console.error('DOCX parsing error:', err);
      throw this.friendlyError(`Could not parse Word document "${filename}": ${err.message}`);
    }
  }

  /**
   * Extracts slide titles, bullets, Office Math equations (`m:oMath`), and speaker notes
   * from PowerPoint (.pptx). Works in both Browser DOM and Node test environments.
   */
  static async parsePptx(arrayBuffer, filename) {
    try {
      const JSZip = await getJSZip();
      const zip = await JSZip.loadAsync(arrayBuffer);

      const slideEntries = Object.keys(zip.files).filter((name) =>
        /^ppt\/slides\/slide\d+\.xml$/i.test(name),
      );
      if (slideEntries.length === 0) {
        throw this.friendlyError(
          `No slides were found inside "${filename}". Make sure it is a valid .pptx presentation (not legacy .ppt).`,
        );
      }

      slideEntries.sort((a, b) => {
        const numA = parseInt(a.match(/slide(\d+)\.xml/i)[1], 10);
        const numB = parseInt(b.match(/slide(\d+)\.xml/i)[1], 10);
        return numA - numB;
      });

      const units = [];
      const extractionWarnings = [];
      let fullText = '';

      for (const slidePath of slideEntries) {
        const slideNum = parseInt(slidePath.match(/slide(\d+)\.xml/i)[1], 10);
        const xmlString = await zip.files[slidePath].async('string');

        const { slideTitle, bodyLines, imageCount, equations } = this.parseSlideXml(xmlString, slideNum);

        // Speaker notes
        const notePath = slidePath.replace('slides/slide', 'notesSlides/notesSlide');
        let noteText = '';
        if (zip.files[notePath]) {
          const noteXml = await zip.files[notePath].async('string');
          const matches = Array.from(noteXml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi));
          noteText = matches
            .map((m) => decodeXmlEntities(m[1]).trim())
            .filter((t) => t && !/^\d+$/.test(t))
            .join(' ')
            .trim();
        }

        const isVisualOnly = bodyLines.length === 0 && equations.length === 0 && imageCount > 0;
        let unitWarning = null;
        if (isVisualOnly) {
          unitWarning = `Slide ${slideNum} ("${slideTitle}") appears to be an image/diagram slide (${imageCount} image(s), no body text) — check original slide for image-based equations or charts.`;
          extractionWarnings.push({
            unitNumber: slideNum,
            type: 'visual_or_image_equation_slide',
            message: unitWarning,
          });
        } else if (imageCount > 0 && equations.length === 0 && /formula|equation|graph|diagram|solve|reaction/i.test(`${slideTitle} ${bodyLines.join(' ')}`)) {
          unitWarning = `Slide ${slideNum} ("${slideTitle}") contains ${imageCount} image(s) alongside math/science wording — double-check if any equations are embedded as pictures.`;
          extractionWarnings.push({
            unitNumber: slideNum,
            type: 'possible_image_equations',
            message: unitWarning,
          });
        }

        const parts = [`**${slideTitle}**`];
        if (bodyLines.length > 0) {
          parts.push(bodyLines.map((b) => `• ${b}`).join('\n'));
        } else if (equations.length === 0) {
          parts.push('(Visual / diagram slide — inspect original deck)');
        }
        if (equations.length > 0) {
          parts.push(equations.map((eq) => `Formula: ${eq}`).join('\n'));
        }
        if (noteText) {
          parts.push(`*[Speaker Note]*: ${noteText}`);
        }
        const combined = parts.join('\n');

        units.push({
          unitNumber: slideNum,
          title: slideTitle,
          text: combined,
          equations,
          imageCount,
          warning: unitWarning,
        });

        fullText += `\n\n--- [Slide ${slideNum}: ${slideTitle}] ---\n\n` + combined;
      }

      const readableSlides = units.filter((u) => !u.warning || u.equations.length > 0).length;
      const completeness =
        readableSlides === 0 ? 'scanned' : extractionWarnings.length > 0 ? 'partial' : 'complete';

      return {
        filename,
        fileType: 'PPTX',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        totalUnits: units.length,
        unitLabel: 'Slides',
        rawText: fullText.trim(),
        completeness,
        extractionWarnings,
        units,
      };
    } catch (err) {
      if (err && err.friendly) throw err;
      console.error('PPTX parsing error:', err);
      throw this.friendlyError(`Could not parse PowerPoint presentation "${filename}": ${err.message}`);
    }
  }

  /**
   * Pure XML slide parser (works identically in Browser and Node tests).
   */
  static parseSlideXml(xmlString, slideNum) {
    const raw = String(xmlString || '');
    const equations = extractOfficeMathFromXml(raw);
    const imageCount = (raw.match(/<p:pic\b|<a:blip\b/gi) || []).length;

    let slideTitle = `Slide ${slideNum}`;
    const bodyLines = [];

    const spRe = /<p:sp\b[\s\S]*?<\/p:sp>/gi;
    let spMatch;
    while ((spMatch = spRe.exec(raw)) !== null) {
      const spXml = spMatch[0];
      const isTitle = /<p:ph\b[^>]*type=["'](?:title|ctrTitle)["']/i.test(spXml);
      // Extract paragraphs (`<a:p>`) to preserve bullet boundaries cleanly.
      const pRe = /<a:p\b[\s\S]*?<\/a:p>/gi;
      let pMatch;
      const paraTexts = [];
      while ((pMatch = pRe.exec(spXml)) !== null) {
        const pXml = pMatch[0];
        const runs = Array.from(pXml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi)).map((m) =>
          decodeXmlEntities(m[1]),
        );
        const line = runs.join('').replace(/\s+/g, ' ').trim();
        if (line) paraTexts.push(line);
      }

      if (paraTexts.length > 0) {
        if (isTitle && slideTitle === `Slide ${slideNum}`) {
          slideTitle = paraTexts.join(' ').trim();
        } else {
          for (const line of paraTexts) {
            if (!/^\d+$/.test(line)) bodyLines.push(line);
          }
        }
      }
    }

    // Also inspect table cells (`<a:tc>`) if present on a slide.
    const tcRe = /<a:tc\b[\s\S]*?<\/a:tc>/gi;
    let tcMatch;
    while ((tcMatch = tcRe.exec(raw)) !== null) {
      const runs = Array.from(tcMatch[0].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi)).map((m) =>
        decodeXmlEntities(m[1]),
      );
      const cell = runs.join('').replace(/\s+/g, ' ').trim();
      if (cell && !bodyLines.includes(cell)) bodyLines.push(cell);
    }

    return { slideTitle, bodyLines, imageCount, equations };
  }

  static async parsePlainText(file, filename) {
    const text = await file.text();
    const cleanText = text.trim();
    const paragraphs = cleanText.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
    const units = paragraphs.map((para, idx) => ({
      unitNumber: idx + 1,
      title: `Section ${idx + 1}`,
      text: para.trim(),
    }));

    return {
      filename,
      fileType: filename.endsWith('.md') ? 'MARKDOWN' : 'TXT',
      mimeType: 'text/plain',
      totalUnits: units.length,
      unitLabel: 'Sections',
      rawText: cleanText,
      completeness: units.length > 0 ? 'complete' : 'scanned',
      extractionWarnings:
        units.length === 0
          ? [{ unitNumber: null, type: 'empty_text', message: 'This text file contains no readable text.' }]
          : [],
      units,
    };
  }
}
