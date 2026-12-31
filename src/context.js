// The activity map is read-only. Only an explicit calendar action can request a new daily note.
function mountLyraContext({app,doc,el,plugin,signal,openFile,openDay,openGraph,openNative,settings,setIcon}) {
 const {workspace,vault,metadataCache:cache}=app, win=doc.defaultView;
 const {sin,cos,PI}=Math, tau=PI*2, DAY=86400000;
 const $=q=>el.querySelector(q), get=path=>path?vault.getAbstractFileByPath(path):null;
 const folder=lyraDaily(app).folder, trackerPath='Calendar/Tracker.md';
 const cleanup=[], events=new win.AbortController();
 let disposed=false, active=null, selected=null, nodes=[], graphKey='';
 let category=0, mode='track', today=dayInShanghai(), month=today.slice(0,7), stats=null;
 let year=Number(today.slice(0,4)), positionedYear=null;
 const dayCache=plugin.dayCache;
 let busy=false, switching=false, graphDirty=true, activePathName='', blurred=false;
 const editedDays=new Set(),cellFills=[];
 let dirty=true, indexDirty=true, reading=false, invalidated=0, graphTimeout, dataTimeout, previewTimeout;
 let days=new Map();
 const fmt=ms=>new Date(ms).toISOString().slice(0,10);
 const utc=iso=>Date.parse(iso+'T00:00:00Z');
 const icon=name=>'<span class="lyc-icon" data-lyc-icon="'+name+'" aria-hidden="true"></span>';
 const action=(id,title,svg)=>'<button type="button" data-lyc="'+id+'" aria-label="'+title+'">'+icon(svg)+'</button>';
 const labels=['Java','算法','英语','健身'];
 el.classList.add('lyra-context');
 el.innerHTML='<div class="lyc-grid">'+
  '<section class="lyc-card lyc-local"><div class="lyc-head">'+icon('waypoints')+'局部图谱<small>LOCAL</small>'+action('graph','展开知识图谱','maximize-2')+'</div>'+
  '<div class="lyc-portal"><div class="lyc-plot"><div class="lyc-land"></div><span class="lyc-caption" aria-hidden="true" hidden></span></div>'+
  '<span class="lyc-state"></span><button type="button" class="lyc-preview" data-lyc="preview" hidden><strong></strong><span></span></button></div></section>'+
  '<section class="lyc-card lyc-tray"><div class="lyc-tabs"><button type="button" data-lyc="track">'+icon('chart-no-axes-combined')+'Tracker</button>'+
  '<button type="button" data-lyc="calendar">'+icon('calendar-days')+'日历</button>'+
  '<div class="lyc-years">'+action('prev-year','上一年','chevron-left')+'<button type="button" data-lyc="year"></button>'+action('next-year','下一年','chevron-right')+'</div>'+
  action('expand','打开 Tracker','arrow-up-right')+'</div>'+
  '<div class="lyc-track"><div class="lyc-pick">'+labels.map((name,i)=>'<button type="button" data-category="'+i+'">'+name+'</button>').join('')+'</div>'+
  '<div class="lyc-map"><div class="lyc-axis" aria-hidden="true"><span></span>'+
    Array.from('一二三四五六日',(d,i)=>'<span>'+(i%2?'':'周'+d)+'</span>').join('')+'</div>'+
   '<div class="lyc-scroll"><div class="lyc-months"></div><div class="lyc-heat"></div></div></div>'+
   '<div class="lyc-key" aria-live="polite"></div></div>'+
  '<div class="lyc-cal" hidden><div class="lyc-jump"><button type="button" data-lyc="now" aria-label="回到本月"></button>'+action('prev','上个月','chevron-left')+action('next','下个月','chevron-right')+'</div><div class="lyc-days"></div></div></section>'+
  '<button type="button" class="lyc-card lyc-launch" data-lyc="copilot"><span>'+icon('sparkles')+'Copilot'+icon('arrow-up-right')+'</span><small></small></button></div>';
 for(const n of el.querySelectorAll('[data-lyc-icon]')) setIcon(n,n.dataset.lycIcon);
 const byName=new Intl.Collator('zh-CN');
 const portal=$('.lyc-portal'), land=$('.lyc-land'), preview=$('.lyc-preview'), caption=$('.lyc-caption');
 const scroll=$('.lyc-scroll'), squares=$('.lyc-heat');
 const live=()=>!disposed&&!signal?.aborted;
 const visible=()=>live()&&!doc.hidden&&!el.hidden&&el.isConnected;
 function listen(emitter,event,handler) {
   if(!emitter?.on || !emitter?.offref)return;
   const ref=emitter.on(event,handler);
   cleanup.push(()=>emitter.offref(ref));
 }
 function closePreview() {
   selected=null;portal.classList.remove('lyc-inspecting');caption.hidden=preview.hidden=true;clearTimeout(previewTimeout);
   $('.lyc-node.is-selected')?.classList.remove('is-selected');
   highlight(null);
 }
 function showPreview(file,button) {
   clearTimeout(previewTimeout);
   if(!file||grab?.moved||selected===file)return;
   closePreview();
   selected=file;button.classList.add('is-selected');
   highlight(bodies[Number(button.dataset.node)]);
   const name=file.extension==='md'?file.basename:file.name;
   preview.querySelector('strong').textContent=name;
   preview.querySelector('span').textContent=file.path;
   preview.hidden=false;portal.classList.add('lyc-inspecting');
   // Keep the filename next to the stationary hovered dot, inside the card.
   caption.textContent=name;caption.hidden=false;
   const w=caption.offsetWidth,above=hot.y>50;
   caption.style.left='clamp(4px, calc('+hot.x+'% - '+w/2+'px), calc(100% - '+(w+4)+'px))';
   caption.style.top=hot.y+'%';
   caption.style.transform=above?'translateY(calc(-100% - 12px))':'translateY(12px)';
 }
 // Positions and velocities use the same normalized coordinates as the SVG.
 // An edge spring passes a drag to its neighbours. Only close pairs repel.
 let bodies=[], edges=[], wirePath, activePath, hot=null, grab=null, blockClick=null;
 let raf=0, last=0, phase=0, settling=0;
 const reduced=win.matchMedia('(prefers-reduced-motion: reduce)');
 let engaged=false;
 const moves=()=>settings.motion&&!reduced.matches&&(settings.alwaysLocal||engaged);
 const bound=(n,margin=5)=>Math.max(margin,Math.min(100-margin,n));
 function paint(){
   if(!bodies.length)return;
   for(const p of bodies){
     // Transform relative to the graph container without moving layout boxes.
     p.xy=p.x.toFixed(2)+' '+p.y.toFixed(2);
     p.button.style.transform='translate('+p.x.toFixed(3)+'cqw,'+p.y.toFixed(3)+'cqh) translate(-50%,-50%)';
   }
   let dim='',lit='';
   for(const [a,b] of edges){
     const d='M'+a.xy+'L'+b.xy;
     if(a===hot||b===hot)lit+=d;else dim+=d;
   }
   wirePath.setAttribute('d',dim);activePath.setAttribute('d',lit);
 }
 function highlight(p){if(hot!==p){hot=p;paint()}}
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
 // A high-refresh monitor can tick hundreds of times a second. Wake just
 // before the next decorative frame, and let a drag preempt that wait.
 let wake=0;
 function animate(){
   return visible()&&!switching&&!blurred&&bodies.length&&(grab?.moved||(!busy&&(moves()||settling>0)));
 }
 function stop(){
   if(raf)win.cancelAnimationFrame(raf);
   if(wake)clearTimeout(wake);
   wake=raf=last=0;
 }
 function run(){
   if(raf||!animate())return;
   if(wake){
     if(!grab?.moved)return;
     clearTimeout(wake);wake=0;
   }
   raf=win.requestAnimationFrame(tick);
 }
 function tick(now){
   raf=0;
   if(!animate()){last=0;return}
   const elapsed=last?Math.min(now-last,66):16;
   if(last&&elapsed<(grab?10:settling?30:45)){run();return}
   last=now;settling=Math.max(0,settling-elapsed);
   const steps=Math.ceil(elapsed/16.67);
   for(let i=0;i<steps;i++)step(elapsed*.06/steps);
   paint();
   if(grab||!animate())run();
   else wake=setTimeout(()=>{wake=0;run()},settling?20:38);
 }
 function setBusy(value){
   if(!live()||busy===value)return;
   busy=value;
   if(busy){
     if(el.hidden)engaged=false;
     if(!grab?.moved)stop();
     clearTimeout(dataTimeout);clearTimeout(graphTimeout);graphTimeout=0;
   }else if(visible()){
     run();
     if(graphDirty)queueGraph();
     if(dirty)queueLoad();
     else if(mode==='calendar'&&marksPending)calendar();
   }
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
 // Direct manipulation remains available even with decorative motion off.
 const engage=()=>{engaged=true;run()};
 const rest=()=>{engaged=false;if(!settings.alwaysLocal&&!grab&&!settling)stop()};
 watch(portal,'pointerenter',engage);
 watch(portal,'pointerleave',rest);
 watch(portal,'focusin',engage);
 watch(portal,'focusout',e=>{if(!portal.contains(e.relatedTarget))rest()});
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
   grab={p,id:e.pointerId,startX:e.clientX,startY:e.clientY,x:p.x,y:p.y,rect:land.getBoundingClientRect(),moved:false};
   b.setPointerCapture(e.pointerId);
 });
 watch(land,'pointermove',e=>{
   if(!grab||grab.id!==e.pointerId)return;
   const p=grab.p,dx=e.clientX-grab.startX,dy=e.clientY-grab.startY;
   if(!grab.moved){
     if(Math.hypot(dx,dy)<(e.pointerType==='touch'?7:3))return;
     grab.moved=true;closePreview();highlight(p);p.button.classList.add('is-dragging');
   }
   const rect=grab.rect;
   p.x=bound(grab.x+dx*100/Math.max(1,rect.width));
   p.y=bound(grab.y+dy*100/Math.max(1,rect.height),7);
   run();
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])watch(land,type,endDrag);
 watch(win,'blur',()=>{engaged=false;blurred=true;endDrag();closePreview();stop()});
 watch(win,'focus',()=>{blurred=false;run()});
 watch(doc,'visibilitychange',()=>{if(doc.hidden){endDrag();closePreview();stop()}else refresh()});
 watch(reduced,'change',run);
 function renderGraph() {
   if(!visible()||busy)return;
   if(!graphDirty){run();return}
   if(switching){
     switching=false;
     land.hidden=false;
     const state=$('.lyc-state');
     state.hidden=!state.textContent;
   }
   graphDirty=false;
   const path=active?.path, links=cache.resolvedLinks||{}, files=new Map();
   const present=path&&get(path);
   const backlinks=incoming(present?path:null,links);
   if(present) {
     for(const to of Object.keys(links[path]||{}))if(to!==path)files.set(to,get(to));
     for(const from of backlinks)files.set(from,get(from));
   }
   // Markdown first. Only direct neighbours are dots. No synthetic links.
   const all=[...files.values()].filter(f=>f?.extension).sort((a,b)=>
     Number(b.extension==='md')-Number(a.extension==='md')||
     Number(!!links[path]?.[b.path])-Number(!!links[path]?.[a.path])||
     Number(a.path.startsWith(folder))-Number(b.path.startsWith(folder))||
     (a.path.startsWith(folder)?b.path.localeCompare(a.path):byName.compare(a.path,b.path)));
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
   if(!main)header(null);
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
   // Each dot keeps its keyboard target when the active file changes.
   // Resize the pool only when the number of visible neighbours changes.
   if(!wirePath){
     land.innerHTML='<svg class="lyc-wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke"/><path class="lyc-active-edge" vector-effect="non-scaling-stroke"/></svg>';
     wirePath=$('.lyc-wires path');activePath=$('.lyc-active-edge');
   }
   for(let i=nodes.length;i<bodies.length;i++)bodies[i].button.remove();
   if(!nodes.length){wirePath.setAttribute('d','');activePath.setAttribute('d','')}
   bodies=nodes.map((f,i)=>{
     let b=bodies[i]?.button;
     if(!b){
       b=doc.createElement('button');
       b.type='button';b.dataset.node=String(i);b.className='lyc-node'+(i?'':' lyc-core');
       const text=doc.createElement('span');text.className='lyc-sr';
       b.appendChild(text);land.appendChild(b);
     }
     // Keep a single tooltip and a real accessible name.
     const label=(i?'关联文件 ':'当前文件 ')+f.path+'，拖动调整，双击或回车打开';
     if(b.firstChild.textContent!==label)b.firstChild.textContent=label;
     const [x,y]=positions[i];
     return {id:i,button:b,x,y,homeX:x,homeY:y,seed:i*2.39996+.42,vx:0,vy:0,degree:0};
   });
   edges=pairs.map(([i,j])=>{bodies[i].degree++;bodies[j].degree++;return [bodies[i],bodies[j]]});
   for(const p of bodies)p.k=.021/Math.pow(Math.max(1,p.degree),.68);
   last=0;settling=0;paint();run();
 }
 function readIndex(){days=lyraIndexDays(vault,folder)}
 // One floating label shared by the calendar and the full-year heatmap.
 // The button's hidden text is its accessible name. Neither Electron's
 // title popup nor Obsidian's aria-label popup competes with this label.
 const tray=$('.lyc-tray'),hint=doc.createElement('div');
 hint.className='lyc-hint';hint.hidden=true;hint.setAttribute('aria-hidden','true');
 tray.append(hint);
 const dismissHint=()=>{hint.hidden=true};
 function dayHint(e){
   const b=e.target.closest?.('button[data-day],button[data-week]');
   if(!b||e.pointerType==='touch'||(e.type==='focusin'&&!b.matches(':focus-visible')))return;
   const box=tray.getBoundingClientRect(),r=b.getBoundingClientRect();
   hint.textContent=b.querySelector('.lyc-sr').textContent;
   hint.hidden=false;
   const x=r.x-box.x+(r.width-hint.offsetWidth)/2,y=r.top-box.top-hint.offsetHeight-7;
   hint.style.left=Math.max(5,Math.min(x,tray.clientWidth-hint.offsetWidth-5))+'px';
   hint.style.top=(y>4?y:r.bottom-box.top+7)+'px';
 }
 for(const t of ['pointerover','focusin'])watch(tray,t,dayHint);
 for(const t of ['pointerout','focusout','pointerdown','click'])watch(tray,t,dismissHint);
 watch(tray,'keydown',e=>{if(e.key==='Escape')dismissHint()});
 watch(win,'blur',dismissHint);watch(scroll,'scroll',dismissHint);
 function dateCell(day,cls,content,title,style='',entry=false) {
   const exists=days.has(day);
   const attrs=entry?' tabindex="-1"'+(exists?'':' aria-disabled="true"'):'';
    return '<button type="button" class="'+cls+(exists?' lyc-has-note':'')+'" data-day="'+day+'"'+attrs+' style="'+style+'"><span class="lyc-sr">'+day+' · '+title+'</span>'+(entry?'':'<span aria-hidden="true">'+content+'</span>')+'</button>';
 }
 let calendarRev=0,calendarFocus=today,lastCalendarFile=null,marksPending=false;
 function calendar(){
   dismissHint();
   const grid=$('.lyc-days'),current=active?.path;
   const prev=grid.contains(doc.activeElement)?doc.activeElement.dataset.day:null;
   if(!calendarFocus.startsWith(month))calendarFocus=today.startsWith(month)?today:month+'-01';
   $('[data-lyc=now]').textContent=month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月';
   grid.classList.toggle('with-weeks',settings.showWeekNumbers);
   grid.innerHTML=lyraMonthMarkup(month,days,today,calendarFocus,current,settings.showWeekNumbers);
   if(prev)grid.querySelector('[data-day="'+prev+'"]')?.focus({preventScroll:true});
   const version=++calendarRev;
   marksPending=mode==='calendar';
   if(marksPending&&!busy&&visible()){
     const valid=()=>live()&&visible()&&!busy&&mode==='calendar'&&version===calendarRev;
     void lyraMonthDetails(plugin,grid,days,valid).then(()=>{if(valid())marksPending=false});
   }
 }
 watch($('.lyc-days'),'keydown',e=>{
   if(!e.target.dataset.day||e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
   if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(!e.repeat)openDay(e.target.dataset.day);return}
   const next=lyraMoveDate(e.target.dataset.day,e.key);
   if(!next||next<'1000-01-01'||next>'9999-12-31')return;
   e.preventDefault();e.stopPropagation();
   calendarFocus=next;
   if(!next.startsWith(month)){month=next.slice(0,7);calendar()}
   const b=$('.lyc-days [data-day="'+next+'"]');
   if(b){e.target.tabIndex=-1;b.tabIndex=0;b.focus()}
 });
 watch($('.lyc-days'),'contextmenu',e=>{
   const day=e.target.closest('button[data-day]')?.dataset.day;
   if(day)lyraDayMenu(app,e,days.get(day),()=>openDay(day));
 });
 function showYear(){
   const button=$('[data-lyc=year]');
   button.textContent=String(year);
   button.setAttribute('aria-label',year+' 年 · 回到今年');
   $('[data-lyc=prev-year]').disabled=year<=1000;
   $('[data-lyc=next-year]').disabled=year>=9999;
 }
 // Position only once per year. Category changes and file updates preserve
 // the visible weeks, even if the calendar or another view briefly takes over.
 function positionYear(){
   if(!stats||mode!=='track'||year===positionedYear||!scroll.clientWidth)return;
   const cell=squares.querySelector('.lyc-now');
   scroll.scrollLeft=cell?cell.offsetLeft+cell.offsetWidth-scroll.clientWidth*.8:0;
   positionedYear=year;
 }
 function cellValues(i,tone){
   const day=stats.dates[i],yes=!!stats.series[category][i],duration=stats.durations[category]?.[i];
   const detail=yes?'已打卡'+(duration!=null?' · '+duration+' 分钟':''):(days.has(day)?'无打卡记录':'暂无日记');
   const strength=duration==null?86:Math.min(100,47+Math.round(duration*.45));
   return {yes,detail:labels[category]+' · '+detail,fill:yes?'color-mix(in srgb,'+tone+' '+strength+'%,#212123)':''};
 }
 // Preserve scroll, keyboard focus and all unaffected cells on diary saves.
 function patchDay(day,result){
   const i=stats.dates.indexOf(day);
   if(i<0)return;
   const tone=lyraHeat(settings)[category],previous=cellValues(i,tone);
   for(const name of ['series','durations','seconds']){
     stats[name].forEach((values,k)=>{values[i]=result[name][k][0]});
   }
   stats.weights[i]=result.weights[0];
   const {yes,detail,fill}=cellValues(i,tone);
   if(previous.detail===detail&&previous.fill===fill)return;
   const cell=squares.children[i];
   if(!cell){heat();return}
   cell.querySelector('.lyc-sr').textContent=day+' · '+detail;
   cell.style.setProperty('--lyc-fill',fill);cellFills[i]=fill;
   if(previous.yes!==yes) $('.lyc-key b').textContent=String(stats.series[category].filter(Boolean).length);
 }
 function heat(){
   dismissHint();
   const track=$('.lyc-track'), key=$('.lyc-key'), months=$('.lyc-months');
   for(const b of track.querySelectorAll('button[data-category]'))b.setAttribute('aria-pressed',String(Number(b.dataset.category)===category));
   showYear();
   if(!stats){months.replaceChildren();squares.replaceChildren();key.textContent='读取活动记录…';return}
   const offset=(new Date(utc(stats.dates[0])).getUTCDay()+6)%7;
   const cols=Math.ceil((stats.dates.length+offset)/7), tone=lyraHeat(settings)[category];
   let monthLine='',count=0,grid='';
   // A category or colour change does not change the year's geometry.
   // Keep the same accessible buttons, scroll offset and focus.
   const reuse=squares.childElementCount===stats.dates.length&&
     squares.firstElementChild?.dataset.day===stats.dates[0];
   const focused=squares.contains(doc.activeElement);
   const target=squares.querySelector('[tabindex="0"]')?.dataset.day;
   const left=reuse?0:scroll.scrollLeft;
   for(const [i,day] of stats.dates.entries()){
     const slot=i+offset, col=Math.floor(slot/7)+1, row=(slot%7)+1;
     if(!reuse&&day.endsWith('-01'))monthLine+='<span style="grid-row:1;grid-column:'+col+' / span 3">'+Number(day.slice(5,7))+'月</span>';
     const {yes,detail,fill}=cellValues(i,tone);
     if(yes)count++;
     if(reuse){
       const b=squares.children[i],s=b.firstElementChild,label=day+' · '+detail;
       if(s.textContent!==label)s.textContent=label;
       if(cellFills[i]!==fill){b.style.setProperty('--lyc-fill',fill);cellFills[i]=fill}
       if(b.classList.contains('lyc-has-note')!==days.has(day)){
         b.classList.toggle('lyc-has-note',days.has(day));
         if(days.has(day))b.removeAttribute('aria-disabled');else b.setAttribute('aria-disabled','true');
       }
       b.classList.toggle('lyc-now',day===today);
       continue;
     }
     cellFills[i]=fill;
     grid+=dateCell(day,'lyc-cell'+(day===today?' lyc-now':''),'',detail,'grid-column:'+col+';grid-row:'+row+';'+(fill?'--lyc-fill:'+fill:''),true);
   }
   if(!reuse){
     scroll.style.setProperty('--lyc-weeks',String(cols));
     months.innerHTML=monthLine;squares.innerHTML=grid;
     const selected=(target&&squares.querySelector('[data-day="'+target+'"]'))||squares.querySelector('.lyc-now')||squares.firstElementChild;
     selected.tabIndex=0;
     if(focused)selected.focus({preventScroll:true});
     scroll.scrollLeft=left;
   }
   key.innerHTML='<span>全年　<b>'+count+'</b> 天有记录</span><i></i>未记录<i style="background:'+tone+'"></i>已打卡';
   positionYear();
 }
 function switchYear(next) {
   if(next===year){
     positionedYear=null;positionYear();return;
   }
   year=next;stats=null;positionedYear=null;
   dirty=true;invalidated++;
   heat();load();
 }
 // One tab stop for all days. Horizontal arrows move a week at a time.
 watch(squares,'focusin',e=>{
   const cell=e.target.closest('.lyc-cell');
   if(!cell||cell.tabIndex===0)return;
   const last=squares.querySelector('[tabindex="0"]');
   if(last)last.tabIndex=-1;
   cell.tabIndex=0;
 });
 watch(squares,'keydown',e=>{
   if(!stats||!e.target.dataset.day||e.ctrlKey||e.metaKey||e.altKey)return;
   const i=stats.dates.indexOf(e.target.dataset.day);
   const offset={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1,Home:-i,End:stats.dates.length-1-i}[e.key];
   if(!Number.isFinite(offset))return;
   e.preventDefault();
   squares.children[i+offset]?.focus();
 });
 function updateTabs(){
   const isTrack=mode==='track', expand=$('[data-lyc=expand]');
   $('.lyc-track').hidden=!isTrack;$('.lyc-cal').hidden=isTrack;
   for(const id of ['calendar','track'])$('[data-lyc='+id+']').setAttribute('aria-pressed',String(id===mode));
   $('.lyc-years').hidden=!isTrack;
   expand.setAttribute('aria-label',isTrack?'打开 Tracker':'展开日历');
   if(isTrack)positionYear();
   expand.hidden=isTrack&&!get(trackerPath);
 }
 async function load(){
   if(!dirty||reading||busy||!visible())return;
   reading=true;dirty=false;
   const version=invalidated,requested=year;
   const alive=()=>live()&&version===invalidated&&!busy&&visible();
   try {
     const full=indexDirty||!stats||editedDays.size>5;
     if(indexDirty){readIndex();calendar();updateTabs()}
     if(full){
       const result=await nexusStats(app,today,{year,cache:dayCache,alive,dayIndex:days});
       if(!alive()||!result){dirty=true;return}
       stats=result;indexDirty=false;heat();
     }else{
       let refreshMonth=false;
       for(const day of editedDays){
         if(mode==='calendar'&&day.startsWith(month))refreshMonth=true;
         if(!stats.dates.includes(day))continue;
         const result=await nexusStats(app,day,{days:1,cache:dayCache,alive,dayIndex:days});
         if(!alive()||!result){dirty=true;return}
         patchDay(day,result);
       }
       if(refreshMonth)calendar();
     }
     editedDays.clear();
   }catch{
     if(live()&&invalidated===version){
       indexDirty=true;$('.lyc-key').textContent='无法读取日记记录';
     }
   }finally{
     reading=false;
     if(dirty&&!busy&&visible()){
       if(requested!==year)load();else queueLoad();
     }
   }
 }
 function queueLoad(){
   clearTimeout(dataTimeout);
   if(!busy&&visible())dataTimeout=setTimeout(load,550);
 }
 function invalidate(file,oldPath,modified=false){
   const relevant=path=>{
     if(typeof path!=='string')return false;
     if(file?.children)return (path+'/').startsWith(folder)||folder.startsWith(path+'/');
     return path===trackerPath||path.startsWith(folder)&&/(?:^|\/)\d{4}-\d\d-\d\d\.md$/i.test(path);
   };
   if(!relevant(file?.path)&&!relevant(oldPath))return;
   const day=file?.path?.match(/(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/i)?.[1];
   if(modified&&!day)return;
   dayCache.delete(file?.path);dayCache.delete(oldPath);
   if(!modified)indexDirty=true;
   else if(days.get(day)===file.path)editedDays.add(day);
   else indexDirty=true;
   dirty=true;invalidated++;queueLoad();
 }
 function header(file){
   $('.lyc-launch small').textContent=file?'在 Copilot 中讨论「'+(file.basename||file.name)+'」':'打开 Copilot 对话';
 }
 function refresh(file){
   if(!live())return;
   if(file!==undefined){
     if(active!==file||activePathName!==file?.path){
       graphDirty=true;header(file);
       if(graphKey){
         // Release the old hover/drag target before Obsidian paints the
         // next note. Rapid tab changes only need the last graph.
         switching=true;endDrag();stop();closePreview();
         land.hidden=true;$('.lyc-state').hidden=true;
         queueGraph();
       }
     }
     active=file;activePathName=file?.path;
   }
   if(!visible())return;
   if(mode==='calendar'&&file!==undefined&&lastCalendarFile!==(file?.path||null)){
     lastCalendarFile=file?.path||null;
     const mark=$('.lyc-days .lcal-open');
     const target=file?.path&&days.get(file.basename)===file.path?file.basename:null;
     if((mark?.dataset.day||null)!==target){
       mark?.classList.remove('lcal-open');
       if(target){calendarFocus=target;month=target.slice(0,7);calendar()}
     }
   }
   const now=dayInShanghai();
   if(now!==today){
     if(month===today.slice(0,7))month=now.slice(0,7);
     if(year===Number(today.slice(0,4))&&year!==Number(now.slice(0,4))){
       year=Number(now.slice(0,4));stats=null;positionedYear=null;heat();
     }
     today=now;dirty=indexDirty=true;invalidated++;
   }
   if(!switching)renderGraph();
   else if(!busy&&!graphTimeout)queueGraph();
   positionYear();if(dirty)load();
 }
 function select(name){
   if(!live())return;
   if(name==='local'){
     $('.lyc-local').scrollIntoView?.({block:'nearest'});refresh();return;
   }
   mode=name==='calendar'?'calendar':'track';
   if(mode==='calendar'&&active?.path&&days.get(active.basename)===active.path&&lastCalendarFile!==active.path){
     lastCalendarFile=active.path;calendarFocus=active.basename;month=calendarFocus.slice(0,7);
   }
   updateTabs();refresh();
   if(mode==='calendar')calendar();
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
   else if(lyc==='expand'){if(mode==='track')open(get(trackerPath));else plugin.showCalendar(calendarFocus)}
   else if(b.dataset.week)plugin.showCalendar(b.dataset.week,true);
   else if(lyc==='track'||lyc==='calendar')select(lyc);
   else if(pick!==undefined){if(category!==Number(pick)){category=Number(pick);heat()}}
   else if(day){
     if(b.closest('.lyc-days'))openDay(day);
     else if(days.has(day))open(get(days.get(day)));
   }
   else if(lyc==='prev-year'||lyc==='next-year'||lyc==='year')switchYear(lyc==='year'?Number(today.slice(0,4)):year+(lyc==='prev-year'?-1:1));
   else if(lyc==='prev'||lyc==='next'||lyc==='now'){
     calendarFocus=lyc==='now'?today:lyraShiftMonth(calendarFocus,lyc==='prev'?-1:1);
     month=calendarFocus.slice(0,7);calendar();
   }
 },{signal:events.signal});
 el.addEventListener('keydown',e=>{if(e.key==='Escape')closePreview()},{signal:events.signal});
 function queueGraph(){
   graphDirty=true;
   clearTimeout(graphTimeout);
   graphTimeout=0;
   if(!busy&&visible())graphTimeout=setTimeout(()=>{graphTimeout=0;renderGraph()},switching?125:280)
 }
 for(const event of ['create','delete','rename'])listen(vault,event,(file,old)=>invalidate(file,old));
 listen(vault,'modify',file=>invalidate(file,null,true));
 const incoming=lyraNeighbors(cache,vault,listen,queueGraph);
 const dateTimer=setInterval(()=>{if(visible()&&today!==dayInShanghai())refresh()},60000);
 function destroy(){
   if(disposed)return;
   disposed=true;events.abort();endDrag();stop();clearInterval(dateTimer);
   clearTimeout(graphTimeout);clearTimeout(dataTimeout);clearTimeout(previewTimeout);
   for(const off of cleanup)off();
   signal?.removeEventListener('abort',destroy);
   el.replaceChildren();stats=null;nodes=[];
 }
 signal?.addEventListener('abort',destroy,{once:true});
 updateTabs();heat();refresh(workspace.getActiveFile?.()||null);
 return {refresh,select,destroy,repaint:heat,repaintCalendar:calendar,setBusy};
}
