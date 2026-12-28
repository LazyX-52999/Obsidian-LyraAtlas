'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const api = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'today.js'), 'utf8'), api);
const {lyraParseToday: parse, lyraStudySeconds: seconds, lyraToggleTask: toggle} = api;
const ticks = '\x60\x60\x60';
const timer = entries => [ticks + 'simple-time-tracker', JSON.stringify({entries}), ticks].join('\n');

function diary(text, handler) {
  const file = {path: 'Journal/2024-03-02.md', extension: 'md'};
  const state = {text, file, leaves: [], writes: 0};
  state.app = {
    workspace: {getLeavesOfType: () => state.leaves},
    plugins: {getPlugin: id => id === 'obsidian-tasks-plugin' && handler
      ? {apiV1: {executeToggleTaskDoneCommand: handler}} : null},
    vault: {
      getAbstractFileByPath: key => key === state.file?.path ? state.file : null,
      process: async (target, patch) => {
        assert.equal(target, file);
        const updated = patch(state.text);
        assert.equal(typeof updated, 'string');
        state.text = updated;
        state.writes++;
      }
    }
  };
  state.editor = (source, mode = 'source') => {
    const editor = {
      getValue: () => source,
      replaceRange: (value, start, end) => {
        assert.equal(start.line, end.line);
        const lines = source.split('\n');
        const old = lines[start.line];
        lines[start.line] = old.slice(0, start.ch) + value + old.slice(end.ch);
        source = lines.join('\n');
      }
    };
    state.leaves.push({view: {file, editor, getMode: () => mode}});
    return editor;
  };
  return state;
}

test('Whole-note list keeps duplicate items in the original five sections', () => {
  const text = [
    '\uFEFF---', '- [ ] YAML list', '---', '    - [ ] code sample',
    '%% comment', '- [ ] private', '%%', '<!--', '- [ ] private', '-->',
    '~~~md', '## ignored', '- [ ] not real', '~~~',
    ticks + 'md', '- [ ] not real either', ticks, '### Plan',
    '- [ ] A', '- [X] B ✅ 2024-03-02', '- [ ] C',
    '### Health', '1. [ ] D', '    * [ ] E %% hidden %%',
    '### [[Folder/Workout|Exercise]]', '> - [ ] C',
    '### Reading', '+ [ ] A', '### Practice', '- [ ] B'
  ].join('\r\n');
  const {tasks} = parse(text);
  assert.equal(tasks.length, 8);
  assert.equal(tasks.filter(t => t.done).length, 1);
  assert.deepEqual(Array.from(tasks, t => t.section),
    ['Plan', 'Plan', 'Plan', 'Health', 'Health', 'Exercise', 'Reading', 'Practice']);
  assert.equal(tasks[4].text, 'E');
  assert.equal(tasks[0].text, tasks[6].text);
  assert.notEqual(tasks[0].sectionLine, tasks[6].sectionLine);
});

test('Study time sums all blocks and live subentries without counting their parent or pauses', () => {
  const start = Date.parse('2024-03-02T12:09:16+08:00');
  const first = timer([{name: 'Study', startTime:'2024-03-02T12:09:16+08:00', endTime:'2024-03-02T15:09:17+08:00'}]);
  assert.equal(seconds(parse(first)), 10801);
  const more = timer([{startTime: start, endTime: start + 86400000, subEntries: [
    {name: 'Part 1', startTime: String(start / 1000), endTime: start / 1000 + 2.6},
    {subEntries: [{name: 'Part 2', startTime: start + 6600, endTime: null}]}
  ]}]);
  const now = parse(first + '\n' + more);
  assert.equal(now.running, true);
  assert.equal(seconds(now, start + 10000), 10807);
  assert.equal(seconds(now, start + 19000), 10816);
});

test('Invalid, commented and nested example timers do not add study time', () => {
  const fake = timer([{startTime: 1700000000, endTime: 1700000010}]);
  const bad = [
    ticks + 'simple-time-tracker', 'not json', ticks,
    '<!--', fake, '-->', '%%', fake, '%%',
    ticks + '\x60md', fake, ticks + '\x60',
    timer([null, {}, {startTime: 'bad'}, {startTime: 1700000001, endTime: 1700000000}])
  ].join('\n');
  assert.equal(seconds(parse(bad)), null);
  assert.equal(seconds(parse(bad + '\n' + fake)), 10);
  assert.equal(seconds(parse(timer([{startTime: 1700000000, endTime: 1700000000}]))), 0);
});

