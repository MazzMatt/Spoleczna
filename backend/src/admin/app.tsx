import type { StrapiApp } from '@strapi/strapi/admin';

interface CodeMirrorInstance {
  replaceSelection: (replacement: string, select?: string, origin?: string) => void;
}

interface CodeMirrorElement extends HTMLElement {
  CodeMirror?: CodeMirrorInstance;
}

function isElementBold(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  const fw = (el.style?.fontWeight || '').trim().toLowerCase();

  // Google Docs często owija cały wklejany blok w <b style="font-weight:normal">
  if (fw === 'normal' || fw === '400' || fw === '300' || fw === 'lighter') {
    return false;
  }
  if (fw === 'bold' || fw === 'bolder' || /^(600|700|800|900)$/.test(fw)) {
    return true;
  }
  if (tag === 'b' || tag === 'strong') {
    return true;
  }
  return false;
}

function isElementItalic(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  const fs = (el.style?.fontStyle || '').trim().toLowerCase();

  if (fs === 'normal') return false;
  if (fs === 'italic' || fs === 'oblique') return true;
  if (tag === 'i' || tag === 'em') return true;
  return false;
}

function convertClipboardHtmlToMarkdown(html: string): { markdown: string; hasFormatting: boolean } {
  // Jeśli schowek pochodzi z Worda, wytnij zawartość między <!--StartFragment--> a <!--EndFragment-->
  let fragmentHtml = html;
  const startMarker = '<!--StartFragment-->';
  const endMarker = '<!--EndFragment-->';
  const startIdx = fragmentHtml.indexOf(startMarker);
  const endIdx = fragmentHtml.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    fragmentHtml = fragmentHtml.slice(startIdx + startMarker.length, endIdx);
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(fragmentHtml, 'text/html');
  const body = doc.body;
  if (!body) return { markdown: '', hasFormatting: false };

  let hasFormatting = false;

  const SKIP_TAGS = new Set(['style', 'script', 'meta', 'link', 'title', 'head', 'xml', 'noscript']);
  const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'section', 'article', 'tr']);

  function walk(node: Node, inheritedBold: boolean, inheritedItalic: boolean): string {
    if (node.nodeType === Node.TEXT_NODE) {
      // Zamień miękkie spacje z Worda/HTML na zwykłe spacje, zachowaj treść
      let text = (node.nodeValue || '').replace(/\u00A0/g, ' ');
      // Ignoruj puste znaki formatujące HTML między blokami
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

    const boldNow = inheritedBold || isElementBold(el);
    const italicNow = inheritedItalic || isElementItalic(el);

    const becameBold = boldNow && !inheritedBold;
    const becameItalic = italicNow && !inheritedItalic;

    let inner = '';
    for (let i = 0; i < el.childNodes.length; i++) {
      inner += walk(el.childNodes[i], boldNow, italicNow);
    }

    // Obsługa list wypunktowanych z Worda/HTML
    if (tag === 'li') {
      const cleaned = inner.replace(/\n+/g, ' ').trim();
      if (!cleaned) return '';
      return `- ${cleaned}\n`;
    }

    if (tag === 'ul' || tag === 'ol') {
      return `\n${inner.trim()}\n\n`;
    }

    // Aplikowanie pogrubienia i kursywy tylko do niepustej treści, przenosząc spacje poza znaczniki
    // Każda linia jest owijana osobno, aby znaczniki ** nie urywały się na przejściu do nowego wiersza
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

  // Porządkowanie sąsiadujących znaczników pogrubienia (np. z kolejnych <span> w Wordzie)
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

    // Automatyczne zachowywanie pogrubień przy wklejaniu tekstu z Worda / Google Docs do edytora Strapi
    document.addEventListener(
      'paste',
      (event: ClipboardEvent) => {
        try {
          const target = event.target as HTMLElement | null;
          if (!target) return;

          const cmEl = target.closest('.CodeMirror') as CodeMirrorElement | null;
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
