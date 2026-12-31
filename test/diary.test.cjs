'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function sandbox() {
  const files = new Map(), messages = [], created = [], opened = [];
  const folder = 'Journal';
  files.set(folder, {children: []});
  function put(filePath, text) {
    const file = {path: filePath, extension: 'md', basename: path.posix.basename(filePath, '.md'),
      stat: {mtime: 1, size: text.length}, text};
    files.set(filePath, file);
    if(filePath.startsWith(folder+'/'))files.get(folder).children.push(file);
    return file;
  }
  const daily = {enabled: true, folder};
  const vault = {
    getAbstractFileByPath: p => files.get(p),
    getFiles: () => [...files.values()].filter(f => f.extension === 'md'),
    cachedRead: async file => file.text,
    create: async (p, text) => {
      assert.equal(files.has(p), false, 'No overwrites');
      created.push(p);
      return put(p, text);
    }
  };
  const plugin = {desk: {}, app: {vault, plugins: {
    getPlugin: id => id === 'periodic-notes' ? {settings: {daily}} : null
  }}};
  const context = vm.createContext({
    require: lib => {
      assert.equal(lib, 'obsidian');
      return {
        Plugin: class {}, Modal: class {}, PluginSettingTab: class {},
        Notice: class {constructor(message) {messages.push(message)}},
        normalizePath: s => path.posix.normalize(s),
        moment: s => ({isValid: () => new Date(s).toISOString().slice(0,10) === s})
      };
    }, module: {}
  });
  vm.runInContext(read('main.js'), context);
  return {daily, put, created, opened, messages, vault,
    open: date => context.lyraOpenDay(plugin, date, f => opened.push(f.path)),
    readYear: (year,cache,dayIndex) => context.nexusStats(plugin.app,'2024-02-29',{year,cache,dayIndex})};
}

test('Existing diaries and nested entries are opened without writes', async () => {
  const t = sandbox();
  t.put('Journal/2024/2024-02-29.md','keep');
  await t.open('2024-02-29');
  assert.deepEqual(t.opened, ['Journal/2024/2024-02-29.md']);
  assert.deepEqual(t.created, []);
});

test('Concurrent calendar clicks create a single diary', async () => {
  const t = sandbox();
  await Promise.all([t.open('2024-02-29'),t.open('2024-02-29'),t.open('2024-02-29')]);
  assert.deepEqual(t.created,['Journal/2024-02-29.md']);
  assert.deepEqual(t.opened,t.created);
  await t.open('2024-02-29');
  assert.equal(t.created.length,1);
  assert.equal(t.opened.length,2);
});

test('Invalid dates and missing or unsafe configuration fail closed',async () => {
  const t=sandbox();
  await t.open('2023-02-29');
  for (const folder of ['../Notes','.obsidian','Missing']) {
    t.daily.folder=folder;
    await t.open('2024-03-01');
  }
  t.daily.folder='Journal';
  t.daily.template='Templates/Diary';
  await t.open('2024-03-01');
  t.put('Templates/Diary.md','<% tp.file.title %>');
  await t.open('2024-03-01');
  assert.deepEqual(t.created,[]);
  assert.equal(t.messages.length,5);
});

test('Full-year series preserve leap days, tasks and post-today entries',async () => {
  const t=sandbox();
  t.put('Journal/2024-02-29.md','[java:: 1] [javaTime:: 1.10]\n[algorithm:: 1] [AlgorithmTime:: 00:30]\n- [x] Done\n- [ ] Next');
  t.put('Journal/2024-12-31.md','[words:: true]\n~~~\n[workout:: true]\n~~~');
  const stats=await t.readYear(2024);
  assert.equal(stats.dates.length,366);
  assert.equal(stats.dates[59],'2024-02-29');
  assert.equal(stats.minutes,100);
  assert.equal(stats.tasks.length,2);
  assert.equal(stats.series[2][365],1);
  assert.equal(stats.series[3][365],0);
  assert.equal((await t.readYear(2025)).dates.length,365);
  assert.equal((await t.readYear()).dates.length,84);
});

test('Cached activity changes on file edits and never crosses year boundaries',async () => {
  const t=sandbox(),cache=new Map();
  const f=t.put('Journal/2023-01-01.md','[java:: 1]');
  assert.equal((await t.readYear(2023,cache)).series[0][0],1);
  assert.equal((await t.readYear(2024,cache)).series[0][0],0);
  f.text='[java:: 0]';
  f.stat.mtime++;
  assert.equal((await t.readYear(2023,cache)).series[0][0],0);
});

test('The calendar index includes nested diaries and avoids a second vault enumeration',async () => {
  const t=sandbox(), cache=new Map();
  const note=t.put('Journal/2024/02/2024-02-29.md','[java:: 1] [javaTime:: 1.10]');
  t.vault.getFiles=()=>assert.fail('date index should be reused');
  const stats=await t.readYear(2024,cache,new Map([[note.basename,note.path]]));
  assert.equal(stats.minutes,70);
  assert.equal(stats.dailyPath,note.path);
  assert.equal(stats.series[0][59],1);
});
