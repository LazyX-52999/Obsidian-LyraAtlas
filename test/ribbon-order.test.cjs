'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');

const read=name=>readFileSync(require.resolve('../src/'+name+'.js'),'utf8');
const {LyraRibbonOrder,lyraRibbonMoved,lyraRibbonLayout}=vm.runInNewContext(
  read('ribbon')+'\n({LyraRibbonOrder,lyraRibbonMoved,lyraRibbonLayout})');
const pluginClass=vm.runInNewContext(read('plugin')+'\nLyra',{
  NexusHome:class {}, Modal:class {}, PluginSettingTab:class {}, module:{}
});
const expected=['graph','local','files','search','copilot','chat','track','calendar',
 'periodic-day','templater','git','workspaces','bases','preferences','more'];
const titles={graph:'Lyra · 知识图谱',git:'Open Git source control',copilot:'Open Copilot Chat',
  'periodic-day':'Open today',templater:'Templater',workspaces:'管理工作区布局',bases:'新建数据库'};

function fixture(order,keys=expected){
 const group=Object.assign(new EventTarget(),{children:[],isConnected:true,moves:0});
 const win=Object.assign(new EventTarget(),{AbortController});
 const writes=[];
 const plugin=Object.assign(Object.create(pluginClass.prototype),{
   savedPrefs:{ribbonOrder:order,motion:false,accent:'#ffffff',legacy:33},
   writes:Promise.resolve(),saveData:async data=>writes.push(data)
 });
 function add(key,title=titles[key]){
   const button={
     style:{},dataset:title?{}:{lyra:key},parentElement:group,
     getAttribute:()=>title,querySelector:()=>null,closest(){return this},
     classList:{contains:k=>k==='side-dock-ribbon-action'}
   };
   if(key==='graph')plugin.graphIcon=button;
   group.children.push(button);
   return button;
 }
 for(const key of keys.slice().reverse())add(key);
 group.insertBefore=(button,next)=>{
   group.moves++;
   assert.ok(group.children.includes(button)&&group.children.includes(next));
   group.children.splice(group.children.indexOf(button),1);
   group.children.splice(group.children.indexOf(next),0,button);
 };
 const rail=new LyraRibbonOrder(plugin,group,win,()=>rail.restore());
 const visible=()=>[...rail.entries().keys()];
 function press(id,button=0){
   rail.begin({isTrusted:true,isPrimary:true,pointerId:1,button,target:rail.entries().get(id)});
 }
 function release(){win.dispatchEvent(Object.assign(new Event('pointerup'),{pointerId:1}))}
 rail.restore();
 return {add,group,rail,plugin,win,visible,writes,press,release};
}

test('default order mixes both graph buttons, both calendars and localized commands',async()=>{
 const f=fixture(null,expected.filter(k=>k!=='git'));
 assert.deepEqual(f.visible(),expected.filter(k=>k!=='git'));
 const files=f.rail.entries().get('files');
 f.add('git');
 f.rail.restore();
 assert.deepEqual(f.visible(),expected);
 assert.equal(f.rail.entries().get('files'),files);
 const count=f.group.moves;
 f.rail.restore();
 f.press('files');f.release();
 f.press('preferences',2);f.release();
 assert.equal(f.group.moves,count,'no churn once ordered');
 await f.plugin.writes;
 assert.equal(f.writes.length,0);
});

test('capture the native placeholder before mouseup rebuilds the toolbar, then cold start',async()=>{
 const f=fixture();
 const git=f.rail.entries().get('git');
 f.press('git');
 f.group.insertBefore(git,f.rail.entries().get('search'));
 f.rail.restore(); // mutation observer during drag
 const after=expected.filter(k=>k!=='git');
 after.splice(after.indexOf('search'),0,'git');
 assert.deepEqual(f.visible(),after);
 f.release();
 f.group.children.reverse(); // a native re-render in registration order
 f.rail.restore();
 assert.deepEqual(f.visible(),after);
 await f.plugin.writes;
 assert.equal(f.writes.length,1);
 const next=fixture(f.writes[0].ribbonOrder,expected.filter(k=>k!=='git'));
 next.add('git');
 next.rail.restore();
 assert.deepEqual(next.visible(),after);
});

test('hiding a button or cancelling an operation cannot lose customized slots',async()=>{
 const custom=expected.slice().reverse(),f=fixture(custom);
 const hidden=f.rail.entries().get('calendar');
 hidden.style.display='none';
 f.rail.restore();
 f.press('chat');
 f.group.insertBefore(f.rail.entries().get('chat'),f.rail.entries().get('more'));
 f.win.dispatchEvent(new Event('pointercancel'));
 hidden.style.display='';
 f.rail.restore();
 assert.deepEqual(f.visible(),custom);
 f.press('chat');
 f.group.children.reverse();
 f.rail.destroy();
 f.release();
 await f.plugin.writes;
 assert.equal(f.writes.length,0);
 const before=custom.filter(k=>k!=='git');
 const after=before.slice(1).concat(before[0]);
 const state=lyraRibbonMoved(custom,before,after,before[0]);
 assert.equal(state[custom.indexOf('git')],'git');
 assert.deepEqual(Array.from(state).filter(k=>k!=='git'),after);
 assert.equal(lyraRibbonMoved(custom,before,before.slice().reverse(),before[0]),null);
});

test('unrecognized and duplicate actions stay distinct and do not get dropped',()=>{
 const f=fixture();
 f.add('extra','Tool');
 f.add('another','Tool');
 f.rail.restore();
 const keys=f.visible();
 assert.deepEqual(keys.slice(-4),['action:Tool','action:Tool#2','preferences','more']);
 assert.equal(new Set(f.group.children).size,expected.length+2);
 assert.deepEqual(Array.from(lyraRibbonLayout([null,undefined,42],keys)),keys);
});

test('a queued appearance write and an immediate reorder preserve one another and unknown data',async()=>{
 const f=fixture();
 f.plugin.persist({accent:'#aa00ee'});
 f.press('more');
 f.group.insertBefore(f.rail.entries().get('more'),f.rail.entries().get('graph'));
 f.release();
 f.plugin.persist({motion:true});
 await f.plugin.writes;
 assert.equal(f.writes.length,3);
 assert.equal(f.writes[0].ribbonOrder,undefined);
 assert.equal(f.writes[1].motion,false);
 assert.equal(f.writes[2].motion,true);
 assert.equal(f.writes[2].legacy,33);
 assert.equal(f.writes[2].accent,'#aa00ee');
 assert.deepEqual(Array.from(f.writes[2].ribbonOrder),['more',...expected.slice(0,-1)]);
});
