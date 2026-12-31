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
    context:{setBusy:paused('panel')},
    plugin:{trackerNote:{setBusy:paused('chart')}}, aside:{hidden:false},
    sky:{classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k)}}
  });
  for (let i = 0; i < 135; i++) desk.activity(false);
  assert.equal(pending.size,1);
  assert.equal(classes.size,0);
  step(500);
  desk.composing = true;
  desk.activity(true);
  assert.equal(classes.size,0,'typing never repaints the background');
  step(150); step(2000);
  assert.deepEqual(calls,[['panel',true],['chart',true]]);
  desk.composing = false;
  desk.activity(true);
  step(100); desk.activity(false);
  step(1349); assert.equal(calls.length,2);
  step(1); assert.equal(classes.size,0);
  assert.deepEqual(calls.slice(2),[['panel',false],['chart',false]]);
  assert.equal(pending.size,0);
});

test('The native loader has no second cover or moving background', () => {
  const read = name => readFileSync(require.resolve('../' + name), 'utf8');
  const plugin = read('src/plugin.js');
  assert.doesNotMatch(plugin, /beginIntro|lyra-dawn|endIntro|lyra-drift/);
  const template = read('src/home.html');
  assert.doesNotMatch(template, /class="shell opening"/);
  assert.match(template, /<button class="skip"[^>]* hidden>/);
  const css = read('snippets/Lyra Startup.css');
  assert.match(css, /\.progress-bar-container/);
  assert.doesNotMatch(css, /lyra-dawn|@keyframes|::after|::before|animation:/);
  const desk = read('src/desk.js');
  assert.doesNotMatch(desk, /lyraSky\(|lyra-writing|lyra-drift/);
});

test('the graph plays its own intro only on the initial animated startup', () => {
  const code = readFileSync(require.resolve('../src/plugin.js'), 'utf8');
  const {prototype} = vm.runInNewContext(code + '\nLyra', {
    NexusHome:class {}, Modal:class {}, PluginSettingTab:class {}, module:{}
  });
  function start(home, motion, everShown=false) {
    const opens = [];
    const plugin = {
      app:{workspace:{containerEl:{ownerDocument:{body:{classList:{add(){}}}}}}},
      options:{home, motion, enabled:true}, trackerNote:{}, everShown,
      mount(){}, show(animate){this.everShown=true;opens.push(animate)}
    };
    prototype.ready.call(plugin);
    prototype.ready.call(plugin);
    return opens;
  }
  assert.deepEqual(start(true,true), [true]);
  assert.deepEqual(start(true,false), [false]);
  assert.deepEqual(start(false,true), []);
  assert.deepEqual(start(true,true,true), []);
});

test('Graph backdrop has stable pixels at a given size and no frame callbacks', () => {
  const sky = load('sky','lyraSky');
  function sample(){
    const points=[];
    const ctx={fillRect(){},createRadialGradient(){return {addColorStop(){}}},beginPath(){},
      arc(x,y,r){points.push([x,y,r])},fill(){}};
    sky(ctx,3840,2160);
    return points;
  }
  const first=sample();
  assert.ok(first.length>0&&first.length<=180);
  assert.deepEqual(sample(),first);
});
