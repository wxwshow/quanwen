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

function openCodeState(text) {
  const newline = text.indexOf('\n');
  if (newline < 0) return null;
  const opening = FENCE.exec(text.slice(0, newline));
  if (!opening) return null;
  const marker = opening[1];
  const lines = text.slice(newline + 1).split('\n');
  const closing = lines.findIndex((line) => line.trim().startsWith(marker));
  return {
    opening: text.slice(0, newline + 1),
    marker,
    closed: closing >= 0,
    body: closing >= 0 ? lines.slice(0, closing).join('\n') : lines.join('\n'),
  };
}

function createListState(node, text, start) {
  const created = [];
  let stack = [], cursor = start, buffer = '', pendingBlank = false, partial = null;
  const updateItem = (item) => {
    for (const child of [...item.li.childNodes]) {
      if (child.nodeType !== 1 || !['UL', 'OL'].includes(child.tagName)) child.remove();
    }
    const html = item.text.split('\n').map(inline).join('<br>');
    const nested = [...item.li.childNodes].find((child) => child.nodeType === 1 && ['UL', 'OL'].includes(child.tagName));
    if (nested) nested.insertAdjacentHTML('beforebegin', html);
    else item.li.insertAdjacentHTML('beforeend', html);
  };
  const addItem = (match) => {
    const indent = match[1].replace(/\t/g, '    ').length;
    const ordered = /\d/.test(match[2]);
    const tag = ordered ? 'ol' : 'ul';
    while (stack.length && indent < stack[stack.length - 1].indent) stack.pop();
    let top = stack[stack.length - 1];
    let list;
    if (!top || indent > top.indent) {
      list = document.createElement(tag);
      if (ordered && parseInt(match[2], 10) !== 1) list.start = parseInt(match[2], 10);
      (top ? top.li : node).append(list);
      created.push(list);
      stack.push({ indent, tag, list, li: null, item: null });
    } else if (top.tag !== tag) {
      list = document.createElement(tag);
      top.list.parentNode.append(list);
      created.push(list);
      stack[stack.length - 1] = { indent, tag, list, li: null, item: null };
    } else list = top.list;
    const li = document.createElement('li');
    const item = { li, text: match[3] };
    list.append(li);
    created.push(li);
    updateItem(item);
    stack[stack.length - 1] = { indent, tag, list, li, item };
  };
  const snapshot = () => ({ stack: stack.slice(), createdLength: created.length, pendingBlank });
  const undoPartial = () => {
    if (!partial) return;
    for (let index = created.length - 1; index >= partial.createdLength; index--) created[index].remove();
    created.length = partial.createdLength;
    stack = partial.stack;
    pendingBlank = partial.pendingBlank;
    if (partial.item) {
      partial.item.text = partial.previousText;
      updateItem(partial.item);
    }
    partial = null;
  };
  const applyPartial = (line) => {
    if (!line.trim()) return true;
    const saved = snapshot();
    const match = LIST.exec(line);
    if (match) {
      pendingBlank = false;
      addItem(match);
      partial = saved;
      return true;
    }
    const item = stack[stack.length - 1]?.item;
    if (item && !pendingBlank && /^\s{2,}/.test(line)) {
      const previousText = item.text;
      item.text += `\n${line.trim()}`;
      updateItem(item);
      partial = { ...saved, item, previousText };
      return true;
    }
    return 'tail';
  };
  const processLine = (line) => {
    if (!line.trim()) { if (stack.length) pendingBlank = true; return true; }
    if (pendingBlank) {
      if (!LIST.test(line)) return false;
      pendingBlank = false;
    }
    const match = LIST.exec(line);
    if (match) { addItem(match); return true; }
    const item = stack[stack.length - 1]?.item;
    if (item && /^\s{2,}/.test(line)) {
      item.text += `\n${line.trim()}`;
      updateItem(item);
      return true;
    }
    return false;
  };
  const update = (added) => {
    undoPartial();
    const parts = (buffer + added).split('\n');
    buffer = '';
    let position = cursor;
    for (let index = 0; index < parts.length - 1; index++) {
      const line = parts[index];
      if (!processLine(line)) return { ok: false, end: position };
      position += line.length + 1;
    }
    cursor = position;
    buffer = parts.at(-1);
    if (buffer) {
      const partialResult = applyPartial(buffer);
      if (partialResult === 'tail') return { ok: true, tail: cursor };
    }
    return { ok: true };
  };
  const initial = update(text.slice(start));
  return { kind: 'list', start, received: text.length - start, update, initial };
}

