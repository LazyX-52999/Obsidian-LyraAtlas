// Only reorder the existing action elements within Obsidian's left ribbon.
// All clicks, context menus, hidden items and drag gestures stay native.
const lyraDefaultRibbon=[
 'graph','local','files','search','copilot','chat','track','calendar',
 'periodic-day','templater','git','workspaces','bases','preferences','more'
];
const lyraRibbonTitles=new Map([
 ['Open Copilot Chat','copilot'],['Open today','periodic-day'],
 ['Templater','templater'],['Open Git source control','git'],
 ['Manage workspace layouts','workspaces'],['管理工作区布局','workspaces'],
 ['Create new base','bases'],['新建数据库','bases']
]);
function lyraRibbonKey(button,plugin){
 if(button===plugin.graphIcon)return 'graph';
 if(button.dataset.lyra)return button.dataset.lyra;
 const title=button.getAttribute('aria-label')||button.title||'';
 const known=lyraRibbonTitles.get(title);
 if(known)return known;
 const icon=button.querySelector('svg')?.getAttribute('class')||'';
 // These two built-in actions have localized labels.
 if(icon.split(' ').includes('lucide-layout'))return 'workspaces';
 if(icon.split(' ').includes('lucide-layout-list'))return 'bases';
 return 'action:'+(button.id||title||icon).slice(0,240);
}
function lyraRibbonEntries(group,plugin){
 const entries=new Map();
 for(const button of group.children){
   if(!button.classList.contains('side-dock-ribbon-action')||button.hidden||button.style.display==='none')continue;
   const base=lyraRibbonKey(button,plugin);
   let key=base,n=1;
   while(entries.has(key))key=base+'#'+(++n);
   entries.set(key,button);
 }
 return entries;
}
function lyraRibbonLayout(saved,live){
 const custom=Array.isArray(saved)?saved.filter(k=>typeof k==='string'&&k.length>0&&k.length<=260):[];
 // Reserve absent slots for disabled or late-loading actions. Extra tools go
 // before settings by default, then after the saved layout on future installs.
 if(custom.length)return [...new Set([...custom,...lyraDefaultRibbon,...live])];
 const extras=live.filter(key=>!lyraDefaultRibbon.includes(key));
 return [...lyraDefaultRibbon.slice(0,-2),...extras,...lyraDefaultRibbon.slice(-2)];
}
function lyraRibbonMoved(saved,before,after,key){
 // Ignore actions added/removed during the gesture and preserve missing slots.
 const common=new Set(before.filter(id=>after.includes(id)));
 const old=before.filter(id=>common.has(id)),next=after.filter(id=>common.has(id));
 if(!common.has(key)||old.indexOf(key)===next.indexOf(key))return null;
 const rest=next.filter(id=>id!==key);
 if(old.filter(id=>id!==key).some((id,i)=>rest[i]!==id))return null;
 let i=0;
 return lyraRibbonLayout(saved,before).map(id=>common.has(id)?next[i++]:id);
}
class LyraRibbonOrder {
 constructor(plugin,group,win,refresh){
   this.plugin=plugin;this.group=group;this.win=win;this.refresh=refresh;
   this.events=new win.AbortController();
   group.addEventListener('pointerdown',e=>this.begin(e),{capture:true,signal:this.events.signal});
 }
 entries(){return lyraRibbonEntries(this.group,this.plugin)}
 restore(){
   if(this.drag)return;
   const entries=this.entries(),live=[...entries.keys()];
   const order=lyraRibbonLayout(this.plugin.savedPrefs.ribbonOrder,live);
   // The rail observer is disconnected during this pass. Moving a button
   // keeps its original event listeners and the native drop hit boxes.
   let pos=0;
   for(const key of order){
     const node=entries.get(key);
     if(!node)continue;
     if(live[pos]!==key){
       this.group.insertBefore(node,entries.get(live[pos]));
       live.splice(live.indexOf(key),1);
       live.splice(pos,0,key);
     }
     pos++;
   }
 }
 begin(e){
   if(!e.isTrusted||e.button!==0||!e.isPrimary)return;
   const button=e.target.closest?.('.side-dock-ribbon-action');
   if(!button||button.parentElement!==this.group)return;
   if(this.drag)this.end(false);
   const entries=this.entries(),key=[...entries].find(([,v])=>v===button)?.[0];
   if(!key)return;
   const win=this.win,events=new win.AbortController(),opts={capture:true,signal:events.signal};
   this.drag={events,key,before:[...entries.keys()]};
   // The placeholder already occupies the requested slot on pointerup.
   // Obsidian's following mouseup can rebuild the entire ribbon in plugin
   // registration order. Capture the gesture first, then let bindRail restore
   // it after that rebuild. No event is consumed or synthesized here.
   const cancel=()=>this.end(false);
   win.addEventListener('pointerup',up=>{
     if(up.pointerId===e.pointerId)this.end(true);
   },opts);
   win.addEventListener('pointercancel',cancel,opts);
   win.addEventListener('blur',cancel,{signal:events.signal});
   win.addEventListener('keydown',key=>{if(key.key==='Escape')cancel()},opts);
 }
 end(commit){
   const drag=this.drag;
   if(!drag)return;
   this.drag=null;
   drag.events.abort();
   if(this.events.signal.aborted)return;
   if(commit&&this.group.isConnected){
     const order=lyraRibbonMoved(this.plugin.savedPrefs.ribbonOrder,drag.before,[...this.entries().keys()],drag.key);
     if(order)this.plugin.persist({ribbonOrder:order});
   }
   this.refresh()
 }
 destroy(){
   this.events.abort();
   this.end(false)
 }
}
