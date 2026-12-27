// Read-only projections of the active note and the same daily-note data used on the home graph.
function mountLyraContext({app,doc,el,plugin,signal,openFile,openGraph,openNative,settings,setIcon}) {
 const {workspace,vault,metadataCache:cache}=app, win=doc.defaultView;
 const {sin,cos,PI}=Math, tau=PI*2, DAY=86400000;
 const $=q=>el.querySelector(q), get=path=>path?vault.getAbstractFileByPath(path):null;
 const folder='Calendar/Journal/Daily/', trackerPath='Calendar/Tracker.md';
 const cleanup=[], events=new win.AbortController();
 let disposed=false, active=null, selected=null, nodes=[], graphKey='', previewSeq=0;
 let category=0, mode='track', today=dayInShanghai(), month=today.slice(0,7), stats=null;
 let dirty=true, reading=false, invalidated=0, graphTimeout, dataTimeout, previewTimeout;
 const days=new Map(), fmt=ms=>new Date(ms).toISOString().slice(0,10);
 const utc=iso=>Date.parse(iso+'T00:00:00Z');
 const icon=name=>'<span class="lyc-icon" data-lyc-icon="'+name+'" aria-hidden="true"></span>';
 const action=(id,title,svg)=>'<button type="button" data-lyc="'+id+'" title="'+title+'" aria-label="'+title+'">'+icon(svg)+'</button>';
 const labels=['Java','算法','英语','健身'], codes=['#8cc8ff','#b9adff','#77dfcf','#76e5ff'];
 el.classList.add('lyra-context');
 el.innerHTML='<div class="lyc-grid">'+
  '<section class="lyc-card lyc-local"><div class="lyc-head">'+icon('waypoints')+'局部图谱<small>LOCAL</small>'+action('graph','展开知识图谱','maximize-2')+'</div>'+
  '<div class="lyc-portal"><div class="lyc-land"></div>'+
  '<span class="lyc-state"></span><button type="button" class="lyc-preview" data-lyc="preview" hidden><strong></strong><span></span></button></div></section>'+
  '<section class="lyc-card lyc-tray"><div class="lyc-tabs"><button type="button" data-lyc="track">'+icon('chart-no-axes-combined')+'Tracker</button>'+
  '<button type="button" data-lyc="calendar">'+icon('calendar-days')+'日历</button>'+action('expand','打开 Tracker','arrow-up-right')+'</div>'+
  '<div class="lyc-track"><div class="lyc-pick">'+labels.map((name,i)=>'<button type="button" data-category="'+i+'">'+name+'</button>').join('')+'</div>'+
  '<div class="lyc-map"><div class="lyc-months"></div><div class="lyc-heat"></div><div class="lyc-key" aria-live="polite"></div></div></div>'+
  '<div class="lyc-cal" hidden><div class="lyc-jump"><button type="button" data-lyc="now" title="回到本月"></button>'+action('prev','上个月','chevron-left')+action('next','下个月','chevron-right')+'</div><div class="lyc-days"></div></div></section>'+
  '<button type="button" class="lyc-card lyc-launch" data-lyc="copilot"><span>'+icon('sparkles')+'Copilot'+icon('arrow-up-right')+'</span><small></small></button></div>';
 for(const n of el.querySelectorAll('[data-lyc-icon]')) setIcon(n,n.dataset.lycIcon);
 const land=$('.lyc-land'), preview=$('.lyc-preview');
 const live=()=>!disposed&&!signal?.aborted;
 const visible=()=>live()&&!el.hidden&&el.isConnected&&el.clientWidth>0;
 function listen(emitter,event,handler) {
   if(!emitter?.on || !emitter?.offref)return;
   const ref=emitter.on(event,handler);
   cleanup.push(()=>emitter.offref(ref));
 }
 function closePreview() {
   previewSeq++;selected=null;preview.hidden=true;clearTimeout(previewTimeout);
   $('.lyc-node.is-selected')?.classList.remove('is-selected');
   highlight(null);
 }
 async function showPreview(file,button) {
   clearTimeout(previewTimeout);
   if(!file||grab?.moved||selected===file)return;
   closePreview();const id=previewSeq;
   selected=file;button.classList.add('is-selected');
   highlight(bodies[Number(button.dataset.node)]);
   preview.querySelector('strong').textContent=(file.extension==='md'?file.basename:file.name)+' ↗';
   const text=preview.querySelector('span');
   text.textContent=file.path;
   // Keep the selected dot unobscured so the second click still lands on it.
   preview.style.top=parseFloat(button.style.top)>50?'3px':'auto';
   preview.style.bottom=parseFloat(button.style.top)>50?'auto':'3px';
   preview.title='打开 '+file.path;preview.hidden=false;
   if(file.extension!=='md')return;
   try{
     const source=await vault.cachedRead(file);
     if(!live()||id!==previewSeq)return;
     const summary=source.slice(0,8000).replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,'')
       .replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g,'').replace(/[#>*_[\]\x60]/g,'').replace(/\s+/g,' ').trim();
     text.textContent=summary.slice(0,130)||file.path;
   }catch{/* Deleted between selection and preview. */}
 }
 // Positions and velocities use the same normalized coordinates as the SVG.
 // An edge spring passes a drag to its neighbours. Only close pairs repel.
 let bodies=[], edges=[], wirePath, activePath, hot=null, grab=null, blockClick=null;
 let raf=0, last=0, phase=0, settling=0;
 const reduced=win.matchMedia('(prefers-reduced-motion: reduce)');
 const moves=()=>settings.motion&&!reduced.matches;
 const bound=(n,margin=5)=>Math.max(margin,Math.min(100-margin,n));
 function paint(){
   if(!bodies.length)return;
   for(const p of bodies){
     p.button.style.left=p.x.toFixed(3)+'%';p.button.style.top=p.y.toFixed(3)+'%';
   }
   let dim='',lit='';
   for(const [a,b] of edges){
     const d='M'+a.x.toFixed(2)+' '+a.y.toFixed(2)+'L'+b.x.toFixed(2)+' '+b.y.toFixed(2);
     if(a===hot||b===hot)lit+=d;else dim+=d;
   }
   wirePath.setAttribute('d',dim);activePath.setAttribute('d',lit);
 }
 function highlight(p){hot=p;paint()}
 function step(dt){
   const drift=moves();
   if(drift)phase+=dt*(Number(settings.speed)||.6)/60;
   for(const p of bodies){
     const t=p.seed, orbit=(p.id?6.4:3.3)*Math.min(1,phase*1.7);
     p.tx=p.homeX+orbit*(sin(phase*(.76+.13*cos(t))+t)+.41*cos(1.4*phase-t));
     p.ty=p.homeY+orbit*(cos(phase*(.87+.18*sin(t))+t*2)+.32*sin(1.6*phase+t));
     p.ax=(p.tx-p.x)*.012;p.ay=(p.ty-p.y)*.012;
   }
   for(const [a,b] of edges){
     const dx=(b.x-b.tx)-(a.x-a.tx),dy=(b.y-b.ty)-(a.y-a.ty);
     // Bias toward the dragged end, but preserve inertia at junctions.
     const ka=a.k*(b===grab?.p?1.9:1),kb=b.k*(a===grab?.p?1.9:1);
     a.ax+=dx*ka;a.ay+=dy*ka;b.ax-=dx*kb;b.ay-=dy*kb;
   }
   const reach=Math.min(20,58/Math.sqrt(bodies.length));
   for(let i=1;i<bodies.length;i++)for(let j=0;j<i;j++){
     const a=bodies[i],b=bodies[j],dx=a.x-b.x,dy=a.y-b.y;
     const sq=dx*dx+dy*dy;if(sq>=reach*reach)continue;
     const dist=Math.sqrt(sq)||.001, force=.047*(reach-dist)/dist;
     a.ax+=dx*force;a.ay+=dy*force;b.ax-=dx*force;b.ay-=dy*force;
   }
   const damp=Math.pow(.84,dt);
   for(const p of bodies){
     if(p===hot||p===grab?.p){p.vx=p.vy=0;continue}
     p.vx=(p.vx+p.ax*dt)*damp;p.vy=(p.vy+p.ay*dt)*damp;
     p.x=bound(p.x+p.vx*dt);p.y=bound(p.y+p.vy*dt,7);
   }
 }
 function run(){
   if(!raf&&live()&&!doc.hidden&&!el.hidden&&bodies.length&&(moves()||grab?.moved||settling>0))
     raf=win.requestAnimationFrame(tick);
 }
 function tick(now){
   raf=0;
   if(!visible()||doc.hidden||!bodies.length){last=0;return}
   const elapsed=last?Math.min(now-last,66):16;
   if(last&&elapsed<(grab?11:31)){run();return}
   last=now;settling=Math.max(0,settling-elapsed);
   const steps=Math.ceil(elapsed/16.67);
   for(let i=0;i<steps;i++)step(elapsed*.06/steps);
   paint();run();
 }
 function endDrag(e){
   if(!grab||(e?.pointerId!=null&&grab.id!==e.pointerId))return;
   const {p,id,moved}=grab;grab=null;
   p.button.classList.remove('is-dragging');
   if(p.button.hasPointerCapture(id))p.button.releasePointerCapture(id);
   if(moved){
     blockClick=p.button;
     // Relax toward the previous layout, retaining part of the new position.
     p.homeX=p.homeX*.46+p.x*.54;p.homeY=p.homeY*.46+p.y*.54;
     highlight(null);settling=1750;run();
   }
 }
 const watch=(target,type,fn)=>target.addEventListener(type,fn,{signal:events.signal});
 const nodeAt=e=>e.target.closest?.('.lyc-node');
 function enterNode(e){
   const b=nodeAt(e);if(!b||grab||e.pointerType==='touch')return;
   showPreview(nodes[Number(b.dataset.node)],b);
 }
 function leaveNode(e){
   if(!nodeAt(e)||grab||preview.contains(e.relatedTarget))return;
   clearTimeout(previewTimeout);previewTimeout=setTimeout(closePreview,380);
 }
 watch(land,'pointerover',enterNode);
 watch(land,'pointerout',leaveNode);
 watch(land,'focusin',enterNode);
 watch(land,'focusout',leaveNode);
 watch(preview,'pointerenter',()=>clearTimeout(previewTimeout));
 watch(preview,'pointerleave',()=>{previewTimeout=setTimeout(closePreview,200)});
 watch(preview,'focusin',()=>clearTimeout(previewTimeout));
 watch(preview,'focusout',closePreview);
 watch(land,'pointerdown',e=>{
   const b=nodeAt(e);
   if(!b||e.button!==0||grab)return;
   blockClick=null;
   const p=bodies[Number(b.dataset.node)];
   grab={p,id:e.pointerId,startX:e.clientX,startY:e.clientY,x:p.x,y:p.y,moved:false};
   b.setPointerCapture(e.pointerId);
 });
 watch(land,'pointermove',e=>{
   if(!grab||grab.id!==e.pointerId)return;
   const p=grab.p,dx=e.clientX-grab.startX,dy=e.clientY-grab.startY;
   if(!grab.moved){
     if(Math.hypot(dx,dy)<(e.pointerType==='touch'?7:3))return;
     grab.moved=true;closePreview();highlight(p);p.button.classList.add('is-dragging');
   }
   const rect=land.getBoundingClientRect();
   p.x=bound(grab.x+dx*100/Math.max(1,rect.width));
   p.y=bound(grab.y+dy*100/Math.max(1,rect.height),7);
   paint();run();
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])watch(land,type,endDrag);
 watch(win,'blur',()=>{endDrag();closePreview()});
 watch(doc,'visibilitychange',()=>{if(doc.hidden){endDrag();closePreview()}else run()});
 watch(reduced,'change',run);
 function renderGraph() {
   if(!visible())return;
   const path=active?.path, links=cache.resolvedLinks||{}, files=new Map();
   if(path&&get(path)) {
     for(const to of Object.keys(links[path]||{}))if(to!==path)files.set(to,get(to));
     for(const from of Object.keys(links))if(from!==path&&links[from]?.[path])files.set(from,get(from));
   }
   // Markdown first. Only direct neighbours are dots. No synthetic links.
   const all=[...files.values()].filter(f=>f?.extension).sort((a,b)=>
     Number(b.extension==='md')-Number(a.extension==='md')||
     Number(!!links[path]?.[b.path])-Number(!!links[path]?.[a.path])||
     Number(a.path.startsWith(folder))-Number(b.path.startsWith(folder))||
     (a.path.startsWith(folder)?b.path.localeCompare(a.path):a.path.localeCompare(b.path,'zh-CN')));
   const next=path&&get(path)?[active,...all.slice(0,36)]:[];
   const pairs=[];
   for(let i=1;i<next.length;i++){
     pairs.push([0,i]);
     for(let j=1;j<i;j++)if(links[next[i].path]?.[next[j].path]||links[next[j].path]?.[next[i].path])pairs.push([j,i]);
   }
   const key=JSON.stringify([next.map(f=>f.path),pairs,all.length]);
   if(graphKey===key&&next.every((f,i)=>nodes[i]===f)){run();return}
   endDrag();graphKey=key;nodes=next;closePreview();blockClick=null;
   const main=nodes[0];
   $('.lyc-launch small').textContent=main?'在 Copilot 中讨论「'+(main.basename||main.name)+'」':'打开 Copilot 对话';
   const state=$('.lyc-state');
   state.textContent=!main?'打开笔记查看关联':!all.length?'暂无已解析关联':all.length>36?'已显示 36 / '+all.length+' 个关联':'';
   state.hidden=!state.textContent;
   const n=nodes.length-1;
   const positions=nodes.map((f,i)=>{
     if(!i)return [50,49];
     const a=(i-1)*(n<9?tau/n:2.39996323)-.78;
     const radius=n<9?.69+.19*sin(i*4.4):.33+.62*Math.sqrt((i-1)/(n-1));
     return [50+45*radius*cos(a),49+44*radius*sin(a)];
   });
   land.innerHTML='<svg class="lyc-wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke"/><path class="lyc-active-edge" vector-effect="non-scaling-stroke"/></svg>';
   wirePath=$('.lyc-wires path');activePath=$('.lyc-active-edge');
   bodies=nodes.map((f,i)=>{
     const b=doc.createElement('button');
     b.type='button';b.dataset.node=String(i);b.className='lyc-node'+(i?'':' lyc-core');
     b.setAttribute('aria-label',(i?'关联文件 ':'当前文件 ')+f.path+'，悬停预览，拖动调整，双击或回车打开');
     land.appendChild(b);
     const [x,y]=positions[i];
     return {id:i,button:b,x,y,homeX:x,homeY:y,seed:i*2.39996+.42,vx:0,vy:0,degree:0};
   });
   edges=pairs.map(([i,j])=>{bodies[i].degree++;bodies[j].degree++;return [bodies[i],bodies[j]]});
   for(const p of bodies)p.k=.021/Math.pow(Math.max(1,p.degree),.68);
   last=0;settling=0;paint();run();
 }
 function readIndex(){
   days.clear();
   for(const f of vault.getMarkdownFiles()){
     if(!f.path.startsWith(folder)||!/^\d{4}-\d\d-\d\d$/.test(f.basename))continue;
     if(f.path===folder+f.basename+'.md'||!days.has(f.basename))days.set(f.basename,f.path);
   }
 }
 function dateCell(day,cls,content,title,style=''){
   const path=days.get(day),label=day+' · '+title;
   return '<button type="button" class="'+cls+'" data-day="'+day+'" title="'+label+'" aria-label="'+label+'" '+(path?'':'disabled')+' style="'+style+'">'+content+'</button>';
 }
 function calendar(){
   const start=utc(month+'-01'), date=new Date(start), last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
   $('[data-lyc=now]').textContent=month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月';
   let html=Array.from('一二三四五六日',x=>'<span>'+x+'</span>').join('')+'<span></span>'.repeat((date.getUTCDay()+6)%7);
   for(let i=1;i<=last;i++){
     const day=fmt(start+(i-1)*DAY);
     html+=dateCell(day,day===today?'lyc-today':'',i,days.has(day)?'打开日记':'暂无日记');
   }
   $('.lyc-days').innerHTML=html;
 }
 function heat(){
   const track=$('.lyc-track');
   for(const b of track.querySelectorAll('button[data-category]')) b.setAttribute('aria-pressed',String(Number(b.dataset.category)===category));
   const key=$('.lyc-key'),heat=$('.lyc-heat'),months=$('.lyc-months');
   if(!stats){key.textContent='读取活动记录…';return}
   const end=utc(today),offset=(new Date(end).getUTCDay()+6)%7;
   // Align to Monday. Omit the incomplete week before the 84-day window.
   const start=end-(77+offset)*DAY;
   let monthLine='', previous='', count=0, squares='';
   const first=utc(stats.dates[0]), tone=codes[category];
   for(let col=0;col<12;col++){
     const ms=start+col*7*DAY, mm=fmt(ms).slice(5,7);
     if(mm!==previous&&col<11&&!(col===0&&new Date(ms).getUTCDate()>23)){
       monthLine+='<span style="grid-row:1;grid-column:'+(col+2)+' / span 2">'+Number(mm)+'月</span>';previous=mm;
     }
   }
   for(let row=0;row<7;row++){
     squares+='<span>'+(row%2?'':'周'+'一二三四五六日'[row])+'</span>';
     for(let col=0;col<12;col++){
       const ms=start+(7*col+row)*DAY;
       if(ms>end){squares+='<span></span>';continue}
       const day=fmt(ms), idx=(ms-first)/DAY, yes=!!stats.series[category][idx], duration=stats.durations[category]?.[idx];
       if(yes)count++;
       const detail=yes?'已打卡'+(duration!=null?' · '+duration+' 分钟':''):(days.has(day)?'无打卡记录':'暂无日记');
       const strength=duration==null?86:Math.min(100,47+Math.round(duration*.45));
       squares+=dateCell(day,'lyc-cell'+(day===today?' lyc-now':''),'',labels[category]+' · '+detail,yes?'--lyc-fill:color-mix(in srgb,'+tone+' '+strength+'%,#18355b)':'');
     }
   }
   months.innerHTML=monthLine;
   heat.innerHTML=squares;
   key.innerHTML='<span>近 12 周　<b>'+count+'</b> 天有记录</span><i></i>未记录<i style="background:'+tone+'"></i>已打卡';
 }
 function updateTabs(){
   const isTrack=mode==='track', expand=$('[data-lyc=expand]');
   $('.lyc-track').hidden=!isTrack;$('.lyc-cal').hidden=isTrack;
   for(const b of el.querySelectorAll('.lyc-tabs [data-lyc]'))if(b!==expand)b.setAttribute('aria-pressed',String(b.dataset.lyc===mode));
   expand.title=isTrack?'打开 Tracker':'打开 Calendar';expand.setAttribute('aria-label',expand.title);
   expand.hidden=isTrack&&!get(trackerPath);
 }
 async function load(){
   if(!visible()||reading||!dirty)return;
   reading=true;dirty=false;const version=invalidated;
   try {
     readIndex();calendar();updateTabs();
     const result=await nexusStats(app,today);
     if(!live()||invalidated!==version)return;
     stats=result;heat();
   }catch{
     if(live())$('.lyc-key').textContent='无法读取日记记录';
   }finally{
     reading=false;
     if(live()&&dirty)queueLoad();
   }
 }
 function queueLoad(){
   clearTimeout(dataTimeout);dataTimeout=setTimeout(load,550);
 }
 function invalidate(file,oldPath){
   const relevant=path=>typeof path==='string'&&(path.startsWith(folder)||path===trackerPath);
   if(!relevant(file?.path)&&!relevant(oldPath))return;
   dirty=true;invalidated++;queueLoad();
 }
 function refresh(file){
   if(!live())return;
   if(file!==undefined)active=file;
   if(!visible())return;
   const now=dayInShanghai();
   if(now!==today){
     if(month===today.slice(0,7))month=now.slice(0,7);
     today=now;dirty=true;invalidated++;
   }
   renderGraph();load();
 }
 function select(name){
   if(!live())return;
   if(name==='local'){
     $('.lyc-local').scrollIntoView?.({block:'nearest'});refresh();return;
   }
   mode=name==='calendar'?'calendar':'track';
   updateTabs();refresh();
 }
 function open(f){if(f?.path&&get(f.path)===f)openFile(f)}
 el.addEventListener('click',event=>{
   const b=event.target.closest?.('button');
   if(!b||!el.contains(b)||b.disabled)return;
   const {node,day,lyc,category:pick}=b.dataset;
   if(node!==undefined){
     if(event.detail&&b===blockClick){blockClick=null;return}
     const file=nodes[Number(node)];
     if(!file || event.detail>2)return;
     if(!event.detail||event.detail===2){closePreview();open(file)}
     else showPreview(file,b);
     return;
   }
   if(lyc==='preview'){const f=selected;closePreview();open(f);return}
   if(lyc==='graph'){openGraph(selected||active||undefined);return}
   closePreview();
   if(lyc==='copilot')openNative('copilot-chat-view');
   else if(lyc==='expand'){if(mode==='track')open(get(trackerPath));else openNative('calendar')}
   else if(lyc==='track'||lyc==='calendar')select(lyc);
   else if(pick!==undefined){category=Number(pick);heat()}
   else if(day)open(get(days.get(day)));
   else if(lyc==='prev'||lyc==='next'||lyc==='now'){
     const d=new Date(utc(month+'-01'));
     d.setUTCMonth(d.getUTCMonth()+(lyc==='prev'?-1:1));
     month=lyc==='now'?today.slice(0,7):fmt(+d).slice(0,7);calendar();
   }
 },{signal:events.signal});
 el.addEventListener('keydown',e=>{if(e.key==='Escape')closePreview()},{signal:events.signal});
 function queueGraph(){clearTimeout(graphTimeout);graphTimeout=setTimeout(renderGraph,280)}
 for(const event of ['create','delete','modify','rename'])listen(vault,event,invalidate);
 listen(cache,'resolved',queueGraph);
 const dateTimer=setInterval(()=>{if(visible()&&today!==dayInShanghai())refresh()},60000);
 function destroy(){
   if(disposed)return;
   disposed=true;events.abort();endDrag();win.cancelAnimationFrame(raf);clearInterval(dateTimer);
   clearTimeout(graphTimeout);clearTimeout(dataTimeout);clearTimeout(previewTimeout);
   for(const off of cleanup)off();
   signal?.removeEventListener('abort',destroy);
   el.replaceChildren();stats=null;days.clear();nodes=[];
 }
 signal?.addEventListener('abort',destroy,{once:true});
 updateTabs();heat();refresh(workspace.getActiveFile?.()||null);
 return {refresh,select,destroy};
}