function createTableState(node, text, start) {
  const headerEnd = text.indexOf('\n', start);
  if (headerEnd < 0) return null;
  const header = text.slice(start, headerEnd);
  const ruleEnd = text.indexOf('\n', headerEnd + 1);
  if (ruleEnd < 0) return null;
  const rule = text.slice(headerEnd + 1, ruleEnd < 0 ? text.length : ruleEnd);
  if (!header.includes('|') || !TABLE_RULE.test(rule)) return null;
  if (FENCE.test(header) || HR.test(header) || /^\s*>/.test(header) || /^\s{0,3}#{1,6}\s+/.test(header) || LIST.test(header)) return null;
  const head = splitRow(header);
  const wrapper = document.createElement('div');
  wrapper.className = 'md-table';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const cell of head) {
    const th = document.createElement('th');
    th.innerHTML = inline(cell);
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  table.append(thead, tbody);
  wrapper.append(table);
  node.append(wrapper);
  const created = [wrapper];
  let cursor = ruleEnd < 0 ? text.length : ruleEnd + 1;
  let buffer = '', partialLength = created.length;
  const appendRow = (line) => {
    const row = splitRow(line);
    const tr = document.createElement('tr');
    head.forEach((_, index) => {
      const td = document.createElement('td');
      td.innerHTML = inline(row[index] ?? '');
      tr.append(td);
    });
    tbody.append(tr);
    created.push(tr);
  };
  const undoPartial = () => {
    while (created.length > partialLength) created.pop().remove();
  };
  const processLine = (line) => {
    if (!line.trim() || !line.includes('|')) return false;
    appendRow(line);
    return true;
  };
  const update = (added) => {
    undoPartial();
    const parts = (buffer + added).split('\n');
    buffer = '';
    let position = cursor;
    for (let index = 0; index < parts.length - 1; index++) {
      const line = parts[index];
      if (!processLine(line)) return { ok: false, end: position };
      position += line.length + 1;
    }
    cursor = position;
    buffer = parts.at(-1);
    partialLength = created.length;
    if (buffer.trim() && !buffer.includes('|')) return { ok: true, tail: cursor };
    if (buffer.trim()) appendRow(buffer);
    return { ok: true };
  };
  const initial = update(text.slice(cursor));
  return { kind: 'table', start, received: text.length - start, update, initial };
}

export function createMarkdownAppender(node) {
  let source = '', scanned = 0, committed = 0, stable = 0, pendingStable = 0, fence = '', committedNodes = 0, activeCode = null;
  let inList = false, listBlank = false, activeList = null, activeTable = null;
  const reset = () => {
    source = ''; scanned = 0; committed = 0; stable = 0; pendingStable = 0; fence = ''; committedNodes = 0; activeCode = null;
    inList = false; listBlank = false; activeList = null; activeTable = null;
    node.replaceChildren();
  };
  return (value) => {
    const text = String(value ?? '').replace(/\r\n?/g, '\n');
    if (!text.startsWith(source)) reset();
    const added = text.slice(source.length);
    if (!added) return;
    source = text;
    let cursor = scanned;
    while (cursor < text.length) {
      const newline = text.indexOf('\n', cursor);
      if (newline < 0) break;
      const line = text.slice(cursor, newline);
      if (fence) {
        if (line.trim().startsWith(fence)) fence = '';
      } else if (!line.trim()) {
        if (!pendingStable) pendingStable = newline + 1;
        if (inList) listBlank = true;
      } else {
        const listItem = LIST.test(line);
        if (inList && !listBlank && !listItem && /^\s{2,}/.test(line)) {
          cursor = newline + 1;
          continue;
        }
        if (pendingStable && !listItem) stable = pendingStable;
        pendingStable = 0;
        inList = listItem;
        listBlank = false;
        const opening = FENCE.exec(line);
        if (opening) {
          stable = Math.max(stable, cursor);
          fence = opening[1];
        }
      }
      cursor = newline + 1;
    }
    scanned = cursor;
    if (activeCode) {
      const tail = text.slice(committed);
      const code = tail.startsWith(activeCode.opening) ? openCodeState(tail) : null;
      if (code && !code.closed) {
        activeCode.node.querySelector('code').textContent = code.body;
        return;
      }
      activeCode = null;
    }
    for (const active of [activeList, activeTable]) {
      if (!active) continue;
      while (node.childNodes.length > active.nodeCount) node.lastChild.remove();
      const added = text.slice(committed + active.start + active.received);
      active.received += added.length;
      const result = active.update(added);
      if (result.ok) {
        active.nodeCount = node.childNodes.length;
        if (result.tail !== undefined) {
          const partial = renderMarkdown(text.slice(committed + active.start + result.tail));
          if (partial) node.insertAdjacentHTML('beforeend', partial);
        }
        return;
      }
      committed += active.start + result.end;
      committedNodes = node.childNodes.length;
      stable = Math.max(stable, committed);
      if (active === activeList) activeList = null;
      else activeTable = null;
      break;
    }
    while (node.childNodes.length > committedNodes) node.lastChild.remove();
    if (stable > committed) {
      node.insertAdjacentHTML('beforeend', renderMarkdown(text.slice(committed, stable)));
      committed = stable;
      committedNodes = node.childNodes.length;
    }
    while (true) {
      const remaining = text.slice(committed);
      const start = remaining.search(/\S/);
      if (start < 0) break;
      const block = remaining.slice(start);
      const active = LIST.test(block) ? createListState(node, remaining, start) : createTableState(node, remaining, start);
      if (!active) break;
      if (active.initial.ok) {
        active.nodeCount = node.childNodes.length;
        if (active.kind === 'list') activeList = active;
        else activeTable = active;
        if (active.initial.tail !== undefined) {
          const partial = renderMarkdown(text.slice(committed + active.start + active.initial.tail));
          if (partial) node.insertAdjacentHTML('beforeend', partial);
        }
        return;
      }
      committed += active.start + active.initial.end;
      committedNodes = node.childNodes.length;
      stable = Math.max(stable, committed);
    }
    const tail = renderMarkdown(text.slice(committed));
    if (tail) node.insertAdjacentHTML('beforeend', tail);
    const code = openCodeState(text.slice(committed));
    if (code && !code.closed) activeCode = { opening: code.opening, node: node.lastElementChild };
  };
}
