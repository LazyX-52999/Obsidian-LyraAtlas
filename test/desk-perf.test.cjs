const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

function load(name, symbol) {
  const source = readFileSync(require.resolve('../src/' + name + '.js'), 'utf8');
  return vm.runInNewContext(source + '\n' + symbol, {require: () => ({})});
}

function clock() {
  let now = 0, id = 0;
  const pending = new Map();
  const win = new EventTarget();
  win.performance = {now: () => now};
  win.setTimeout = (fn, wait) => {
    pending.set(++id, {fn, at:now + wait});
    return id;
  };
  win.clearTimeout = handle => pending.delete(handle);
  win.requestAnimationFrame = fn => win.setTimeout(fn, 16);
  win.cancelAnimationFrame = win.clearTimeout;
  function step(ms) {
    now += ms;
    for (const [handle, item] of [...pending]) {
      if (item.at <= now && pending.delete(handle)) item.fn();
    }
  }
  return {win,step,pending};
}

test('scrolling, edits and Chinese composition share one idle deadline', () => {
  const {win,step,pending} = clock();
  const desk = Object.create(load('desk','LyraDesk').prototype);
  const calls = [], classes = new Set();
  const paused = part => value => calls.push([part,value]);
  Object.assign(desk, {
    win, signal:new AbortController().signal, showingGraph:false, o:{dim:true},
    canvas:{sync:paused('sky')}, context:{setBusy:paused('panel')},
    plugin:{trackerNote:{setBusy:paused('chart')}}, aside:{hidden:false},
    body:{classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k)}}
  });
  for (let i = 0; i < 135; i++) desk.activity(false);
  assert.equal(pending.size,1);
  assert.equal(classes.size,0);
  step(500);
  desk.composing = true;
  desk.activity(true);
  assert(classes.has('lyra-writing'));
  step(150); step(2000);
  assert.deepEqual(calls,[['sky',true],['panel',true],['chart',true]]);
  desk.composing = false;
  desk.activity(true);
  step(100); desk.activity(false);
  step(1349); assert.equal(calls.length,3);
  step(1); assert.equal(classes.size,0);
  assert.deepEqual(calls.slice(3),[['sky',false],['panel',false],['chart',false]]);
  assert.equal(pending.size,0);
});

test('sky caches two drawings, coalesces resizes and stops without a background timer', () => {
  const {win,step,pending} = clock();
  const doc = new EventTarget(), abort = new AbortController();
  let resize, draws = 0, disconnected = false, graph = false;
  const states = [];
  win.ResizeObserver = class {
    constructor(fn) { resize = width => fn([{contentRect:{width,height:900}}]); }
    observe() {}
    disconnect() { disconnected = true; }
  };
  doc.body = {classList:{contains:()=>graph}};
  doc.hasFocus = () => true;
  doc.defaultView = win;
  const noop = () => {};
  const gradient = () => ({addColorStop:noop});
  const ctx = new Proxy({setTransform(){draws++},createLinearGradient:gradient,createRadialGradient:gradient},
    {get:(o,k)=>o[k]??noop});
  doc.createElement = () => ({
    getContext:()=>ctx,
    animate() {
      const i = states.length;
      states.push('initial');
      return {play(){states[i]='running'},pause(){states[i]='paused'},cancel(){states[i]='canceled'}};
    }
  });
  const options = {motion:true,intensity:82,speed:.6,ambient:true};
  const sky = load('sky','lyraSky')({ownerDocument:doc,appendChild:noop,isConnected:true},options,abort.signal);
  resize(1400); step(20);
  assert.equal(draws,2);
  assert.deepEqual(states,['running','running']);
  sky.sync(true);
  assert.deepEqual(states,['paused','paused']);
  for (let i=0;i<100;i++) resize(1410+i);
  step(2000);
  assert.equal(draws,2);
  sky.sync(false); step(20);
  assert.equal(draws,4);
  resize(1510); resize(1530); resize(1570);
  step(130); step(20);
  assert.equal(draws,6);
  graph=true; sky.sync();
  assert.deepEqual(states,['paused','paused']);
  graph=false; options.ambient=false; sky.sync();
  assert.deepEqual(states,['paused','paused']);
  assert.equal(pending.size,0);
  resize(1600); abort.abort(); step(2000);
  assert.equal(draws,6);
  assert.equal(pending.size,0);
  assert.deepEqual(states,['canceled','canceled']);
  assert(disconnected);
});
