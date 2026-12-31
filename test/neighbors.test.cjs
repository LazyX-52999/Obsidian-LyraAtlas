'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'neighbors.js'), 'utf8');
const lyraNeighbors = vm.runInNewContext(source + '\nlyraNeighbors');

function fixture(rows) {
  const cache = {}, vault = {}, counts = {scans:0, reads:0, queued:0};
  const links = new Proxy(rows, {
    ownKeys(obj) { counts.scans++; return Reflect.ownKeys(obj); },
    get(obj, key) { counts.reads++; return obj[key]; }
  });
  const incoming = lyraNeighbors(cache, vault, (obj, event, fn) => { obj[event] = fn; }, () => { counts.queued++; });
  const lookup = (target, table=links) => Array.from(incoming(target, table)).sort();
  return {lookup, counts, cache, vault};
}

test('The first active file builds backlinks once, excluding zero counts and self-links', () => {
  const {cache, counts, lookup} = fixture({
    'one.md':{'one.md':1, 'two.md':4, 'zero.md':0},
    'three.md':{'one.md':2, 'two.md':1}
  });
  cache.resolve({path:'one.md'});
  cache.resolved();
  assert.deepEqual(lookup(null), []);
  assert.deepEqual(counts, {scans:0, reads:0, queued:1});
  assert.deepEqual(lookup('two.md'), ['one.md','three.md']);
  assert.deepEqual(lookup('one.md'), ['three.md']);
  assert.deepEqual(lookup('zero.md'), []);
  assert.deepEqual(counts, {scans:1, reads:2, queued:1});
});

test('Repeated saves only reread the dirty source after the sidebar resumes', () => {
  const rows = Object.fromEntries(Array.from({length:10000}, (_, i) => [i + '.md', {}]));
  rows['1.md'] = {'a.md':2};
  const {cache, counts, lookup} = fixture(rows);
  assert.deepEqual(lookup('a.md'), ['1.md']);
  delete rows['1.md']['a.md'];
  rows['1.md']['b.md'] = 1;
  for (let i=0; i<1000; i++) {
    cache.resolve({path:'1.md'});
    cache.resolved();
  }
  assert.deepEqual(counts, {scans:1, reads:10000, queued:1});
  assert.deepEqual(lookup('a.md'), []);
  assert.deepEqual(lookup('b.md'), ['1.md']);
  assert.deepEqual(counts, {scans:1, reads:10001, queued:1});
  delete rows['1.md'];
  rows['9.md'] = {'b.md':3};
  cache.resolve({path:'1.md'});
  cache.resolve({path:'9.md'});
  cache.resolved();
  assert.deepEqual(lookup('b.md'), ['9.md']);
  assert.deepEqual(counts, {scans:1, reads:10003, queued:2});
});

test('Structural changes and missing metadata details defer a full rebuild until the next lookup', () => {
  const rows = {'a.md':{'target.md':1}};
  const {cache, vault, counts, lookup} = fixture(rows);
  assert.deepEqual(lookup('target.md'), ['a.md']);
  for (const invalidate of [vault.rename, vault.create, vault.delete, cache.resolved, cache.resolve]) {
    const previous = {...counts};
    const file = counts.scans + '.md';
    delete rows[Object.keys(rows)[0]];
    rows[file] = {'target.md':1};
    invalidate();
    assert.equal(counts.scans, previous.scans);
    assert.equal(counts.reads, previous.reads);
    assert.deepEqual(lookup('target.md'), [file]);
    assert.equal(counts.scans, previous.scans + 1);
  }
  assert.deepEqual(lookup('target.md', {'fresh.md':{'target.md':1}}), ['fresh.md']);
});
