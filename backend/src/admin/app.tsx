import type { StrapiApp } from '@strapi/strapi/admin';

interface CodeMirrorInstance {
  replaceSelection: (replacement: string, select?: string, origin?: string) => void;
}

interface CodeMirrorElement extends HTMLElement {
  CodeMirror?: CodeMirrorInstance;
}

function extractStyleClasses(doc: Document): { boldClasses: Set<string>; italicClasses: Set<string> } {
  const boldClasses = new Set<string>();
  const italicClasses = new Set<string>();

  const styleTags = doc.querySelectorAll('style');
  styleTags.forEach((styleTag) => {
    const css = styleTag.textContent || '';
    // Wyciągnij reguły typu ".s1 { ... font-weight: bold ... }" (Word dla macOS / Apple Pages / Cocoa HTML)
    const ruleRegex = /([^{}]+)\{([^{}]+)\}/g;
    let match: RegExpExecArray | null;
    while ((match = ruleRegex.exec(css)) !== null) {
      const selectors = match[1];
      const body = match[2];
      const isBold = /font-weight\s*:\s*(bold|bolder|[6-9]00)\b/i.test(body);
      const isItalic = /font-style\s*:\s*(italic|oblique)\b/i.test(body);
      if (!isBold && !isItalic) continue;

      const classMatches = selectors.match(/\.([a-zA-Z0-9_-]+)/g);
      if (classMatches) {
        classMatches.forEach((cls) => {
          const name = cls.slice(1);
          if (isBold) boldClasses.add(name);
          if (isItalic) italicClasses.add(name);
        });
      }
    }
  });

  return { boldClasses, italicClasses };
}

function isElementBold(el: HTMLElement, boldClasses: Set<string>): boolean {
  const tag = el.tagName.toLowerCase();
  const styleAttr = el.getAttribute('style') || '';
  const fw = (el.style?.fontWeight || '').trim().toLowerCase();

  // Google Docs często owija cały wklejany blok w <b style="font-weight:normal">
  if (fw === 'normal' || fw === '400' || fw === '300' || fw === 'lighter') {
    return false;
  }
  if (/(?:^|;)\s*font-weight\s*:\s*(normal|400|300|lighter)\b/i.test(styleAttr)) {
    return false;
  }

  if (fw === 'bold' || fw === 'bolder' || /^(600|700|800|900)$/.test(fw)) {
    return true;
  }
  if (/(?:^|;)\s*font-weight\s*:\s*(bold|bolder|[6-9]00)\b/i.test(styleAttr)) {
    return true;
  }
  if (tag === 'b' || tag === 'strong' || /^h[1-6]$/.test(tag)) {
    return true;
  }
  if (el.classList && el.classList.length > 0) {
    for (let i = 0; i < el.classList.length; i++) {
      if (boldClasses.has(el.classList[i])) {
        return true;
      }
    }
  }
  return false;
}

function isElementItalic(el: HTMLElement, italicClasses: Set<string>): boolean {
  const tag = el.tagName.toLowerCase();
  const styleAttr = el.getAttribute('style') || '';
  const fs = (el.style?.fontStyle || '').trim().toLowerCase();

  if (fs === 'normal' || /(?:^|;)\s*font-style\s*:\s*normal\b/i.test(styleAttr)) {
    return false;
  }
  if (fs === 'italic' || fs === 'oblique' || /(?:^|;)\s*font-style\s*:\s*(italic|oblique)\b/i.test(styleAttr)) {
    return true;
  }
  if (tag === 'i' || tag === 'em') {
    return true;
  }
  if (el.classList && el.classList.length > 0) {
    for (let i = 0; i < el.classList.length; i++) {
      if (italicClasses.has(el.classList[i])) {
        return true;
      }
    }
  }
  return false;
}

