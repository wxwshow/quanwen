// 轻量、安全的 Markdown 渲染：先对原文整体转义，再只插入固定白名单标签。
// 不产生任何属性来自模型输出的 HTML（链接只显示为文字），因此无需额外的消毒库。

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function emphasis(raw) {
  let s = esc(raw);
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1<em>$2</em>');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1<span class="md-link"> $2</span>');
  return s;
}

function inline(raw) {
  let html = '';
  let last = 0;
  const re = /`([^`\n]+)`/g;
  let match;
  while ((match = re.exec(raw))) {
    html += emphasis(raw.slice(last, match.index)) + `<code>${esc(match[1])}</code>`;
    last = re.lastIndex;
  }
  return html + emphasis(raw.slice(last));
}

const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const FENCE = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const splitRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

function renderList(items) {
  let html = '';
  const stack = [];
  for (const item of items) {
    const tag = item.ordered ? 'ol' : 'ul';
    while (stack.length && item.indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
    const top = stack[stack.length - 1];
    if (!top || item.indent > top.indent) {
      html += `<${tag}${item.ordered && item.start !== 1 ? ` start="${item.start}"` : ''}>`;
      stack.push({ indent: item.indent, tag });
    } else if (top.tag !== tag) {
      html += `</li></${top.tag}><${tag}>`; top.tag = tag;
    } else {
      html += '</li>';
    }
    html += `<li>${item.text.split('\n').map(inline).join('<br>')}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return html;
}

// 流式输出或中途停止时，最后一段常常只有半个强调标记（如“预览，**”或“**不会调用”）。
// 去掉末尾孤立的标记，并为尚未闭合的强调临时补上闭合，避免把 ** 原样显示出来。
function balanceTail(text) {
  const fenceCount = (text.match(/^\s*(```|~~~)/gm) || []).length;
  if (fenceCount % 2 === 1) return text; // 代码块尚未结束，交给代码块逻辑处理
  // 行内强调按行解析，所以只需修正最后一行。
  const start = text.lastIndexOf('\n') + 1;
  const head = text.slice(0, start);
  let tail = text.slice(start);
  if (FENCE.test(tail) || HR.test(tail)) return text;
  const count = (marker) => (tail.match(new RegExp(marker.replace(/[*~]/g, '\\$&'), 'g')) || []).length;
  for (const marker of ['**', '__', '~~']) {
    if (count(marker) % 2 === 0) continue;
    const trimmed = tail.replace(/\s+$/, '');
    if (trimmed.endsWith(marker)) tail = trimmed.slice(0, -marker.length);
    else tail = `${trimmed}${marker}`;
  }
  const ticks = (tail.match(/`/g) || []).length;
  if (ticks % 2 === 1) {
    const trimmed = tail.replace(/\s+$/, '');
    tail = trimmed.endsWith('`') ? trimmed.slice(0, -1) : `${trimmed}\``;
  }
  return head + tail;
}

export function renderMarkdown(source) {
  const lines = balanceTail(String(source ?? '').replace(/\r\n?/g, '\n')).split('\n');
  const out = [];
  let paragraph = [];
  const flush = () => { if (paragraph.length) { out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`); paragraph = []; } };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
      i++;
      out.push(`<div class="md-code"><div class="md-code-head"><span>${esc(fence[2] || 'text')}</span><button type="button" class="md-copy" data-copy-code>复制代码</button></div><pre><code>${esc(code.join('\n'))}</code></pre></div>`);
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flush(); const level = Math.min(6, heading[1].length + 2); out.push(`<h${level}>${inline(heading[2])}</h${level}>`); i++; continue; }
    if (HR.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      flush();
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      out.push(`<div class="md-table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${head.map((_, index) => `<td>${inline(row[index] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (LIST.test(line)) {
      flush();
      const items = [];
      while (i < lines.length) {
        const match = LIST.exec(lines[i]);
        if (match) {
          items.push({ indent: match[1].replace(/\t/g, '    ').length, ordered: /\d/.test(match[2]), start: parseInt(match[2], 10) || 1, text: match[3] });
          i++;
        } else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i])) {
          items[items.length - 1].text += `\n${lines[i++].trim()}`;
        } else if (!lines[i].trim() && i + 1 < lines.length && LIST.test(lines[i + 1])) {
          i++;
        } else break;
      }
      out.push(renderList(items));
      continue;
    }
    paragraph.push(line);
    i++;
  }
  flush();
  return out.join('');
}
