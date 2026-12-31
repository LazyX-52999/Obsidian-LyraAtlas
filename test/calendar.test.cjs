'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');

function calendar(){
 const settings={weekly:{enabled:false}},files=new Map(),opened=[],created=[],notices=[],prompts=[];
 const add=p=>{
   const file={path:p,extension:'md',basename:path.posix.basename(p,'.md'),stat:{mtime:1,size:10}};
   files.set(p,file);
   let child=file;
   for(let dir=path.posix.dirname(p);dir!=='.';dir=path.posix.dirname(dir)){
     if(!files.has(dir))files.set(dir,{path:dir,children:[]});
     const folder=files.get(dir);
     if(!folder.children.includes(child))folder.children.push(child);
     child=folder;
   }
 };
 let reads=0,consent=false;
 const vault={
  getFiles:()=>[...files.values()].filter(f=>f.extension==='md'),
  getAbstractFileByPath:p=>files.get(p),
  cachedRead:async()=>{reads++;return 'Written today\n- [ ] task'},
  create:async(p,text)=>{assert(!files.has(p));created.push(p);add(p);return files.get(p)}
 };
 const app={vault,plugins:{getPlugin:id=>id==='periodic-notes'?{settings}:null}};
 const context=vm.createContext({module:{},setTimeout,require:id=>{
   assert.equal(id,'obsidian');
   return {Plugin:class{},PluginSettingTab:class{},normalizePath:p=>p,
    moment:()=>({isValid:()=>true}),Notice:class{constructor(s){notices.push(s)}},
    Modal:class{open(){prompts.push(this.target);this.answer(consent);this.owner.calendarConfirm=null}}};
 }});
 vm.runInContext(source,context);
 const plugin={app,desk:{},options:{wordsPerDot:250}};
 return {context,files,add,opened,created,notices,settings,vault,plugin,prompts,reads:()=>reads,
   accept(){consent=true},
   visit:(date,w)=>context.lyraOpenDay(plugin,date,file=>opened.push(file.path),w),
   week:date=>context.lyraWeekTarget(app,date)};
}

