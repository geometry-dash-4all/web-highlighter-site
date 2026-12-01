/**
 * Web Highlighter: Notes & MD — Core Highlighting, W3C TextQuoteSelector & Markdown Engine
 * Zero external dependencies. Runs in Safari content scripts, popup, website demo, and Node.js tests.
 */
(function (rootScope) {
  'use strict';

  var HIGHLIGHT_COLORS = {
    yellow: { id: 'yellow', label: 'Yellow', bg: '#fef08a', border: '#eab308', darkBg: '#854d0e', text: '#111827', emoji: '🟡' },
    mint: { id: 'mint', label: 'Mint', bg: '#bbf7d0', border: '#22c55e', darkBg: '#166534', text: '#111827', emoji: '🟢' },
    sky: { id: 'sky', label: 'Sky', bg: '#bae6fd', border: '#0ea5e9', text: '#111827', darkBg: '#075985', emoji: '🔵' },
    lavender: { id: 'lavender', label: 'Lavender', bg: '#e9d5ff', border: '#a855f7', darkBg: '#6b21a8', text: '#111827', emoji: '🟣' },
    coral: { id: 'coral', label: 'Coral', bg: '#fecdd3', border: '#f43f5e', darkBg: '#9f1239', text: '#111827', emoji: '🔴' },
  };

  var COLOR_ORDER = ['yellow', 'mint', 'sky', 'lavender', 'coral'];

  var DEFAULT_SETTINGS = {
    enabled: true,
    defaultColor: 'yellow',
    floatingBar: true,
    includeFrontmatter: true,
    includeColorTags: true,
  };

  var SKIP_TAGS = {
    SCRIPT: 1,
    STYLE: 1,
    NOSCRIPT: 1,
    TEXTAREA: 1,
    INPUT: 1,
    SELECT: 1,
    OPTION: 1,
    TEMPLATE: 1,
  };

  var TRACKING_PARAMS = {
    utm_source: 1,
    utm_medium: 1,
    utm_campaign: 1,
    utm_term: 1,
    utm_content: 1,
    fbclid: 1,
    gclid: 1,
    mc_cid: 1,
    mc_eid: 1,
  };

  function generateId() {
    return 'wh_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function normalizeColor(colorId) {
    return HIGHLIGHT_COLORS[colorId] ? colorId : 'yellow';
  }

  function normalizePageUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      var u = new URL(rawUrl);
      u.hash = '';
      var keys = [];
      u.searchParams.forEach(function (_v, k) {
        keys.push(k);
      });
      for (var i = 0; i < keys.length; i++) {
        if (TRACKING_PARAMS[keys[i].toLowerCase()]) {
          u.searchParams.delete(keys[i]);
        }
      }
      var str = u.toString();
      if (u.pathname !== '/' && str.endsWith('/') && !u.search) {
        str = str.slice(0, -1);
      }
      return str;
    } catch (_e) {
      return rawUrl.split('#')[0];
    }
  }

  function getHostFromUrl(rawUrl) {
    try {
      return new URL(rawUrl).hostname.replace(/^www\./, '');
    } catch (_e) {
      return 'local-page';
    }
  }

  function isExcludedElement(el) {
    var cur = el;
    while (cur && cur.nodeType === 1) {
      if (SKIP_TAGS[cur.tagName]) return true;
      if (cur.hasAttribute && (cur.hasAttribute('data-wh-ui') || cur.isContentEditable)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function getCssPath(node) {
    var el = node && node.nodeType === 1 ? node : (node ? node.parentElement : null);
    if (!el) return '';
    var parts = [];
    var depth = 0;
    while (el && el.nodeType === 1 && depth < 6) {
      var tag = el.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body') {
        parts.unshift(tag);
        break;
      }
      if (el.id && /^[A-Za-z_][\w-]*$/.test(el.id)) {
        parts.unshift('#' + el.id);
        break;
      }
      var idx = 1;
      var sib = el.previousElementSibling;
      while (sib) {
        if (sib.tagName === el.tagName) idx += 1;
        sib = sib.previousElementSibling;
      }
      parts.unshift(tag + ':nth-of-type(' + idx + ')');
      el = el.parentElement;
      depth += 1;
    }
    return parts.join(' > ');
  }

  function collectTextNodes(rootEl) {
    if (!rootEl) return [];
    var doc = rootEl.ownerDocument || (rootEl.nodeType === 9 ? rootEl : null);
    if (!doc) return [];
    var startNode = rootEl.nodeType === 9 ? (rootEl.body || rootEl.documentElement) : rootEl;
    if (!startNode) return [];

    var nodes = [];
    var walker = doc.createTreeWalker(
      startNode,
      4, // NodeFilter.SHOW_TEXT
      {
        acceptNode: function (node) {
          if (!node.nodeValue || node.nodeValue.length === 0) return 2; // FILTER_REJECT
          if (isExcludedElement(node.parentElement)) return 2;
          return 1; // FILTER_ACCEPT
        },
      }
    );
    var cur;
    while ((cur = walker.nextNode())) {
      nodes.push(cur);
    }
    return nodes;
  }

  function buildTextIndex(rootEl) {
    var nodes = collectTextNodes(rootEl);
    var offsets = [];
    var chunks = [];
    var cursor = 0;
    for (var i = 0; i < nodes.length; i++) {
      var text = nodes[i].nodeValue;
      offsets.push({
        node: nodes[i],
        start: cursor,
        end: cursor + text.length,
        text: text,
      });
      chunks.push(text);
      cursor += text.length;
    }
    return {
      entries: offsets,
      fullText: chunks.join(''),
    };
  }

  function domPointToGlobalOffset(index, container, offset) {
    if (!container) return -1;
    if (container.nodeType === 3) {
      for (var i = 0; i < index.entries.length; i++) {
        if (index.entries[i].node === container) {
          return index.entries[i].start + Math.max(0, Math.min(offset, container.nodeValue.length));
        }
      }
      return -1;
    }
    // Element container: find first text node at or after childNodes[offset]
    var doc = container.ownerDocument || document;
    var childNodes = container.childNodes || [];
    if (offset < childNodes.length) {
      var target = childNodes[offset];
      for (var j = 0; j < index.entries.length; j++) {
        var n = index.entries[j].node;
        if (n === target || (target.contains && target.contains(n))) {
          return index.entries[j].start;
        }
        if (typeof target.compareDocumentPosition === 'function') {
          var pos = target.compareDocumentPosition(n);
          if (pos & 4) { // DOCUMENT_POSITION_FOLLOWING
            return index.entries[j].start;
          }
        }
      }
    } else if (childNodes.length > 0) {
      var prev = childNodes[childNodes.length - 1];
      var lastEnd = -1;
      for (var k = 0; k < index.entries.length; k++) {
        var nd = index.entries[k].node;
        if (nd === prev || (prev.contains && prev.contains(nd))) {
          lastEnd = index.entries[k].end;
        }
      }
      if (lastEnd !== -1) return lastEnd;
    }
    void doc;
    return -1;
  }

  function globalOffsetToDomPoint(index, globalOffset, isEnd) {
    var entries = index.entries;
    if (entries.length === 0) return null;
    var clamped = Math.max(0, Math.min(globalOffset, index.fullText.length));
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (isEnd) {
        if (clamped > e.start && clamped <= e.end) {
          return { node: e.node, offset: clamped - e.start };
        }
        if (clamped === 0 && i === 0) {
          return { node: e.node, offset: 0 };
        }
      } else {
        if (clamped >= e.start && clamped < e.end) {
          return { node: e.node, offset: clamped - e.start };
        }
      }
    }
    var last = entries[entries.length - 1];
    return { node: last.node, offset: last.text.length };
  }

  function createQuoteSelector(range, rootEl) {
    if (!range) return null;
    var targetRoot = rootEl || (range.commonAncestorContainer ? range.commonAncestorContainer.ownerDocument : null);
    var index = buildTextIndex(targetRoot);
    var startOffset = domPointToGlobalOffset(index, range.startContainer, range.startOffset);
    var endOffset = domPointToGlobalOffset(index, range.endContainer, range.endOffset);

    var exact = '';
    if (startOffset >= 0 && endOffset > startOffset) {
      exact = index.fullText.slice(startOffset, endOffset);
    } else {
      exact = String(range.toString() || '');
    }

    if (!exact || !exact.trim()) return null;

    var prefix = startOffset >= 0
      ? index.fullText.slice(Math.max(0, startOffset - 36), startOffset)
      : '';
    var suffix = endOffset >= 0
      ? index.fullText.slice(endOffset, Math.min(index.fullText.length, endOffset + 36))
      : '';

    return {
      type: 'TextQuoteSelector',
      exact: exact,
      prefix: prefix,
      suffix: suffix,
      startOffset: startOffset >= 0 ? startOffset : 0,
      endOffset: endOffset >= 0 ? endOffset : exact.length,
      cssPath: getCssPath(range.commonAncestorContainer),
    };
  }

  function commonSuffixLength(a, b) {
    var i = a.length - 1;
    var j = b.length - 1;
    var count = 0;
    while (i >= 0 && j >= 0 && a.charCodeAt(i) === b.charCodeAt(j)) {
      count += 1;
      i -= 1;
      j -= 1;
    }
    return count;
  }

  function commonPrefixLength(a, b) {
    var limit = Math.min(a.length, b.length);
    var count = 0;
    while (count < limit && a.charCodeAt(count) === b.charCodeAt(count)) {
      count += 1;
    }
    return count;
  }

  function findCollapsedMatch(fullText, exact) {
    var normExact = exact.replace(/\s+/g, ' ').trim();
    if (!normExact) return null;
    // Build index map from collapsed string back to raw fullText indices
    var map = [];
    var normChars = [];
    var inSpace = false;
    for (var i = 0; i < fullText.length; i++) {
      var ch = fullText[i];
      if (/\s/.test(ch)) {
        if (!inSpace && normChars.length > 0) {
          normChars.push(' ');
          map.push(i);
          inSpace = true;
        }
      } else {
        normChars.push(ch);
        map.push(i);
        inSpace = false;
      }
    }
    var normFull = normChars.join('');
    var pos = normFull.indexOf(normExact);
    if (pos === -1) return null;
    var startRaw = map[pos];
    var endNormIdx = pos + normExact.length - 1;
    var endRaw = map[endNormIdx] + 1;
    return { start: startRaw, end: endRaw };
  }

  function resolveQuoteSelector(selector, rootEl) {
    if (!selector || !selector.exact) return null;
    var doc = rootEl && rootEl.nodeType === 9 ? rootEl : (rootEl ? rootEl.ownerDocument : null);
    if (!doc) return null;

    var index = buildTextIndex(rootEl);
    var fullText = index.fullText;
    var exact = selector.exact;
    var matches = [];
    var searchFrom = 0;

    while (searchFrom <= fullText.length - exact.length) {
      var found = fullText.indexOf(exact, searchFrom);
      if (found === -1) break;
      matches.push({ start: found, end: found + exact.length });
      searchFrom = found + 1;
    }

    var chosen = null;
    if (matches.length === 1) {
      chosen = matches[0];
    } else if (matches.length > 1) {
      var bestScore = -1;
      for (var i = 0; i < matches.length; i++) {
        var m = matches[i];
        var candPrefix = fullText.slice(Math.max(0, m.start - 36), m.start);
        var candSuffix = fullText.slice(m.end, Math.min(fullText.length, m.end + 36));
        var score = 0;
        if (selector.prefix) {
          score += commonSuffixLength(candPrefix, selector.prefix) * 3;
        }
        if (selector.suffix) {
          score += commonPrefixLength(candSuffix, selector.suffix) * 3;
        }
        var pt = globalOffsetToDomPoint(index, m.start, false);
        if (pt && selector.cssPath && getCssPath(pt.node) === selector.cssPath) {
          score += 20;
        }
        var dist = Math.abs(m.start - (selector.startOffset || 0));
        score += Math.max(0, 10 - dist / 100);
        if (score > bestScore) {
          bestScore = score;
          chosen = m;
        }
      }
    } else {
      chosen = findCollapsedMatch(fullText, exact);
    }

    if (!chosen) return null;

    var startPt = globalOffsetToDomPoint(index, chosen.start, false);
    var endPt = globalOffsetToDomPoint(index, chosen.end, true);
    if (!startPt || !endPt) return null;

    var range = doc.createRange();
    range.setStart(startPt.node, startPt.offset);
    range.setEnd(endPt.node, endPt.offset);
    return range;
  }

  function wrapRangeWithMark(doc, range, highlight) {
    if (!doc || !range || range.collapsed) return [];
    var colorId = normalizeColor(highlight.color);
    var body = doc.body || doc.documentElement;
    if (!body) return [];

    // Collect text nodes intersecting the range
    var textNodes = [];
    var walker = doc.createTreeWalker(
      body,
      4, // NodeFilter.SHOW_TEXT
      {
        acceptNode: function (node) {
          if (!node.nodeValue || node.nodeValue.length === 0) return 2;
          if (isExcludedElement(node.parentElement)) return 2;
          try {
            if (!range.intersectsNode(node)) return 2;
          } catch (_e) {
            return 2;
          }
          return 1;
        },
      }
    );
    var n;
    while ((n = walker.nextNode())) {
      textNodes.push(n);
    }

    if (textNodes.length === 0) return [];

    var startContainer = range.startContainer;
    var startOffset = range.startOffset;
    var endContainer = range.endContainer;
    var endOffset = range.endOffset;

    var createdMarks = [];
    for (var i = 0; i < textNodes.length; i++) {
      var node = textNodes[i];
      var s = node === startContainer ? startOffset : 0;
      var e = node === endContainer ? endOffset : node.nodeValue.length;
      if (s >= e) continue;

      // Skip whitespace-only segments between block nodes unless it's the only segment
      if (textNodes.length > 1 && !node.nodeValue.slice(s, e).trim()) {
        continue;
      }

      var targetNode = node;
      if (e < targetNode.nodeValue.length) {
        targetNode.splitText(e);
      }
      if (s > 0) {
        targetNode = targetNode.splitText(s);
      }

      // Avoid double-wrapping an already wrapped mark with same id
      if (targetNode.parentElement && targetNode.parentElement.getAttribute('data-wh-id') === highlight.id) {
        createdMarks.push(targetNode.parentElement);
        continue;
      }

      var mark = doc.createElement('mark');
      mark.className = 'wh-mark';
      mark.setAttribute('data-wh-id', highlight.id);
      mark.setAttribute('data-wh-color', colorId);
      if (highlight.note && highlight.note.trim()) {
        mark.setAttribute('data-wh-has-note', '1');
      }
      targetNode.parentNode.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      createdMarks.push(mark);
    }

    return createdMarks;
  }

  function unwrapHighlight(doc, highlightId) {
    if (!doc || !highlightId) return 0;
    var marks = doc.querySelectorAll('mark[data-wh-id="' + String(highlightId).replace(/"/g, '') + '"]');
    var count = marks.length;
    var parentsToNormalize = [];
    for (var i = 0; i < marks.length; i++) {
      var mark = marks[i];
      var parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
      if (parentsToNormalize.indexOf(parent) === -1) {
        parentsToNormalize.push(parent);
      }
    }
    for (var j = 0; j < parentsToNormalize.length; j++) {
      if (typeof parentsToNormalize[j].normalize === 'function') {
        parentsToNormalize[j].normalize();
      }
    }
    return count;
  }

  function updateMarkElementAttributes(doc, highlight) {
    if (!doc || !highlight) return;
    var marks = doc.querySelectorAll('mark[data-wh-id="' + String(highlight.id).replace(/"/g, '') + '"]');
    var colorId = normalizeColor(highlight.color);
    for (var i = 0; i < marks.length; i++) {
      marks[i].setAttribute('data-wh-color', colorId);
      if (highlight.note && highlight.note.trim()) {
        marks[i].setAttribute('data-wh-has-note', '1');
      } else {
        marks[i].removeAttribute('data-wh-has-note');
      }
    }
  }

  function reapplyHighlights(doc, highlights) {
    if (!doc || !Array.isArray(highlights)) return { applied: 0, missed: 0 };
    var applied = 0;
    var missed = 0;
    for (var i = 0; i < highlights.length; i++) {
      var h = highlights[i];
      if (!h || !h.id || !h.selector) {
        missed += 1;
        continue;
      }
      if (doc.querySelector('mark[data-wh-id="' + String(h.id).replace(/"/g, '') + '"]')) {
        updateMarkElementAttributes(doc, h);
        applied += 1;
        continue;
      }
      var range = resolveQuoteSelector(h.selector, doc);
      if (range && !range.collapsed) {
        var marks = wrapRangeWithMark(doc, range, h);
        if (marks.length > 0) {
          applied += 1;
        } else {
          missed += 1;
        }
      } else {
        missed += 1;
      }
    }
    return { applied: applied, missed: missed };
  }

  function escapeYamlString(val) {
    return String(val || '')
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ');
  }

  function formatBlockquote(text) {
    return String(text || '')
      .trim()
      .split(/\r?\n/)
      .map(function (line) {
        return '> ' + line.trim();
      })
      .join('\n');
  }

  function serializePageToMarkdown(pageEntry, options) {
    var opts = Object.assign({ includeFrontmatter: true, includeColorTags: true }, options || {});
    var title = (pageEntry && pageEntry.title) || (pageEntry && pageEntry.host) || 'Web Highlights';
    var url = (pageEntry && pageEntry.url) || '';
    var highlights = Array.isArray(pageEntry && pageEntry.highlights) ? pageEntry.highlights : [];
    var capturedAt = (pageEntry && pageEntry.updatedAt) || new Date().toISOString();

    var lines = [];
    if (opts.includeFrontmatter) {
      lines.push('---');
      lines.push('title: "' + escapeYamlString(title) + '"');
      if (url) lines.push('url: "' + escapeYamlString(url) + '"');
      lines.push('tags: [web-highlights, reading-notes]');
      lines.push('captured_at: "' + escapeYamlString(capturedAt) + '"');
      lines.push('highlights: ' + highlights.length);
      lines.push('---');
      lines.push('');
    }

    lines.push('# ' + title);
    if (url) {
      lines.push('');
      lines.push('Source: [' + url + '](' + url + ')');
    }
    lines.push('');

    if (highlights.length === 0) {
      lines.push('_No highlights captured on this page yet._');
      return lines.join('\n');
    }

    for (var i = 0; i < highlights.length; i++) {
      var h = highlights[i];
      var colorMeta = HIGHLIGHT_COLORS[normalizeColor(h.color)];
      var quote = (h.selector && h.selector.exact) || h.text || '';
      if (opts.includeColorTags) {
        lines.push('### ' + colorMeta.emoji + ' ' + colorMeta.label);
      }
      lines.push(formatBlockquote(quote));
      if (h.note && h.note.trim()) {
        lines.push('');
        lines.push('  - **Note:** ' + h.note.trim().replace(/\r?\n/g, ' '));
      }
      lines.push('');
    }

    return lines.join('\n').trim() + '\n';
  }

  function serializeAllToMarkdown(pagesMap, options) {
    var opts = Object.assign({ includeFrontmatter: true, includeColorTags: true }, options || {});
    var keys = Object.keys(pagesMap || {});
    var validPages = keys
      .map(function (k) { return pagesMap[k]; })
      .filter(function (p) { return p && Array.isArray(p.highlights) && p.highlights.length > 0; })
      .sort(function (a, b) {
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });

    if (validPages.length === 0) {
      return '# Web Highlighter Study Notes\n\n_No saved highlights yet._\n';
    }

    if (validPages.length === 1) {
      return serializePageToMarkdown(validPages[0], opts);
    }

    var totalCount = validPages.reduce(function (acc, p) { return acc + p.highlights.length; }, 0);
    var out = [];
    if (opts.includeFrontmatter) {
      out.push('---');
      out.push('title: "Web Highlighter Study Notes"');
      out.push('tags: [web-highlights, obsidian, reading-notes]');
      out.push('captured_at: "' + new Date().toISOString() + '"');
      out.push('pages: ' + validPages.length);
      out.push('highlights: ' + totalCount);
      out.push('---');
      out.push('');
    }
    out.push('# Web Highlighter Study Notes');
    out.push('');

    for (var i = 0; i < validPages.length; i++) {
      var body = serializePageToMarkdown(validPages[i], {
        includeFrontmatter: false,
        includeColorTags: opts.includeColorTags,
      });
      out.push(body.replace(/^# /, '## '));
      if (i < validPages.length - 1) {
        out.push('---');
        out.push('');
      }
    }
    return out.join('\n').trim() + '\n';
  }

  function exportLibraryJson(pagesMap) {
    return JSON.stringify({
      app: 'Web Highlighter: Notes & MD',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      pages: pagesMap || {},
    }, null, 2);
  }

  function parseImportedLibraryJson(jsonString, existingPages) {
    var parsed = JSON.parse(jsonString);
    var incoming = (parsed && parsed.pages) ? parsed.pages : parsed;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      throw new Error('Invalid Web Highlighter JSON backup format');
    }
    var merged = Object.assign({}, existingPages || {});
    var added = 0;
    Object.keys(incoming).forEach(function (rawKey) {
      var entry = incoming[rawKey];
      if (!entry || !Array.isArray(entry.highlights)) return;
      var normUrl = normalizePageUrl(entry.url || rawKey);
      if (!normUrl) return;
      var cur = merged[normUrl]
        ? Object.assign({}, merged[normUrl], { highlights: merged[normUrl].highlights.slice() })
        : {
            url: normUrl,
            host: entry.host || getHostFromUrl(normUrl),
            title: entry.title || getHostFromUrl(normUrl),
            updatedAt: entry.updatedAt || new Date().toISOString(),
            highlights: [],
          };
      var seen = {};
      cur.highlights.forEach(function (h) {
        if (h && h.id) seen[h.id] = true;
      });
      entry.highlights.forEach(function (h) {
        if (!h || !h.id || seen[h.id]) return;
        seen[h.id] = true;
        cur.highlights.push({
          id: String(h.id),
          color: normalizeColor(h.color),
          note: String(h.note || ''),
          createdAt: h.createdAt || new Date().toISOString(),
          updatedAt: h.updatedAt || new Date().toISOString(),
          selector: h.selector || { type: 'TextQuoteSelector', exact: String(h.text || ''), prefix: '', suffix: '', startOffset: 0, endOffset: 0, cssPath: '' },
        });
        added += 1;
      });
      if (cur.highlights.length > 0) {
        merged[normUrl] = cur;
      }
    });
    return { pages: merged, addedCount: added };
  }

  function formatCitationDate(isoString) {
    var d = isoString ? new Date(isoString) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
  }

  function buildCitationBlock(highlight, pageTitle, pageUrl) {
    var rawQuote = (highlight && highlight.selector && highlight.selector.exact) || (highlight && highlight.text) || '';
    var cleanQuote = String(rawQuote || '').trim().replace(/\r?\n+/g, ' ');
    var colorId = normalizeColor(highlight && highlight.color);
    var colorMeta = HIGHLIGHT_COLORS[colorId];
    var title = String(pageTitle || getHostFromUrl(pageUrl) || 'Web Source').trim();
    var dateStr = formatCitationDate((highlight && (highlight.updatedAt || highlight.createdAt)) || '');
    var sourceLine = pageUrl
      ? '— [' + title + '](' + pageUrl + ') · Highlighted ' + dateStr
      : '— ' + title + ' · Highlighted ' + dateStr;
    var lines = [
      '> "' + cleanQuote + '"',
      sourceLine,
      'Tag: ' + colorMeta.emoji + ' ' + colorMeta.label + ' (#' + colorId + ')',
    ];
    if (highlight && highlight.note && highlight.note.trim()) {
      lines.push('Note: ' + highlight.note.trim().replace(/\r?\n+/g, ' '));
    }
    return lines.join('\n');
  }

  function buildCitationMarkdown(highlight, pageTitle, pageUrl) {
    return buildCitationBlock(highlight, pageTitle, pageUrl);
  }

  var api = {
    HIGHLIGHT_COLORS: HIGHLIGHT_COLORS,
    COLOR_ORDER: COLOR_ORDER,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    generateId: generateId,
    normalizeColor: normalizeColor,
    normalizePageUrl: normalizePageUrl,
    getHostFromUrl: getHostFromUrl,
    getCssPath: getCssPath,
    collectTextNodes: collectTextNodes,
    buildTextIndex: buildTextIndex,
    createQuoteSelector: createQuoteSelector,
    resolveQuoteSelector: resolveQuoteSelector,
    wrapRangeWithMark: wrapRangeWithMark,
    unwrapHighlight: unwrapHighlight,
    updateMarkElementAttributes: updateMarkElementAttributes,
    reapplyHighlights: reapplyHighlights,
    serializePageToMarkdown: serializePageToMarkdown,
    serializeAllToMarkdown: serializeAllToMarkdown,
    exportLibraryJson: exportLibraryJson,
    parseImportedLibraryJson: parseImportedLibraryJson,
    formatCitationDate: formatCitationDate,
    buildCitationBlock: buildCitationBlock,
    buildCitationMarkdown: buildCitationMarkdown,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    rootScope.HighlightEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
