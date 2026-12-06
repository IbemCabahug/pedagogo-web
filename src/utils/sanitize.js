/**
 * Pedagogo Desk V2: Shared HTML/URL Sanitization & Safe Markdown Rendering.
 * Defends against DOM XSS across all dynamic templates, DOCX previews, and study notes.
 */

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape any untrusted value for safe HTML text or attribute interpolation. */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/** Allow only safe http(s), mailto, hash, or relative URLs; neutralize javascript:/data:/vbscript:. */
export function sanitizeUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '#';
  // Strip control chars and whitespace tricks before protocol check.
  const normalized = trimmed.replace(/[\u0000-\u001F\u007F\s]+/g, '').toLowerCase();
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:')
  ) {
    return '#';
  }
  if (
    normalized.startsWith('https://') ||
    normalized.startsWith('http://') ||
    normalized.startsWith('mailto:') ||
    normalized.startsWith('#') ||
    normalized.startsWith('/') ||
    normalized.startsWith('./')
  ) {
    return trimmed;
  }
  return '#';
}

const FORBIDDEN_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'link',
  'meta',
  'base',
  'svg',
  'math',
  'template',
];

/**
 * Strip dangerous tags, inline event handlers (`on*`), and unsafe URLs from an HTML fragment
 * (e.g. mammoth DOCX output). Works safely in both Browser DOM and Node test runtimes.
 */
export function sanitizeHtmlFragment(html) {
  const raw = String(html || '');
  if (!raw) return '';

  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const tpl = document.createElement('template');
      tpl.innerHTML = raw;
      tpl.content.querySelectorAll(FORBIDDEN_TAGS.join(',')).forEach((el) => el.remove());

      const walker = document.createTreeWalker(tpl.content, 1 /* SHOW_ELEMENT */);
      let node = walker.nextNode();
      while (node) {
        const attrs = Array.from(node.attributes || []);
        for (const attr of attrs) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
            node.removeAttribute(attr.name);
            continue;
          }
          if (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action') {
            const safe = sanitizeUrl(attr.value);
            if (safe === '#' && attr.value.trim() !== '#') {
              node.removeAttribute(attr.name);
            } else {
              node.setAttribute(attr.name, safe);
            }
          }
        }
        node = walker.nextNode();
      }
      return tpl.innerHTML;
    } catch {
      return escapeHtml(raw);
    }
  }

  // Deterministic Node / headless fallback: remove dangerous blocks, inline handlers, and bad protocols.
  let cleaned = raw;
  for (const tag of FORBIDDEN_TAGS) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const singleRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    cleaned = cleaned.replace(pairRe, '').replace(singleRe, '');
  }
  cleaned = cleaned
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(href|src|action|formaction|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data):[^"']*\2/gi, '')
    .replace(/\s+(href|src|action|formaction|xlink:href)\s*=\s*(?:javascript|vbscript|data):[^\s>]+/gi, '');
  return cleaned;
}

/**
 * Safely convert study Markdown into HTML by escaping ALL raw HTML first,
 * then rendering headings, emphasis, code spans, citations, and bullet lists.
 */
export function safeMarkdownToHtml(markdownText) {
  if (!markdownText) return '';
  // Step 1: Escape all raw HTML so untrusted tags/handlers can never execute.
  let safe = escapeHtml(String(markdownText));

  // Step 2: Safe structural formatting on escaped text.
  safe = safe
    .replace(/^#### (.+)$/gm, '<h4>$1</h4>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h3>$1</h3>')
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(
      /\[((?:Page|Slide|Section|Unit)\s+(\d+)(?::\s*([^\]]+))?|Primary Text Extraction)\]/gi,
      (_match, fullText, num, detail) => {
        if (!num) {
          return '<span class="citation-pill citation-primary-badge" title="Grounded verbatim from document text">Primary Source</span>';
        }
        const unitType = (fullText.match(/^(?:Page|Slide|Section|Unit)/i) || ['Page'])[0];
        const capitalizedType = unitType.charAt(0).toUpperCase() + unitType.slice(1).toLowerCase();
        const cleanDetail = detail ? detail.trim() : '';
        const labelText = `${capitalizedType} ${num}${cleanDetail ? ': ' + cleanDetail : ''}`;
        return `<button type="button" class="citation-pill citation-jump-btn" data-target-unit="${num}" data-unit-type="${capitalizedType}" data-detail="${cleanDetail}" title="Jump to ${capitalizedType} ${num} in source transcript"><span class="citation-text">${labelText}</span></button>`;
      },
    );

  // Convert consecutive `- ` or `• ` lines into clean <ul> blocks.
  const lines = safe.split('\n');
  const out = [];
  let inList = false;
  for (const line of lines) {
    const bulletMatch = line.match(/^(?:-|•)\s+(.*)$/);
    if (bulletMatch) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${bulletMatch[1]}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(line);
    }
  }
  if (inList) out.push('</ul>');

  return out.join('\n').replace(/\n{2,}/g, '<br><br>');
}
