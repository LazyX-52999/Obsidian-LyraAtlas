// Enhance just the two known learning charts in a rendered Tracker note.
// The original canvas stays owned by Charts. Source mode, unrelated charts
// and the underlying note are untouched, even when changing years.
function lyraTrackerNote(plugin){
 const {app}=plugin,{workspace,vault}=app,doc=workspace.containerEl.ownerDocument;
 const win=doc.defaultView, target='Calendar/Tracker.md';
 const mounted=new Map(),watchers=new Map(),positions=new WeakMap(),requests=new Map();
 let timer=0,edits=0,disposed=false,Chart,renderer;
 let busy=false,pending=false,refreshPending=false;
 const asleep=()=>disposed||busy||!!plugin.session||doc.hidden;
 const currentYear=()=>Number(dayInShanghai().slice(0,4));
 const style=doc.createElement('style');
 style.textContent=$TRACKER_CSS$;
 doc.head.append(style);
 function chartType(canvas){
   const render=win.renderChart;
   if(typeof render!=='function'||!app.plugins?.getPlugin?.('obsidian-charts'))return null;
   // Charts exposes renderChart but not the bundled Chart class. Discover
   // its public getChart API with a detached, non-animated, empty chart once.
   if(renderer!==render){
     renderer=render;Chart=null;
     const probe=render({type:'bar',data:{labels:[],datasets:[]},options:{responsive:false,animation:false,events:[]}},doc.createElement('div'));
     try{Chart=probe?.constructor}finally{probe?.destroy?.()}
   }
   const original=Chart?.getChart?.(canvas);
   if(original?.config?.type!=='bar')return null;
   const title=String(original.options?.plugins?.title?.text||'');
   const match=/(?:^|\s)(Java|Algorithm)\s+Time\s*$/i.exec(title);
   return match?{key:match[1].toLowerCase()==='java'?0:1,title}:null;
 }
 function release(canvas){
   const item=mounted.get(canvas);
   if(!item)return;
   mounted.delete(canvas);item.abort.abort();item.element.remove();
   canvas.classList.remove('lyra-year-source');
   item.parent.classList.remove('lyra-bar-container');
 }
 function load(year){
   if(!requests.has(year)){
     const alive=()=>!asleep()&&Array.from(mounted.values()).some(item=>item.state.year===year);
     const data=nexusStats(app,dayInShanghai(),{year,cache:plugin.dayCache,alive});
     requests.set(year,data);
     const done=()=>{if(requests.get(year)===data)requests.delete(year)};
     data.then(done,done)
   }
   return requests.get(year);
 }
 async function draw(item){
   const {element,state,key,canvas,parent,abort}=item;
   const version=++item.version,year=state.year;
   const outdated=()=>disposed||abort.signal.aborted||item.version!==version||!parent.isConnected;
   try{
     const data=await load(year);
     if(outdated())return;
     if(asleep()){refreshPending=true;return}
     if(!data){refreshPending=true;queue();return}
     const body=element.querySelector('.lyra-year-body');
     body.innerHTML=lyraActivityChart(data,key,plugin.options,true);
     element.querySelector('[data-switch="0"]').textContent=year+' 年';
     element.querySelector('[data-switch="-1"]').disabled=year<=1000;
     element.querySelector('[data-switch="1"]').disabled=year>=9999;
     if(!element.isConnected){
       parent.insertBefore(element,canvas);
       parent.classList.add('lyra-bar-container');
       canvas.classList.add('lyra-year-source')
     }
     const plot=body.querySelector('.atlas-chart');
     if(plot){
       const place=()=>{plot.scrollLeft=state.left??plot.scrollWidth};
       place();
       win.requestAnimationFrame(()=>{if(!outdated()&&plot.isConnected)place()});
       plot.onscroll=()=>{if(plot.clientWidth)state.left=plot.scrollLeft};
       // The live preview editor must not interpret the scrollbar as a click
       // on the underlying code block.
       plot.onpointerdown=e=>e.stopPropagation();
     }
   }catch{if(!outdated())release(canvas)}
 }
 function mount(canvas,view,kind){
   const parent=canvas.parentElement;
   if(!parent||parent.querySelector('.lyra-year-bars'))return;
   const element=doc.createElement('div'),abort=new win.AbortController();
   element.className='lyra-year-bars';element.contentEditable='false';
   element.dataset.activity=kind.key?'algorithm':'java';
   element.innerHTML='<div class="lyra-year-title"><strong></strong><div><button data-switch="-1" aria-label="上一年">‹</button><button data-switch="0" aria-label="回到今年"></button><button data-switch="1" aria-label="下一年">›</button></div></div><div class="lyra-year-body"></div>';
   element.querySelector('strong').textContent=kind.title;
   if(!positions.has(view))positions.set(view,[]);
   const state=positions.get(view)[kind.key]??={year:currentYear(),left:null};
   const item={canvas,parent,element,key:kind.key,state,abort,version:0,view};
   mounted.set(canvas,item);
   for(const type of ['pointerdown','mousedown','dblclick'])element.addEventListener(type,e=>e.stopPropagation(),{signal:abort.signal});
   element.addEventListener('click',e=>{
     e.stopPropagation();
     const button=e.target.closest('[data-switch]');if(!button)return;
     const d=Number(button.dataset.switch);
     state.year=Math.max(1000,Math.min(9999,d?state.year+d:currentYear()));
     state.left=null;draw(item)
   },{signal:abort.signal});
   draw(item)
 }
 function scan(){
   timer=0;
   if(asleep())return;
   pending=false;
   const active=new Set(workspace.getLeavesOfType('markdown').map(leaf=>leaf.view)
     .filter(view=>view?.file?.path===target&&view.containerEl?.isConnected&&view.containerEl.ownerDocument===doc&&
        !view.containerEl.closest('.lyra-shelf')&&view.containerEl.offsetWidth));
   for(const [view,observer] of watchers)if(!active.has(view)){observer.disconnect();watchers.delete(view)}
   for(const [c,item] of mounted)if(!c.isConnected||!active.has(item.view)||!item.view.containerEl.contains(c)||!item.parent.offsetWidth||
     (c.classList.contains('lyra-year-source')&&!item.element.isConnected))release(c);
   for(const view of active){
     if(!watchers.has(view)){
       const observer=new win.MutationObserver(changes=>{
         if(changes.some(change=>change.type==='attributes'&&change.target.matches('.markdown-source-view,.markdown-reading-view,.markdown-preview-view')||[...change.addedNodes,...change.removedNodes].some(n=>n.nodeType===1&&(n.matches('canvas')||n.querySelector('canvas')))))queue()
       });
       observer.observe(view.containerEl,{childList:true,subtree:true,attributeFilter:['style']});
       watchers.set(view,observer)
     }
     for(const canvas of view.containerEl.querySelectorAll('.block-language-dataviewjs canvas')){
       if(mounted.has(canvas)||!canvas.parentElement?.offsetWidth)continue;
       try{const kind=chartType(canvas);if(kind)mount(canvas,view,kind)}catch{ /* Keep the original chart. */ }
     }
   }
   if(refreshPending)refresh();
 }
 function queue(){
   pending=true;
   if(asleep()||timer)return;
   timer=win.setTimeout(scan,120)
 }
 function refresh(){
   win.clearTimeout(edits);
   refreshPending=asleep();
   if(!refreshPending)for(const item of mounted.values())draw(item)
 }
 function setBusy(value){
   if(disposed||busy===value)return;
   busy=value;
   if(value){win.clearTimeout(timer);timer=0;win.clearTimeout(edits)}
   else if(pending||refreshPending)queue()
 }
 doc.addEventListener('visibilitychange',queue);
 for(const name of ['layout-change','file-open','active-leaf-change'])plugin.registerEvent(workspace.on(name,queue));

 for(const event of ['create','modify','delete','rename'])plugin.registerEvent(vault.on(event,(f,old)=>{
   if(!mounted.size)return;
   const folder=lyraDaily(app).folder;
   if(![f?.path,old].some(p=>typeof p==='string'&&(f?.children?
     (p+'/').startsWith(folder)||folder.startsWith(p+'/'):
     p.startsWith(folder)&&/(^|\/)\d{4}-\d\d-\d\d\.md$/i.test(p))))return;
   requests.clear();refreshPending=true;win.clearTimeout(edits);
   if(!asleep())edits=win.setTimeout(refresh,350)
 }));
 queue();
 return {queue,refresh,setBusy,destroy(){
   doc.removeEventListener('visibilitychange',queue);
   disposed=true;win.clearTimeout(timer);win.clearTimeout(edits);
   for(const observer of watchers.values())observer.disconnect();
   for(const canvas of mounted.keys())release(canvas);
   style.remove();requests.clear();watchers.clear()
 }}
}
