// Keep the exact snapshot out of the data rendered in the dashboard.
const lyraTaskSources = new WeakMap();
const lyraTaskWrites = new WeakSet();

function lyraTimestamp(value) {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) {
    // Older versions of the tracker used Unix timestamps in seconds.
    return Number(value) * (Number(value) < 1e11 ? 1000 : 1);
  }
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function lyraReadTimer(lines, result) {
  let tracker;
  try { tracker = JSON.parse(lines.join('\n')); } catch { return; }
  if (!Array.isArray(tracker?.entries)) return;
  const todo = tracker.entries.slice();
  while (todo.length) {
    const entry = todo.pop();
    if (!entry || typeof entry !== 'object') continue;
    if (Array.isArray(entry.subEntries) && entry.subEntries.length) {
      // After pause/resume the parent is just a container for the active intervals.
      for (const part of entry.subEntries) todo.push(part);
      continue;
    }
    const start = lyraTimestamp(entry.startTime);
    if (!Number.isFinite(start)) continue;
    if (entry.endTime == null || entry.endTime === '') {
      result.running = true;
      result.starts.push(start);
    } else {
      const end = lyraTimestamp(entry.endTime);
      if (Number.isFinite(end) && end >= start) result.elapsed = (result.elapsed ?? 0) + end - start;
    }
  }
}

function lyraStudySeconds(parsed, now = Date.now()) {
  let elapsed = parsed?.elapsed ?? null;
  for (const start of parsed?.starts ?? []) {
    if (now >= start) elapsed = (elapsed ?? 0) + (now - start);
  }
  return elapsed == null ? null : Math.floor(elapsed / 1000);
}

const lyraBoxLine = /^([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[)([ xX])\](?=[ \t]|$)/;
function lyraMarkdownSource(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function lyraParseToday(source, file) {
  const snapshot = {source: lyraMarkdownSource(source), file, path: file?.path};
  const result = {tasks: [], running: false, starts: [], elapsed: null};
  const lines = snapshot.source.split('\n');
  let yaml = /^---[ \t]*$/.test(lines[0]);
  let fence = null, comment = null, section = '未分组', sectionLine = -1;
  const indents = [0];

  function visible(content) {
    // Ignore multiline Obsidian and HTML comments. Inline code may itself
    // contain literal comment markers.
    let out = '', pos = 0;
    while (pos < content.length) {
      if (comment) {
        const end = content.indexOf(comment, pos);
        if (end < 0) break;
        pos = end + comment.length;
        comment = null;
        out += ' ';
      } else {
        const token = /\\.|(\x60+).*?\1|%%|<!--/g;
        token.lastIndex = pos;
        const hit = token.exec(content);
        if (!hit) return out + content.slice(pos);
        out += content.slice(pos, hit.index);
        pos = token.lastIndex;
        if (hit[0] === '<!--') comment = '-->';
        else if (hit[0] === '%%') comment = '%%';
        else out += hit[0];
      }
    }
    return out;
  }

  for (let line = 0; line < lines.length; line++) {
    const raw = lines[line];
    if (yaml) {
      if (line > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(raw)) yaml = false;
      continue;
    }
    const prefix = /^(?: {0,3}>[ \t]?)+/.exec(raw)?.[0] ?? '';
    const content = raw.slice(prefix.length);
    if (fence) {
      const close = /^[ \t]*(\x60{3,}|~{3,})[ \t]*$/.exec(content);
      if (close && close[1].startsWith(fence.marker)) {
        if (fence.timer) lyraReadTimer(fence.timer, result);
        fence = null;
      } else if (fence.timer) fence.timer.push(content);
      continue;
    }
    if (!content.trim()) continue;
    const indent = /^[ \t]*/.exec(content)[0].replace(/\t/g, '    ').length;
    while (indent < indents[indents.length - 1]) indents.pop();
    if (!comment && indent >= indents[indents.length - 1] + 4) continue;
    const open = !comment && /^[ \t]*(\x60{3,}|~{3,})(.*)$/.exec(content);
    if (open) {
      fence = {marker: open[1], timer: open[2].trim() === 'simple-time-tracker' ? [] : null};
      continue;
    }
    const text = visible(content);
    const heading = /^[ \t]*#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
    if (heading) {
      section = heading[1].replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, name, alias) => alias || name);
      sectionLine = line;
      continue;
    }
    const list = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/.exec(text);
    if (!list) continue;
    indents.push(list[0].replace(/\t/g, '    ').length);
    const box = lyraBoxLine.exec(text);
    if (!box || !content.startsWith(box[0])) continue;
    const label = text.slice(box[0].length).trim();
    if (!label) continue;
    const task = {text: label, done: box[2] !== ' ', section, sectionLine, line};
    lyraTaskSources.set(task, {snapshot, prefix, content, line, done: task.done});
    result.tasks.push(task);
  }
  return result;
}

