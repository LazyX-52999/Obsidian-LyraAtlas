'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'context.js'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}

test('Typing and scrolling stop the graph frame loop but allow direct drag', () => {
  let id = 0, paints = 0;
  const frames = new Map(), timers = new Map();
  const win = {
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(n) { frames.delete(n); }
  };
  const graph = vm.runInNewContext(`
    let mode="track",marksPending=false,raf=0,last=0,switching=false,busy=false,settling=0,grab=null,blurred=false,graphDirty=false,dirty=false,graphTimeout,dataTimeout;
    const el={hidden:false},bodies=[{}],live=()=>true,visible=()=>true,moves=()=>true;
    ${section(' let wake=0;', ' function endDrag(')}
    ({setBusy,run,drag(){grab={moved:true};run()},release(){grab=null}})
  `, {win, setTimeout(fn){timers.set(++id,fn);return id}, clearTimeout(n){timers.delete(n)}, step() {}, paint() { paints++; }});
  function frame(n) {
    const [[key, tick]] = frames;
    frames.delete(key);
    tick(n);
  }
  graph.run();
  graph.run();
  assert.equal(frames.size, 1);
  graph.setBusy(true);
  graph.run();
  assert.equal(frames.size, 0);
  graph.drag();
  frame(22);
  assert.equal(paints, 1);
  graph.release();
  frame(42);
  assert.equal(frames.size, 0);
  graph.setBusy(false);
  graph.run();
  assert.equal(frames.size, 1);
  frame(70);
  assert.equal(frames.size, 0);
  assert.equal(timers.size, 1);
  graph.drag();
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 1);
  graph.release();
  frame(125);
  graph.setBusy(true);
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
});

test('A diary save updates just the edited day and retains all categories', async () => {
  const day = '2026-07-11', file = {path:'Calendar/' + day + '.md'};
  const stats = {dates:[day,'2026-07-12'], series:[[0,0],[0,0]], durations:[[null,null],[null,null]], seconds:[[0,0],[0,0]], weights:[null,null]};
  const key = {}, caption = {}, calls = [];
  let writes = 0;
  const context = {
    stats, category:0, folder:'Calendar/', trackerPath:'Calendar/Tracker.md', dayCache:new Map(),
    days:new Map([[day,file.path]]), settings:{}, labels:['Java'], lyraHeat:()=>['#0088ff'],
    squares:{children:[{querySelector:()=>caption,style:{setProperty(){writes++;}}}]},
    $:()=>key, live:()=>true, visible:()=>true, queueLoad(){}, app:{},
    nexusStats:async (app,date,options)=>{
      calls.push([date,options.days]);
      return {series:[[1],[1]], durations:[[15],[20]], seconds:[[900],[1200]], weights:[60]};
    }
  };
  const tracker = vm.runInNewContext(`
    let mode='track',busy=true,reading=false,dirty=false,indexDirty=false,invalidated=0,year=2026;
    const editedDays=new Set(),cellFills=[];
    ${section(' function cellValues(', ' function heat(){')}
    ${section(' async function load(){', ' function queueLoad(){')}
    ${section(' function invalidate(', ' function refresh(file)')}
    ({invalidate,load,resume(){busy=false}})
  `, context);
  tracker.invalidate(file,null,true);
  tracker.invalidate(file,null,true);
  await tracker.load();
  assert.equal(calls.length, 0);
  tracker.resume();
  await tracker.load();
  assert.deepEqual(calls, [[day,1]]);
  assert.equal(key.textContent,'1');
  assert.ok(caption.textContent.includes('15'));
  assert.deepEqual(stats.seconds,[[900,0],[1200,0]]);
  assert.equal(stats.weights[0],60);
  tracker.invalidate(file,null,true);
  await tracker.load();
  assert.equal(writes,1);
});
