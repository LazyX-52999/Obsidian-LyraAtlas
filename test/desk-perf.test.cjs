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
    sky:{classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k)}}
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

test('Static desktop allocates no canvas, timer or animation loop, and respects user activity', () => {
  const {win,pending} = clock();
  const doc = new EventTarget(), abort = new AbortController(),media = new EventTarget();
  win.matchMedia=()=>media;
  let focused=true, graph=false, speed;
  const flags = new Set();
  doc.body = {classList:{contains:()=>graph}};
  doc.hasFocus = () => focused;
  doc.defaultView = win;
  const surface = {
    ownerDocument:doc,
    classList:{toggle(k,on){if(on)flags.add(k);else flags.delete(k)}},
    style:{setProperty(_,v){speed=v}}
  };
  const playing=()=>flags.has('lyra-playing');
  const options = {motion:true,intensity:72,speed:.6,ambient:false};
  const sky = load('sky','lyraSky')(surface,options,abort.signal);
  assert.equal(speed,'30s');
  assert.equal(flags.size,0);
  options.ambient=true;sky.sync();
  assert(playing());
  sky.sync(true);
  assert(!playing());
  sky.sync(false);
  assert(playing());
  graph=true;sky.sync();
  assert(!playing());
  graph=false;focused=false;win.dispatchEvent(new Event('blur'));
  assert(!playing());
  focused=true;win.dispatchEvent(new Event('focus'));
  assert(playing());
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));
  assert(!playing());
  doc.hidden=false;media.matches=true;media.dispatchEvent(new Event('change'));
  assert.equal(flags.size,0);
  abort.abort();media.matches=false;win.dispatchEvent(new Event('focus'));
  assert(!playing());
  assert.equal(pending.size,0);
});