function lyraTodayEditor(app, file) {
  let editor = null;
  for (const leaf of app.workspace?.getLeavesOfType?.('markdown') ?? []) {
    const view = leaf.view;
    if (view?.file !== file || !view.editor || view.getMode?.() === 'preview') continue;
    if (editor && editor.getValue() !== view.editor.getValue()) {
      throw Error('日记在多个编辑窗口中的内容不一致，请先确认日记。');
    }
    editor = view.editor;
  }
  return editor;
}

async function lyraNextTaskLine(app, path, content, done) {
  const box = lyraBoxLine.exec(content);
  const column = box[1].length;
  const simple = content.slice(0, column) + (done ? ' ' : 'x') + content.slice(column + 1);
  const api = app.plugins?.getPlugin?.('obsidian-tasks-plugin')?.apiV1;
  if (typeof api?.executeToggleTaskDoneCommand !== 'function') return simple;
  const next = await api.executeToggleTaskDoneCommand(content, path);
  const check = typeof next === 'string' && lyraBoxLine.exec(next);
  // A recurrence can emit a second task. Other custom states can remove a line.
  // Keep those operations in the native editor, where the user sees the result.
  if (!check || /[\r\n]/.test(next) || (check[2] !== ' ') === done) {
    throw Error('此任务包含重复规则或特殊状态，请直接在日记中操作。');
  }
  // Accept the completion date from Tasks, retaining the original list marker.
  const body = content.slice(box[0].length);
  const replacement = next.slice(check[0].length);
  const plain = s => s.replace(/✅\s*\d{4}-\d\d-\d\d|\[completion::\s*\d{4}-\d\d-\d\d\]/gi, '').trim().replace(/[ \t]+/g, ' ');
  if (plain(body) !== plain(replacement)) throw Error('此操作还会更改其他任务信息，请直接在日记中操作。');
  if (body.trim() === replacement.trim()) return simple;
  return simple.slice(0, box[0].length) + replacement;
}

async function lyraToggleTask(app, file, task) {
  const info = lyraTaskSources.get(task);
  const vault = app.vault;
  const conflict = () => Error('日记已更改，请刷新今日任务后再试。');
  if (!info || file?.extension !== 'md' || lyraTaskWrites.has(file)) throw conflict();
  const {snapshot, prefix, content, line, done} = info;
  const path = file.path;
  if (snapshot.file && (snapshot.file !== file || snapshot.path !== path)) throw conflict();
  function verifyFile() {
    if (file.path !== path || vault.getAbstractFileByPath(path) !== file) throw conflict();
  }
  function checkSource(source) {
    verifyFile();
    if (lyraMarkdownSource(source) !== snapshot.source) throw conflict();
  }

  lyraTaskWrites.add(file);
  try {
    verifyFile();
    const next = prefix + await lyraNextTaskLine(app, path, content, done);
    const editor = lyraTodayEditor(app, file);
    if (editor) {
      // Edit through CodeMirror so pending changes and native undo survive.
      const source = editor.getValue();
      checkSource(source);
      const bom = !line && source.startsWith('\uFEFF') ? 1 : 0;
      editor.replaceRange(next, {line, ch: bom}, {line, ch: bom + prefix.length + content.length});
      return lyraParseToday(editor.getValue(), file);
    }
    let updated;
    await vault.process(file, source => {
      checkSource(source);
      if (lyraTodayEditor(app, file)) throw conflict();
      // Preserve mixed CRLF/LF and any BOM byte for byte outside the target line.
      const parts = source.split(/(\r\n?|\n)/);
      parts[2 * line] = (!line && source.startsWith('\uFEFF') ? '\uFEFF' : '') + next;
      updated = parts.join('');
      return updated;
    });
    return lyraParseToday(updated, file);
  } finally {
    lyraTaskWrites.delete(file);
  }
}
