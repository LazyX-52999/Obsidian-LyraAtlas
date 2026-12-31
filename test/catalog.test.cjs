'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'src', name + '.js'), 'utf8');
const graph = read('graph');
const start = graph.indexOf('function lyraRecentFiles(');
const end = graph.indexOf('const NEXUS_TEMPLATE=', start);
assert.ok(start >= 0 && end > start);
const source = graph.slice(start, end) + '\n' + read('catalog');
const note = (path, mtime = 1) => ({path, extension:path.split('.').pop(), stat:{mtime}});
const names = files => Array.from(files, file => file.path);
const order = new Intl.Collator('en');

function fixture(files = []) {
  const counts = {scans:0, folders:0, rankings:0};
  const {lyraAttachCatalog, lyraCatalog} = vm.runInNewContext(source + `
    const rankRecent = lyraRecentFiles;
    lyraRecentFiles = (...args) => {counts.rankings++; return rankRecent(...args)};
    ({lyraAttachCatalog, lyraCatalog})
  `, {counts});
  const listeners = new Map(), cleanups = [];
  const vault = {
    getFiles() { counts.scans++; return files.slice(); },
    getAbstractFileByPath(root) {
      counts.folders++;
      const folders = new Map();
      for (const file of files) {
        const segments = file.path.split('/');
        let current = '';
        let parent;
        for (const part of segments.slice(0, -1)) {
          current = current ? current + '/' + part : part;
          if (!folders.has(current)) {
            const dir = {path:current, children:[]};
            folders.set(current, dir);
            parent?.children.push(dir);
          }
          parent = folders.get(current);
        }
        parent?.children.push(file);
      }
      return folders.get(root);
    },
    on(event, fn) { listeners.set(event, fn); return event; }
  };
  const plugin = {
    app:{vault}, calendarCache:new Map(), dayCache:new Map(),
    registerEvent(event) { cleanups.push(() => listeners.delete(event)); },
    register(cleanup) { cleanups.push(cleanup); }
  };
  lyraAttachCatalog(plugin);
  const emit = (event, file, oldPath) => listeners.get(event)(file, oldPath);
  return {
    counts, plugin, listeners, emit,
    get index() { return lyraCatalog(vault); },
    add(file) { files.push(file); emit('create', file); },
    remove(file) { files.splice(files.indexOf(file), 1); emit('delete', file); },
    rename(file, path) {
      const old = file.path;
      Object.assign(file, note(path, file.stat.mtime));
      emit('rename', file, old);
    },
    save(file, mtime) { file.stat.mtime = mtime; emit('modify', file); },
    unload() { for (const cleanup of cleanups.reverse()) cleanup(); }
  };
}

test('Scoped journals index only their own folder, and all global consumers share one lazy scan', () => {
  const a = note('Journal/2025/2025-12-30.md');
  const b = note('Journal/2026-W01.md');
  const c = note('Journal2/2025-12-31.md');
  const f = fixture([a, b, c, note('Journal/assets/2026-01-01.png')]);
  const {index, counts} = f;
  f.add(note('Journal/other.md'));
  f.save(a, 9);
  assert.equal(index, f.index);
  assert.deepEqual(counts, {scans:0, folders:0, rankings:0});
  const days = index.dates('Journal/');
  assert.equal(days.get('2025-12-30'), a.path);
  assert.equal(days.get('2026-W01'), b.path);
  assert.equal(days.size, 2);
  assert.equal(index.dates('Journal/'), days);
  assert.deepEqual(counts, {scans:0, folders:1, rankings:0});
  assert.equal(index.dates('Missing/').size, 0);
  assert.equal(counts.scans, 0);
  const graph = index.graph(order);
  assert.equal(graph.length, 5);
  assert.equal(index.graph(order), graph);
  assert.equal(index.dates('').get('2025-12-31'), c.path);
  assert.equal(index.recent()[0], a);
  assert.equal(index.recent().length, 4);
  assert.equal(index.files().size, 5);
  assert.deepEqual(counts, {scans:1, folders:2, rankings:1});
});

test('Day and week collisions prefer the direct file and fall back when it moves or is deleted', () => {
  const f = fixture();
  const {index, counts} = f;
  const journal = index.dates('Journal/');
  const other = index.dates('Other/');
  const root = index.dates('');
  for (const key of ['2026-01-01', '2026-W01']) {
    const nested = note('Journal/History/' + key + '.md');
    const direct = note('Journal/' + key + '.md');
    f.add(nested);
    assert.equal(journal.get(key), nested.path);
    f.add(direct);
    assert.equal(journal.get(key), direct.path);
    const old = direct.path;
    f.rename(direct, 'Other/' + key + '.md');
    assert.equal(journal.get(key), nested.path);
    assert.equal(other.get(key), direct.path);
    assert.equal(index.files().has(old), false);
    assert.equal(index.files().get(direct.path), direct);
    f.rename(direct, old);
    assert.equal(journal.get(key), old);
    assert.equal(other.has(key), false);
    f.remove(direct);
    assert.equal(journal.get(key), nested.path);
    f.rename(nested, 'Journal/History/archive.md');
    assert.equal(journal.has(key), false);
    assert.equal(root.has(key), false);
    f.remove(nested);
  }
  assert.equal(index.graph(order).length, 0);
  assert.deepEqual(counts, {scans:1, folders:2, rankings:0});
});