test('Toggle only the selected duplicate, preserving BOM, mixed endings, comments and quote prefixes', async () => {
  const text = '\uFEFF- [ ] A\r\n### Work\n> - [ ] A %% keep %%\r\n- [ ] A\n';
  const d = diary(text);
  const result = await toggle(d.app, d.file, parse(d.text, d.file).tasks[1]);
  assert.equal(d.text, text.replace('> - [ ]', '> - [x]'));
  assert.equal(result.tasks[1].done, true);
  const back = await toggle(d.app, d.file, result.tasks[1]);
  assert.equal(d.text, text);
  await toggle(d.app, d.file, back.tasks[0]);
  assert.equal(d.text, text.replace('- [ ]', '- [x]'));
  assert.equal(d.writes, 3);
});

test('The Tasks API controls completion dates and never creates extra lines', async () => {
  const original = '> - [ ] Note';
  const d = diary(original, (line, filePath) => {
    assert.equal(filePath, d.file.path);
    return line === '- [ ] Note' ? '- [x] Note ✅ 2024-03-02' : '- [ ] Note';
  });
  const done = await toggle(d.app, d.file, parse(d.text, d.file).tasks[0]);
  assert.equal(d.text, '> - [x] Note ✅ 2024-03-02');
  await toggle(d.app, d.file, done.tasks[0]);
  assert.equal(d.text, original);
  for (const output of ['- [x] Note\n- [ ] Next', '', '- [/] Note', '- [x] Replaced']) {
    const f = diary(original, () => output);
    await assert.rejects(toggle(f.app, f.file, parse(f.text, f.file).tasks[0]), /日记/);
    assert.equal(f.writes, 0);
  }
});

test('Current editor wins over disk, but stale snapshots and divergent editors fail closed', async () => {
  const d = diary('- [ ] Note');
  const editor = d.editor('Unsaved\n- [ ] Note');
  await assert.rejects(toggle(d.app, d.file, parse(d.text, d.file).tasks[0]), /刷新/);
  const updated = await toggle(d.app, d.file, parse(editor.getValue(), d.file).tasks[0]);
  assert.equal(editor.getValue(), 'Unsaved\n- [x] Note');
  assert.equal(updated.tasks[0].done, true);
  assert.equal(d.writes, 0);
  d.editor('other unsaved edits');
  await assert.rejects(toggle(d.app, d.file, updated.tasks[0]), /不一致/);
  assert.equal(editor.getValue(), 'Unsaved\n- [x] Note');
  assert.equal(d.writes, 0);
});

test('Only one click can consume a snapshot and moved or edited files are never overwritten', async () => {
  const d = diary('- [ ] Note');
  d.editor('old preview', 'preview');
  const task = parse(d.text, d.file).tasks[0];
  const results = await Promise.allSettled([toggle(d.app, d.file, task), toggle(d.app, d.file, task)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(d.writes, 1);
  await assert.rejects(toggle(d.app, d.file, task), /刷新/);
  const fresh = parse(d.text, d.file).tasks[0];
  d.text += '\nmore text';
  await assert.rejects(toggle(d.app, d.file, fresh), /刷新/);
  d.file.path = 'Moved.md';
  await assert.rejects(toggle(d.app, d.file, fresh), /刷新/);
  assert.equal(d.writes, 1);
});

test('A removed or replaced file and an editor opened mid-write cancel the pending operation', async () => {
  for (const situation of ['deleted', 'replaced', 'editing', 'changed']) {
    const d = diary('- [ ] Note');
    const original = d.file;
    const task = parse(d.text, original).tasks[0];
    const process = d.app.vault.process;
    d.app.vault.process = async (file, patch) => {
      if (situation === 'editing') d.editor(d.text + '\nDraft');
      if (situation === 'changed') d.text = '- [ ] Another item';
      if (situation === 'deleted') d.file = null;
      if (situation === 'replaced') d.file = {...original};
      return process(file, patch);
    };
    await assert.rejects(toggle(d.app, original, task), /刷新/);
    assert.equal(d.writes, 0);
  }
});
