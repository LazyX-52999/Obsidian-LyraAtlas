'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'graph.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const ranking = section('function lyraRecentFiles(', 'const NEXUS_TEMPLATE=');
const note = i => ({path: i + '.md', basename: String(i), extension: 'md', stat: {mtime: i}});

test('Recent keeps ten notes, respects ties and excludes attachments', () => {
  const files = Array.from({length: 14}, (_, i) => note(i));
  files[0].stat.mtime = 13;
  files.push({extension: 'png', stat: {mtime: 999}});
  const top = vm.runInNewContext(ranking + '\nlyraRecentFiles');
  assert.deepEqual(Array.from(top(files), f => f.basename), ['0','13','12','11','10','9','8','7','6','5']);
  assert.equal(top([]).length, 0);
  assert.equal(top(files.slice(0, 2)).length, 2);
});

test('Resizing and reloading the dock preserve the open list, saves reorder both lists', () => {
  const files = Array.from({length: 14}, (_, i) => note(i));
  const byPath = new Map(files.map((file, id) => [file.path, {file, id, name: file.basename, path: file.path}]));
  const dock = {}, panel = {hidden: true, scrollTop: 0};
  const callbacks = [], noop = () => {};
  const api = vm.createContext({
    app: {vault: {}}, catalog: {recent: () => api.lyraRecentFiles(files)}, byPath, session: {alive: () => true},
    setTimeout: fn => callbacks.push(fn), rootOf: () => 'Notes', panel, panelMode: '',
    root: {clientWidth: 1200}, stats: {series: [], dates: []}, results: {hidden: true},
    dockModes: ['tasks','tracker','recent'], reduce: true,
    $: selector => {
      if (selector === '.dock .recent') return dock;
      if (selector === '.recent') return panel.className?.split(' ').includes('recent') ? panel : dock;
      return {};
    },
    all: () => [], esc: String, tool: noop, icon: noop, uiIcons: noop, alignPanel: noop,
    markDock: noop, updateStudy: noop, updateSummary: noop
  });
  vm.runInContext([
    ranking, section('function age(', 'const categories=stats.categories;'),
    section('function dock()', 'const reduce='),
    section('function heading(', 'const dockModes='),
    section('function showPanel(', 'function tasksPanel(')
  ].join('\n'), api);
  function check(first) {
    assert.ok(!panel.className.split(' ').includes('recent'));
    assert.match(panel.innerHTML, /<h2>最近编辑<\/h2>/);
    for (const [target, size] of [[panel, 10], [dock, 3]]) {
      assert.equal(target.innerHTML.match(/data-note=/g).length, size);
      assert.equal(target.innerHTML.match(/data-note="(-?\d+)"/)[1], String(first));
    }
  }
  api.refreshRecent();
  api.recentPanel();
  api.dock();
  check(13);
  api.queueRecent({extension: 'png'});
  assert.equal(callbacks.length, 0);
  files[1].stat.mtime = 25;
  api.queueRecent(files[1]);
  files[2].stat.mtime = 30;
  api.queueRecent(files[2]);
  assert.equal(callbacks.length, 1);
  callbacks.shift()();
  api.dock();
  check(2);
  files.push(note(40));
  api.refreshRecent();
  check(-1);
  files.pop();
  api.refreshRecent();
  check(2);
});