function convertClipboardHtmlToMarkdown(html: string): { markdown: string; hasFormatting: boolean } {
  const parser = new DOMParser();
  // Parsujemy cały dokument HTML, aby zachować sekcję <style> (klasy CSS z Worda dla macOS / Pages)
  const fullDoc = parser.parseFromString(html, 'text/html');
  const { boldClasses, italicClasses } = extractStyleClasses(fullDoc);

  // Jeśli schowek pochodzi z Worda i ma znaczniki fragmentu, parsujemy fragment w oparciu o wyciągnięte klasy
  let body: HTMLElement | null = fullDoc.body;
  const startMarker = '<!--StartFragment-->';
  const endMarker = '<!--EndFragment-->';
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const fragDoc = parser.parseFromString(html.slice(startIdx + startMarker.length, endIdx), 'text/html');
    if (fragDoc.body) {
      body = fragDoc.body;
    }
  }

  if (!body) return { markdown: '', hasFormatting: false };

  let hasFormatting = false;

  const SKIP_TAGS = new Set(['style', 'script', 'meta', 'link', 'title', 'head', 'xml', 'noscript']);
  const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'section', 'article', 'tr']);

  function walk(node: Node, inheritedBold: boolean, inheritedItalic: boolean): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.nodeValue || '').replace(/\u00A0/g, ' ');
      if (!text) return '';
      return text;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (SKIP_TAGS.has(tag)) {
      return '';
    }

    if (tag === 'br') {
      return '\n';
    }

    const boldNow = inheritedBold || isElementBold(el, boldClasses);
    const italicNow = inheritedItalic || isElementItalic(el, italicClasses);

    const becameBold = boldNow && !inheritedBold;
    const becameItalic = italicNow && !inheritedItalic;

    let inner = '';
    for (let i = 0; i < el.childNodes.length; i++) {
      inner += walk(el.childNodes[i], boldNow, italicNow);
    }

    if (tag === 'li') {
      const cleaned = inner.replace(/\n+/g, ' ').replace(/\t+/g, ' ').trim();
      if (!cleaned) return '';
      return `- ${cleaned}\n`;
    }

    if (tag === 'ul' || tag === 'ol') {
      return `\n${inner.trim()}\n\n`;
    }

    // Aplikowanie pogrubienia i kursywy tylko do niepustej treści, każda linia osobno
    if ((becameBold || becameItalic) && inner.trim().length > 0) {
      const leadSpace = inner.match(/^([ \t]*)/)?.[1] || '';
      const trailSpace = inner.match(/([ \t]*)$/)?.[1] || '';
      const core = inner.slice(leadSpace.length, inner.length - trailSpace.length);

      if (core.trim().length > 0) {
        const wrapped = core
          .split('\n')
          .map((line) => {
            const ls = line.match(/^([ \t]*)/)?.[1] || '';
            const ts = line.match(/([ \t]*)$/)?.[1] || '';
            const c = line.trim();
            if (!c) return line;
            let w = c;
            if (becameItalic) {
              hasFormatting = true;
              w = `*${w}*`;
            }
            if (becameBold) {
              hasFormatting = true;
              w = `**${w}**`;
            }
            return `${ls}${w}${ts}`;
          })
          .join('\n');
        inner = `${leadSpace}${wrapped}${trailSpace}`;
      }
    }

    if (BLOCK_TAGS.has(tag)) {
      const cleanedBlock = inner
        .replace(/[ \t]+/g, ' ')
        .replace(/^ | $/g, '')
        .replace(/^[·•●○▪]\s+/, '- ');
      if (!cleanedBlock) return '\n';
      return `${cleanedBlock}\n\n`;
    }

    return inner;
  }

  let md = walk(body, false, false);

  md = md
    .replace(/\*\*([ \t]*)\*\*/g, '$1')
    .replace(/\*\*\s+\*\*/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { markdown: md, hasFormatting };
}

export default {
  config: {
    locales: ['pl'],
  },
  bootstrap(_app: StrapiApp) {
    if (typeof document === 'undefined') return;

    // Automatyczne zachowywanie pogrubień przy wklejaniu tekstu z Worda (macOS/Windows), Pages i Google Docs
    document.addEventListener(
      'paste',
      (event: ClipboardEvent) => {
        try {
          const rawTarget = event.target as Node | null;
          // W Safari/WebKit event.target w contenteditable bywa węzłem tekstowym (Text), który nie ma .closest()!
          const targetEl =
            rawTarget instanceof HTMLElement
              ? rawTarget
              : rawTarget?.parentElement || (document.activeElement as HTMLElement | null);
          if (!targetEl) return;

          const cmEl = targetEl.closest('.CodeMirror') as CodeMirrorElement | null;
          if (!cmEl || !cmEl.CodeMirror) return;

          const html = event.clipboardData?.getData('text/html');
          if (!html || !html.trim()) return;

          const { markdown, hasFormatting } = convertClipboardHtmlToMarkdown(html);
          if (!hasFormatting || !markdown) return;

          event.preventDefault();
          event.stopPropagation();
          cmEl.CodeMirror.replaceSelection(markdown, 'end', 'paste');
        } catch (err) {
          console.warn('Word paste formatting fallback:', err);
        }
      },
      true
    );
  },
};
