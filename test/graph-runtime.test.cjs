'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const source=readFileSync(require.resolve('../src/graph.js'),'utf8');
function snippet(start,stop){
  const i=source.indexOf(start),j=source.indexOf(stop,i+1);
  assert(i>=0&&j>i);
  return source.slice(i,j);
}

test('search ranks name and path matches in source order with one bounded pass',()=>{
  const search=vm.runInNewContext(snippet('function lyraSearchPage(', 'function mountNexus(')+'lyraSearchPage');
  let names=0;
  const source=Array.from({length:10000},(_,i)=>({
    get name(){names++;return 'old target '+i},path:'Notes/'+i
  }));
  const exact={name:'TARGET'},prefix={name:'target lab'},folder={name:'Lab',dir:'Archive/target'};
  const found=search([source,[prefix,exact],[folder]],'target');
  assert.equal(names,10000);
  assert.equal(found.length,100);
  assert.equal(found[0],exact);
  assert.equal(found[1],prefix);
  assert.equal(found[99],source[97]);
  assert.equal(search([[folder]],'target')[0],folder);
  assert.equal(search([[folder]],'missing').length,0);
});

test('static graph sleeps, gestures interrupt drift, and hidden windows cancel all frames',()=>{
  const frames=new Map(),timers=new Map();
  let serial=0,now=0,paints=0;
  const state={
    requestAnimationFrame(fn){frames.set(++serial,fn);return serial},
    cancelAnimationFrame(id){frames.delete(id)},
    setTimeout(fn){timers.set(++serial,fn);return serial},
    clearTimeout(id){timers.delete(id)},
    performance:{now:()=>now},
    document:{hidden:false},root:{isConnected:true},session:{alive:()=>true},visible:true,
    play:false,drag:null,hover:null,panelMode:'',results:{hidden:true},journey:null,
    impulse:null,restoring:false,settling:null,sector:null,dirty:false,velocity:0,
    intro:1,flow:0,phase:0,travel:0,pauseUntil:0,tuning:{motion:1},reduce:false,
    relax(){},settleStyle(){},paint(){paints++},abs:Math.abs,cam:{x:0},goal:{x:0}
  };
  vm.runInNewContext(snippet('let lastTime=0,frame=0,delay=0', 'document.addEventListener("visibilitychange"'),state);
  function frame(){
    assert.equal(frames.size,1);
    const [[key,fn]]=frames;
    frames.delete(key);
    fn(now+=17);
  }
  state.invalidate();
  state.invalidate();
  frame();
  assert.equal(paints,1);
  assert.equal(frames.size+timers.size,0);
  state.play=true;
  state.invalidate();
  frame();
  assert.equal(timers.size,1);
  state.drag={};
  state.invalidate();
  assert.equal(timers.size,0);
  frame();
  assert.equal(frames.size,0);
  state.drag=null;
  state.panelMode='tracker';
  state.invalidate();
  frame();
  assert.equal(frames.size+timers.size,0);
  state.panelMode='';
  state.invalidate();
  frame();
  assert.equal(timers.size,1);
  state.document.hidden=true;
  state.syncVisibility();
  assert.equal(frames.size+timers.size,0);
  state.document.hidden=false;
  state.syncVisibility();
  frame();
  assert.equal(timers.size,1);
});
