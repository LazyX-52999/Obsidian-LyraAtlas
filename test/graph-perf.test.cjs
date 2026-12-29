'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'graph.js'), 'utf8');
const watch = source.slice(source.indexOf('function lyraWatchGraphLinks('), source.indexOf('class NexusHome '));

test('graph resolution bursts coalesce and closing detaches all listeners and cancels pending work', () => {
  let alive = true, updates = 0;
  const subscriptions = new Map(), timers = new Set(), cleanups = [];
  const cache = {
    on(name, fn) { subscriptions.set(name, fn); return {name}; },
    offref(ref) { subscriptions.delete(ref.name); }
  };
  const session = {
    alive: () => alive,
    dispose: fn => cleanups.push(fn),
    updateLinks() { updates++; }
  };
  vm.runInNewContext(watch + 'lyraWatchGraphLinks(cache,session)', {
    cache, session,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  for (let i = 0; i < 1000; i++) {
    subscriptions.get('resolve')();
    if (i % 10 === 0) subscriptions.get('resolved')();
  }
  assert.equal(updates, 0);
  assert.equal(timers.size, 1);
  const [flush] = timers;
  timers.delete(flush);
  flush();
  assert.equal(updates, 1);
  subscriptions.get('resolved')();
  assert.equal(timers.size, 1);
  const [stale] = timers;
  alive = false;
  for (const dispose of cleanups.reverse()) dispose();
  assert.equal(subscriptions.size, 0);
  assert.equal(timers.size, 0);
  stale();
  assert.equal(updates, 1);
});

test('projection reuses separate per-node coordinates and keeps depth correct', () => {
  const project = vm.runInNewContext(
    source.slice(source.indexOf('function project('), source.indexOf('const vec=()')) + 'project',
    {
      pose: {ca: 1, sa: 0, cp: 1, sp: 0, cr: 1, sr: 0},
      cam: {x: 0, y: 0, z: 0, panX: 0, panY: 0, scale: 1},
      shot: {k: 1, dx: 0, dy: 0}, base: {x: 100, y: 80, sx: 20, sy: 10}
    }
  );
  const first = project(0, 0, 0), second = project(1, 1, 0);
  assert.equal(project(2, 2, 1.875, first), first);
  assert.deepEqual({...first}, {x: 180, y: 120, z: 1.875, sz: 2});
  assert.deepEqual({...second}, {x: 120, y: 90, z: 0, sz: 1});
});
