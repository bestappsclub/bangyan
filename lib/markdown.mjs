// Small Markdown → HTML for lesson pages: headings, paragraphs, lists, tables, code, quotes,
// bold/italic/code/links. Input is escaped first, so raw HTML in Markdown never passes through.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** linkFor(href) → a safe href or null (render the text only). */
export function inline(text, linkFor = (h) => (/^https?:\/\//.test(h) ? h : null)) {
  const codes = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_, label, href) => {
    const h = linkFor(href.replace(/&amp;/g, '&'));
    return h ? `<a href="${esc(h)}"${/^https?:/.test(h) ? ' rel="noopener"' : ''}>${label}</a>` : label;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

export function markdown(md, { linkFor, headingOffset = 0 } = {}) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const il = (t) => inline(t, linkFor);
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) buf.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const n = Math.min(6, h[1].length + headingOffset);
      out.push(`<h${n}>${il(h[2])}</h${n}>`);
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(cells(lines[i]));
      out.push(`<div class="tablewrap"><table><thead><tr>${head.map((c) => `<th>${il(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${il(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const start = ordered ? Number(line.match(/\d+/)[0]) : 1;
      const items = [];
      while (i < lines.length && (/^\s*([-*]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const m = lines[i].match(/^(\s*)(?:[-*]|\d+[.)])\s+(.*)$/);
        if (m) items.push({ depth: m[1].length >= 2 ? 1 : 0, text: m[2] });
        else items[items.length - 1].text += ` ${lines[i].trim()}`;
        i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}${start > 1 ? ` start="${start}"` : ''}>${items.map((it) => `<li${it.depth ? ' class="sub"' : ''}>${il(it.text)}</li>`).join('')}</${tag}>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const buf = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]); i++) buf.push(lines[i].replace(/^>\s?/, ''));
      out.push(`<blockquote>${il(buf.join(' '))}</blockquote>`);
      continue;
    }
    if (!line.trim() || /^-{3,}$/.test(line.trim())) { i++; continue; }
    const buf = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*([-*]|\d+[.)])\s+|>|\s*\|)/.test(lines[i]); i++) buf.push(lines[i].trim());
    if (!buf.length) { buf.push(lines[i].trim()); i++; }
    out.push(`<p>${il(buf.join(' '))}</p>`);
  }
  return out.join('\n');
}

/** Body of the section whose heading matches `re` (up to the next heading of the same or higher level). */
export function sectionText(md, re) {
  const lines = String(md).split('\n');
  const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && re.test(l));
  if (start < 0) return '';
  const level = lines[start].match(/^#+/)[0].length;
  const body = [];
  for (let j = start + 1; j < lines.length; j++) {
    const m = lines[j].match(/^(#+)\s/);
    if (m && m[1].length <= level) break;
    body.push(lines[j]);
  }
  return body.join('\n').trim();
}
