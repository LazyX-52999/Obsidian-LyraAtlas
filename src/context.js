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
  '<div class="lyc-portal"><div class="lyc-reticle" aria-hidden="true"></div><div class="lyc-land"></div>'+
  '<span class="lyc-state"></span><button type="button" class="lyc-preview" data-lyc="preview" hidden><strong></strong><span></span></button></div></section>'+
  '<section class="lyc-card lyc-tray"><div class="lyc-tabs"><button type="button" data-lyc="track">'+icon('chart-no-axes-combined')+'Tracker</button>'+
  '<button type="button" data-lyc="calendar">'+icon('calendar-days')+'日历</button>'+action('expand','打开 Tracker','arrow-up-right')+'</div>'+
  '<div class="lyc-track"><div class="lyc-pick">'+labels.map((name,i)=>'<button type="button" data-category="'+i+'">'+name+'</button>').join('')+'</div>'+
  '<div class="lyc-map"><div class="lyc-months"></div><div class="lyc-heat"></div><div class="lyc-key" aria-live="polite"></div></div></div>'+
  '<div class="lyc-cal" hidden><div class="lyc-jump"><button type="button" data-lyc="now" title="回到本月"></button>'+action('prev','上个月','chevron-left')+action('next','下个月','chevron-right')+'</div><div class="lyc-days"></div></div></section>'+
  '<button type="button" class="lyc-card lyc-launch" data-lyc="copilot"><span>'+icon('sparkles')+'Copilot'+icon('arrow-up-right')+'</span><small></small></button></div>';
 for(const n of el.querySelectorAll('[data-lyc-icon]')) setIcon(n,n.dataset.lycIcon);
 const land=$('.lyc-land'), preview=$('.lyc-preview'), grid=$('.lyc-grid');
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
 }
 async function showPreview(file,button) {
   closePreview();const id=previewSeq;
   selected=file;button.classList.add('is-selected');
   preview.querySelector('strong').textContent=(file.basename||file.name)+' ↗';
   const text=preview.querySelector('span');
   text.textContent=file.path;
   // Keep the selected dot unobscured so the second click still lands on it.
   preview.style.top=parseFloat(button.style.top)>55?'5px':'auto';
   preview.style.bottom=parseFloat(button.style.top)>55?'auto':'5px';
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
   if(graphKey===key&&next.every((f,i)=>nodes[i]===f))return;
   graphKey=key;nodes=next;closePreview();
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
   const wires=pairs.map(([a,b])=>'M'+positions[a].join(' ')+'L'+positions[b].join(' ')).join('');
   land.innerHTML='<svg class="lyc-wires" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="'+wires+'"/></svg>';
   nodes.forEach((f,i)=>{
     const b=doc.createElement('button');
     b.type='button';b.dataset.node=String(i);b.className='lyc-node'+(i?'':' lyc-core');
     b.style.left=positions[i][0]+'%';b.style.top=positions[i][1]+'%';
     b.title=f.path+' · 单击预览，双击打开';b.setAttribute('aria-label',(i?'关联文件 ':'当前文件 ')+f.path);
     land.appendChild(b);
   });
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
   grid.classList.toggle('lyc-animated',!!settings.motion);
   grid.style.setProperty('--lyc-rotation',120/Math.max(.1,Number(settings.speed)||.6)+'s');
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
 $('.lyc-portal').addEventListener('mouseleave',()=>{previewTimeout=setTimeout(closePreview,750)},{signal:events.signal});
 $('.lyc-portal').addEventListener('mouseenter',()=>clearTimeout(previewTimeout),{signal:events.signal});
 function queueGraph(){clearTimeout(graphTimeout);graphTimeout=setTimeout(renderGraph,280)}
 for(const event of ['create','delete','modify','rename'])listen(vault,event,invalidate);
 listen(cache,'resolved',queueGraph);
 const dateTimer=setInterval(()=>{if(visible()&&today!==dayInShanghai())refresh()},60000);
 function destroy(){
   if(disposed)return;
   disposed=true;events.abort();clearInterval(dateTimer);
   clearTimeout(graphTimeout);clearTimeout(dataTimeout);clearTimeout(previewTimeout);
   for(const off of cleanup)off();
   signal?.removeEventListener('abort',destroy);
   el.replaceChildren();stats=null;days.clear();nodes=[];
 }
 signal?.addEventListener('abort',destroy,{once:true});
 updateTabs();heat();refresh(workspace.getActiveFile?.()||null);
 return {refresh,select,destroy};
}
