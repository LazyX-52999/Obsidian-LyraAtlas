'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/desk.js'),'utf8');
const Desk=vm.runInNewContext(source+'\nLyraDesk',{require:()=>({})});

function fixture(){
 let rail=null,observer,extra=18;
 const workspace={},events=[],icons=[];
 class Observer {
   constructor(fn){this.refresh=fn;observer=this;this.watching=new Set()}
   observe(el,options){assert.deepEqual(Object.keys(options),['childList']);this.watching.add(el)}
   disconnect(){this.watching.clear()}
 }
 const plugin={
   addRibbonIcon(icon,title,onClick){
     const item={dataset:{},onClick,hasAttribute:()=>false,closest:()=>rail};
     icons.push(item);return item
   }
 };
 const main={contains:n=>n===rail,querySelector:s=>s==='.workspace'?workspace:rail};
 function mount(){
   const desk=plugin.desk=Object.create(Desk.prototype);
   Object.assign(desk,{plugin,main,buttons:{},signal:{aborted:false},win:{MutationObserver:Observer},action:key=>events.push(key)});
   desk.installTools();
   return desk
 }
 function swap(){
   const group={};
   const vars=new Map(),classes=new Set();
   rail={group,vars,classes,querySelector:()=>null,classList:{add:k=>classes.add(k),remove:k=>classes.delete(k)},
     style:{setProperty:(k,v)=>vars.set(k,v),removeProperty:k=>vars.delete(k)},
     querySelectorAll:s=>s.includes('ribbon-action')?{length:icons.length+extra}:[group]};
   if(observer?.watching.has(workspace))observer.refresh();
   return rail
 }
 return {mount,swap,icons,events,observes:n=>observer.watching.has(n),
   addNative(){extra++;if(observer.watching.has(rail.group))observer.refresh()}
 }
}

test('Late ribbon in a restored vault receives the same tools, without creating a second bar',()=>{
 const f=fixture(),desk=f.mount();
 assert.equal(f.icons.length,8);
 assert.equal(desk.rail,null);
 const bar=f.swap();
 assert.equal(desk.rail,bar);
 assert.ok(bar.classes.has('lyra-rail'));
 assert.equal(bar.vars.get('--lyra-action-count'),'26');
 f.addNative();
 assert.equal(bar.vars.get('--lyra-action-count'),'27');
 assert.equal(f.icons.length,8);
 assert.deepEqual(f.icons.map(i=>i.dataset.lyra),['files','search','local','track','calendar','chat','preferences','more']);
 f.icons[1].onClick();
 assert.deepEqual(f.events,['search']);
});

test('Reattaching the ribbon frees the previous container and reuses registered native actions',()=>{
 const f=fixture(),old=f.swap(),desk=f.mount();
 assert.equal(desk.rail,old);
 const current=f.swap();
 assert.equal(desk.rail,current);
 assert.equal(old.classes.size,0);
 assert.equal(old.vars.size,0);
 assert.equal(f.observes(old.group),false);
 assert.ok(f.observes(current.group));
 desk.railObserver.disconnect();
 desk.releaseRail();
 assert.equal(current.classes.size,0);
 f.mount();
 assert.equal(f.icons.length,8);
 f.icons[0].onClick();
 assert.deepEqual(f.events,['files']);
});