test('ISO week years, leap days and keyboard movement across year boundaries',()=>{
 const {context:c}=calendar();
 assert.equal(c.lyraWeek('2021-01-01').key,'2020-W53');
 assert.equal(c.lyraWeek('2024-12-31').key,'2025-W01');
 assert.equal(c.lyraWeek('2026-12-31').start,'2026-12-28');
 assert.equal(c.lyraMoveDate('2024-03-31','PageUp'),'2024-02-29');
 assert.equal(c.lyraMoveDate('2024-02-29','ArrowRight'),'2024-03-01');
 assert.equal(c.lyraMoveDate('2024-01-01','ArrowLeft'),'2023-12-31');
 assert.equal(c.lyraShiftMonth('2024-02-29',12),'2025-02-28');
 assert.equal(c.lyraMoveDate('9999-12-01','End'),'9999-12-31');
 assert.equal(c.lyraMoveDate('2026-12-31','Enter'),null);
});
test('Month data has unique targets, optional week controls and a single focusable date',()=>{
 const {context:c}=calendar();
 for(const [month,total] of [['2024-02',29],['2025-02',28],['2026-05',31],['2026-11',30]]){
   const today=month+'-14',days=new Map([[today,'Diary/<bad>']]);
   const html=c.lyraMonthMarkup(month,days,today,today,'Diary/<bad>',true);
   const dates=[...html.matchAll(/data-day="([^"]+)"/g)].map(m=>m[1]);
   assert.equal(dates.length,total);assert.equal(new Set(dates).size,total);
   assert.equal(html.match(/tabindex="0"/g).length,1);
   assert.match(html,/data-week=/);assert.doesNotMatch(html,/<bad>/);
   assert.doesNotMatch(c.lyraMonthMarkup(month,days,today,today,null,false),/data-week=/);
 }
});
test('Weeks never write on browse or cancel. Confirmation coalesces clicks and reuses existing files',async()=>{
 const t=calendar(),day='2026-12-28',week=t.week(day);
 assert.equal(week.key,'2026-W53');
 await t.visit(day,week);assert.deepEqual(t.created,[]);
 t.accept();await Promise.all([t.visit(day,week),t.visit(day,week)]);
 assert.deepEqual(t.created,['2026-W53.md']);assert.equal(t.opened.length,1);
 await t.visit(day,week);assert.equal(t.prompts.length,2);
 assert.equal(t.opened.length,2);
 t.settings.weekly={enabled:true,folder:'Notes/Weekly',format:'GGGG-[W]WW'};
 t.add('Notes/Weekly/2026/2026-W53.md');
 await t.visit(day,t.week(day));
 assert.equal(t.opened.at(-1),'Notes/Weekly/2026/2026-W53.md');assert.equal(t.created.length,1);
 for(const folder of ['../unsafe','C:/test','.obsidian']){
   t.settings.weekly.folder=folder;assert.equal(t.week(day),null);
 }
 t.settings.weekly={enabled:true,folder:'Notes',format:'YYYY/MM'};
 assert.equal(t.week(day),null);
});
test('Optional day confirmation, direct path priority, and no writes after unload',async()=>{
 const t=calendar(),day='2024-01-20';
 t.plugin.options.confirmDay=true;
 await t.visit(day);assert.equal(t.prompts.length,1);assert.equal(t.created.length,0);
 t.add('Nested/'+day+'.md');t.add(day+'.md');t.add('Other.md');
 const map=t.context.lyraIndexDays(t.vault,'');
 assert.equal(map.size,1);assert.equal(map.get(day),day+'.md');
 await t.visit(day);assert.equal(t.opened[0],day+'.md');assert.equal(t.prompts.length,1);
 t.accept();const job=t.visit('2024-01-21');t.plugin.dead=true;await job;
 assert.equal(t.created.length,0);
});
test('Calendar marks pending tasks, ignores fenced examples, caches summaries and cancels hidden work',async()=>{
 const t=calendar(),c=t.context,day='2024-04-01';
 const summary=c.lyraDaySummary('---\ntitle: ignore\n---\n中文 ABC\n~~~\n- [ ] sample\n~~~\n- [x] done\n- [ ] ping');
 assert.equal(summary.total,2);assert.equal(summary.pending,1);
 assert.doesNotMatch(summary.excerpt,/sample|ignore/);
 t.add(day+'.md');
 const days=c.lyraIndexDays(t.vault,''),dots={},caption={};
 const button={dataset:{day},isConnected:true,querySelector:s=>s==='.lcal-dots'?dots:caption};
 const grid={querySelectorAll:()=>[button]};
 const run=active=>c.lyraMonthDetails(t.plugin,grid,days,()=>active);
 await run(false);assert.equal(t.reads(),0);
 await run(true);await run(true);assert.equal(t.reads(),1);
 assert.match(dots.innerHTML,/lcal-todo/);assert.match(caption.textContent,/1 项待办/);
 t.files.get(day+'.md').stat.mtime++;
 await run(true);assert.equal(t.reads(),2);
});

test('A warm month needs no additional reads, timers or replacement of simple dots',async()=>{
 const t=calendar(),c=t.context;
 let timers=0,writes=0;
 c.setTimeout=cb=>{timers++;cb()};
 const buttons=Array.from({length:12},(_,i)=>{
   const day='2026-05-'+String(i+1).padStart(2,'0');
   t.add(day+'.md');
   const dots={childElementCount:1,firstElementChild:{className:''},set innerHTML(v){writes++}};
   return {dataset:{day},isConnected:true,querySelector:s=>s==='.lcal-dots'?dots:{}};
 });
 const days=c.lyraIndexDays(t.vault,'');
 const grid={querySelectorAll:()=>buttons};
 const draw=()=>c.lyraMonthDetails(t.plugin,grid,days,()=>true);
 await draw();
 assert.equal(t.reads(),12);
 assert.equal(timers,2);
 assert.equal(writes,12);
 // The first fixture has one pending task per note. Remove the task from
 // the cached summaries to check the default single-dot path on a fresh grid.
 for(const entry of t.plugin.calendarCache.values())entry.pending=0;
 await draw();
 assert.equal(t.reads(),12);
 assert.equal(timers,2);
 assert.equal(writes,12);
});