test('Folder moves invalidate the old and new scopes lazily and preserve live calendar maps', () => {
  const file = note('Journal/Archive/2026-01-05.md');
  const f = fixture([file]);
  const {index, counts} = f;
  const before = index.dates('Journal/'), after = index.dates('Other/Archive/');
  const untouched = index.dates('Other2/');
  index.graph(order);
  file.path = 'Other/Archive/2026-01-05.md';
  f.emit('rename', {path:'Other/Archive', children:[file]}, 'Journal/Archive');
  assert.equal(index.dates('Other2/'), untouched);
  assert.deepEqual(counts, {scans:1, folders:3, rankings:0});
  assert.equal(index.dates('Journal/'), before);
  assert.equal(index.dates('Other/Archive/'), after);
  assert.equal(before.size, 0);
  assert.equal(after.get('2026-01-05'), file.path);
  assert.equal(counts.scans, 1);
  assert.equal(index.files().get(file.path), file);
  assert.deepEqual(counts, {scans:2, folders:5, rankings:0});
});

test('Recent updates stay bounded, including tied cutoff times, rollback and replacing the last winner', () => {
  const entries = Array.from({length:12}, (_, i) => note(i + '.md', 10));
  const image = note('image.png', 200);
  const f = fixture([...entries, image]);
  const {index, counts} = f;
  const sorted = index.graph(order);
  const firstTen = names(entries.slice(0, 10));
  assert.deepEqual(names(index.recent()), firstTen);
  f.save(image, 300);
  f.save(entries[11], 15);
  assert.deepEqual(names(index.recent()), ['11.md', ...firstTen.slice(0, 9)]);
  f.save(entries[10], 15);
  assert.deepEqual(names(index.recent()), ['10.md', '11.md', ...firstTen.slice(0, 8)]);
  f.save(entries[8], 10);
  assert.equal(index.graph(order), sorted);
  assert.deepEqual(counts, {scans:1, folders:0, rankings:1});
  f.save(entries[10], 1);
  assert.equal(counts.rankings, 1);
  assert.deepEqual(names(index.recent()), ['11.md', ...firstTen.slice(0, 9)]);
  f.remove(entries[11]);
  assert.deepEqual(names(index.recent()), firstTen);
  const fresh = note('new.MD', 22);
  f.add(fresh);
  assert.equal(index.recent()[0], fresh);
  f.rename(fresh, 'new.png');
  assert.deepEqual(names(index.recent()), firstTen);
  assert.equal(counts.scans, 1);
});

test('Saving, moving and deleting clear per-file values, and unload releases the catalog and events', () => {
  const file = note('Journal/2026-01-01.md');
  const f = fixture([file]);
  const {index, plugin} = f;
  const caches = [plugin.calendarCache, plugin.dayCache];
  const next = 'Journal/2026-01-02.md';
  index.dates('Journal/');
  index.recent();
  for (const cache of caches) cache.set(file.path, 1).set(next, 2);
  f.save(file, 2);
  for (const cache of caches) {
    assert.equal(cache.has(file.path), false);
    assert.equal(cache.has(next), true);
    cache.set(file.path, 1);
  }
  f.rename(file, next);
  for (const cache of caches) {
    assert.equal(cache.size, 0);
    cache.set(next, 3);
  }
  f.remove(file);
  for (const cache of caches) assert.equal(cache.size, 0);
  f.unload();
  assert.equal(f.listeners.size, 0);
  assert.notEqual(f.index, index);
  assert.equal(index.periods.size, 0);
  assert.equal(index.all, null);
  assert.equal(index.head, null);
});

test('Renaming a tied note preserves ordering for both full and incremental rankings', () => {
  const entries = Array.from({length:12}, (_,i) => note(i+'.md', 50));
  const f = fixture(entries);
  const before = Array.from(f.index.recent());
  f.rename(entries[0], 'moved/zero.md');
  assert.deepEqual(Array.from(f.index.recent()), before);
  f.save(entries[11], 51);
  f.save(entries[11], 50);
  assert.deepEqual(Array.from(f.index.recent()), before);
  assert.equal(f.counts.scans, 1);
});
