'use strict';
const {Plugin,Notice,setIcon,PluginSettingTab,Setting,Modal,normalizePath,moment}=require('obsidian');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const lyraCalendarDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
const dayInShanghai=()=>lyraCalendarDate.format(new Date());

// Link resolution can fire once per file plus a final event, including
// on ordinary edits. Watch only while the graph is mounted, and coalesce
// a burst into one bounded refresh of the latest link map.
function lyraWatchGraphLinks(cache,session){
 let timer=null;
 const refresh=()=>{
   if(timer!==null||!session.alive())return;
   timer=setTimeout(()=>{
     timer=null;
     if(session.alive())session.updateLinks()
   },320)
 };
 for(const event of ['resolve','resolved']){
   const ref=cache.on(event,refresh);
   session.dispose(()=>cache.offref(ref))
 }
 session.dispose(()=>{if(timer!==null)clearTimeout(timer)})
}

class NexusHome extends Plugin {
 onload(){
   this.dead=false;
   this.session=null;
   this.everShown=false;
   this.addRibbonIcon('waypoints','Lyra · 知识图谱',()=>this.toggle());
   this.addCommand({id:'toggle',name:'显示或关闭知识图谱首页',callback:()=>this.toggle()});
   this.addCommand({id:'refresh',name:'刷新图谱与学习记录',callback:()=>this.show(false)});
   this.addCommand({id:'replay',name:'重播首页开场',callback:()=>this.show(true)});
   this.app.workspace.onLayoutReady(()=>{if(!this.dead)this.ready()});
 }
 onunload(){this.dead=true;this.hide()}
 toggle(){if(this.session)this.hide();else this.show(false)}
 hide(){
   const old=this.session;
   if(!old)return;
   this.session=null;
   for(const fn of old.cleanups.reverse()){try{fn()}catch(err){console.warn('[Lyra] Cleanup failed',err)}}
   old.host.remove();this.desk?.scene(false);this.trackerNote?.queue();
   if(old.previous?.isConnected&&old.previous.focus)old.previous.focus({preventScroll:true});
 }
 async show(animate,target){
   if(this.dead)return;
   this.hide();this.everShown=true;
   const app=this.app,doc=app.workspace.containerEl?.ownerDocument||document;
   const host=doc.createElement('div');
   host.id='lazyx-nexus-host';
   const s={host,previous:doc.activeElement,cleanups:[],dispose:fn=>s.cleanups.push(fn),alive:()=>this.session===s&&!this.dead};
   this.session=s;this.desk?.scene(true);
   try{
     const shadow=host.attachShadow({mode:'open'});
     host.style.cssText='position:fixed;inset:0;display:block;z-index:var(--layer-popover,30);background:#0b0b0d;isolation:isolate;-webkit-app-region:no-drag;';
     // Leave the window controls and native tab strip available.
     const inset=()=>{
        const bar=this.desk?.head||doc.querySelector('.workspace-split.mod-root .workspace-tab-header-container');
        const rect=bar?.getBoundingClientRect();
        const top=rect&&rect.bottom>0&&rect.bottom<=150?rect.bottom:doc.body.classList.contains('is-fullscreen')?0:36;
        host.style.top=Math.round(top)+'px'
     };
     inset();doc.defaultView.addEventListener('resize',inset);
     s.dispose(()=>doc.defaultView.removeEventListener('resize',inset));
     shadow.innerHTML=NEXUS_TEMPLATE;
     const root=shadow.querySelector('#lazyx-nexus');
     root.toggleAttribute('data-desk',!!this.desk);root.style.setProperty('--lyra-accent',this.options.accent);
     root.tabIndex=-1;root.querySelector('.vault').textContent=app.vault.getName();
     doc.body.appendChild(host);root.focus({preventScroll:true});
     const outside=e=>{if(s.alive()&&!e.composedPath().includes(host)&&e.target.closest?.('.workspace-tab-header'))this.hide()};
     doc.addEventListener('pointerdown',outside,true);s.dispose(()=>doc.removeEventListener('pointerdown',outside,true));
     const today=dayInShanghai();
     const stats=await nexusStats(app,today,{days:18,pathsOnly:true});
     if(!s.alive())return;
     mountNexus(this,s,root,stats,animate,today);
     lyraWatchGraphLinks(app.metadataCache,s);
     if(target)s.locate(target);
   }catch(e){
      if(!s.alive())return;
      this.hide();console.error('[Lyra] Home initialization failed',e);
      new Notice('Lyra 暂时无法打开。你的 Obsidian 工作区仍可正常使用。');
   }
 }
 async open(file,s){
   if(!s.alive())return;
   if(!file||this.app.vault.getAbstractFileByPath(file.path)!==file){
     new Notice('文件已移动或删除，请刷新 Lyra。');return
   }
   if(s.busy)return;
   s.busy=true;
   try{
     const leaf=this.app.workspace.getLeaf('tab');
     await leaf.openFile(file,{active:true});
     if(s.alive())this.hide()
   }catch(e){
     new Notice('Obsidian 无法在新标签中打开这个文件。');
     console.warn('[Lyra] openFile failed',e)
   }finally{s.busy=false}
 }
 async reveal(type,s){
   if(!s.alive())return;
   const leaf=this.app.workspace.getLeavesOfType(type)[0];
   if(!leaf){new Notice(type==='file-explorer'?'请先启用 Obsidian 文件列表。':'没有找到 Copilot 对话窗格，请在原工作区先打开 Copilot。');return}
   try{
     this.hide();
     if(this.desk)await this.desk.openNative(type);else await this.app.workspace.revealLeaf(leaf)
   }catch{new Notice('无法显示该窗格，请从原工作区打开。')}
 }
}



// Read the daily notes that drive Calendar/Tracker.md, without evaluating
// its DataviewJS or storing a second copy of the data.
async function nexusStats(app, today, {year,cache,alive=()=>true,days=84,pathsOnly=false,dayIndex}={}) {
  const vault = app.vault;
  const folder = lyraDaily(app).folder;
  const keys = ['java', 'algorithm', 'words', 'workout'];
  const fields = new Set([...keys, 'weight', 'javatime', 'algorithmtime']);
  const end = Date.parse(today + 'T00:00:00Z');
  if (!Number.isFinite(end)) throw new TypeError('Expected a YYYY-MM-DD date');
  const first = year ? Date.UTC(year,0,1) : end-(days-1)*86400000;
  const count = year ? (Date.UTC(year+1,0,1)-first)/86400000 : days;
  const dates = Array.from({length: count}, (_,i)=>new Date(first+i*86400000).toISOString().slice(0,10));
  const find = path => vault.getAbstractFileByPath(path);
  const tracker = find('Calendar/Tracker.md');
  const result = {
    categories: ['Java', '算法', '英语', '健身'],
    units: ['次', '次', '次', '次'],
    series: keys.map(() => dates.map(() => 0)),
    durations: [dates.map(() => null), dates.map(() => null)],
    weights: dates.map(() => null), seconds: [dates.map(()=>null),dates.map(()=>null)],
    dates, minutes: null, tasks: [], dailyPath: null, diary:null,
    trackerPath: tracker?.extension === 'md' ? tracker.path : null
  };
  if(pathsOnly){
    result.dailyPath=lyraFindDay(vault,folder,today)?.path||null;
    return result;
  }
  // A check-in and a duration are distinct. Missing time must never turn
  // into an invented minute or a zero-minute study day.
  function marked(value) {
    const text = String(value ?? '').trim();
    return text !== '' && !/^(?:false|no|off|否|未完成|❌|0+(?:\.0+)?)$/i.test(text);
  }
  function seconds(value) {
    if (typeof value === 'number')
      return Number.isFinite(value) && value >= 0 ? value * 3600 : null;
    const s = String(value ?? '').trim();
    const hhmmss = /^(\d+)([.:])(\d{2})(?:\2(\d{2}))?$/.exec(s);
    if (hhmmss) {
      const h = +hhmmss[1], m = +hhmmss[3], sec = +(hhmmss[4] || 0);
      return Number.isFinite(h) && m < 60 && sec < 60 ? h*3600 + m*60 + sec : null;
    }
    return /^\d+(?:\.\d+)?$/.test(s) && Number.isFinite(+s) ? +s * 3600 : null;
  }
  function parse(file, source) {
    const data = Object.create(null);
    const frontmatter = app.metadataCache?.getFileCache?.(file)?.frontmatter;
    for (const [field, value] of Object.entries(frontmatter || {})) {
      const key = field.toLowerCase();
      if (fields.has(key)) data[key] = value;
    }
    const body = source.replace(/^\uFEFF/, '').replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')
      .replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, '');
    let fence = null;
    for (const line of body.split(/\r?\n/)) {
      const content = line.replace(/^(?:[ \t]*>[ \t]?)+/, '');
      const delimiter = /^[ \t]*(\x60{3,}|~{3,})(.*)$/.exec(content);
      if (fence) {
        if (delimiter && delimiter[1].startsWith(fence) && !delimiter[2].trim()) fence = null;
        continue;
      }
      if (delimiter) { fence = delimiter[1]; continue; }
      if (!content.includes('::')) continue;
      const clean = content.replace(/\x60[^\x60]*\x60/g, '');
      for (const m of clean.matchAll(/(?:\[|\(|^\s*(?:[-+*]\s*)?)([a-z]+)\s*::\s*([^\])]*)(?:[\])]|$)/ig)) {
        const key = m[1].toLowerCase();
        if (fields.has(key)) data[key] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
      }
    }
    return data;
  }
  // Prefer the canonical path and support year/month subfolders too.
  // The side panel already indexed nested dates for its calendar.
  const files = dates.map(day => {
    if (!dayIndex) return find(folder + day + '.md');
    const path = dayIndex.get(day);
    return path ? find(path) : null;
  });
  if (!dayIndex && files.some(f => !f) && typeof vault.getMarkdownFiles === 'function') {
    const byDate = new Map(dates.map((day,i) => [day,i]));
    for (const file of vault.getMarkdownFiles()) {
      if (!file.path.startsWith(folder)) continue;
      const i = byDate.get(file.basename);
      if (i !== undefined && !files[i]) files[i] = file;
    }
  }
  async function read(i) {
    const file = files[i];
    if (!file || file.extension !== 'md') return;
    const isToday = dates[i] === today;
    if (isToday) result.dailyPath = file.path;
    const entry = cache?.get(file.path);
    let data;
    if (!isToday && entry && entry.file===file && entry.mtime===file.stat.mtime && entry.size===file.stat.size) {
      data = entry.data;
    } else {
      const {mtime,size}=file.stat;
      let source;
      try {
        source = isToday ? lyraTodayEditor(app,file)?.getValue() : null;
        if(source==null)source=await vault.cachedRead(file);
      }
      catch { return; } // A note may disappear while the index is refreshing.
      if(!alive())return;
      if(isToday){
        result.diary=lyraParseToday(source,file);
        result.tasks=result.diary.tasks;
      }
      data = parse(file,source);
      if (cache && mtime===file.stat.mtime && size===file.stat.size)
        cache.set(file.path,{file,mtime,size,data});
    }
    keys.forEach((key,j) => { result.series[j][i] = marked(data[key]) ? 1 : 0; });
    const weight = Number(data.weight);
    if (Number.isFinite(weight) && weight > 0) result.weights[i] = weight;
    let total = null;
    for (let j=0; j<2; j++) {
      if (!result.series[j][i]) continue;
      const sec = seconds(data[keys[j] + 'time']);
      if (sec === null) continue;
      result.seconds[j][i] = sec;
      result.durations[j][i] = Math.round(sec / 60);
      total = (total ?? 0) + sec;
    }
    if (isToday && total !== null) result.minutes = Math.round(total / 60);
  }
  let cursor = 0;
  await Promise.all(Array.from({length: 6}, async () => {
    while (cursor < files.length && alive()) await read(cursor++);
  }));
  return alive()?result:null;
}

// Keep only the ten newest Markdown files, without sorting the full vault
// on every save. Tied timestamps retain the order supplied by the vault.
function lyraRecentFiles(files){
 const top=[];
 for(const file of files){
   if(file.extension.toLowerCase()!=='md')continue;
   let i=top.length;
   while(i>0&&file.stat.mtime>top[i-1].stat.mtime)i--;
   if(i===10)continue;
   top.splice(i,0,file);
   if(top.length>10)top.pop()
 }
 return top
}
const NEXUS_TEMPLATE=/*GRAPH_TEMPLATE*/;
// Match in original order within each rank. Keep at most one page per
// rank instead of sorting every hit and normalizing paths on each comparison.
function lyraSearchPage(sources,term,limit=100){
 const ranks=[[],[],[],[]];
 for(const source of sources)for(const n of source){
   const name=n.name.toLowerCase();
   const rank=name===term?0:name.startsWith(term)?1:name.includes(term)?2:
     (n.path||n.dir||'').toLowerCase().includes(term)?3:-1;
   if(rank>=0&&ranks[rank].length<limit)ranks[rank].push(n);
   if(ranks[0].length===limit)return ranks[0]
 }
 return ranks.flat().slice(0,limit)
}
function mountNexus(plugin,session,root,stats,animate,today){
const app=plugin.app,document=root.ownerDocument,window=document.defaultView,$=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)];
const listeners=new window.AbortController();session.dispose(()=>listeners.abort());
const shell=$('.shell'),map=$('.map'),canvas=$('#nxSpace'),mainContext=canvas.getContext('2d',{alpha:false}),labels=$('.labels'),bubble=$('.bubble'),panel=$('.panel'),input=$('#nxQuery'),results=$('#nxResults');
let ctx=mainContext;
const pi=Math.PI,tau=pi*2,{cos,sin,sqrt,pow,abs,hypot}=Math;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),mix=(a,b,t)=>a+(b-a)*t,dist=(a,b)=>hypot(a.x-b.x,a.y-b.y);
let seed=912358;
function rnd(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const dateTime=()=>fmt.format(new Date()).replace(',','').split(' ');
const dayAt=i=>new Date(Date.parse(today+'T00:00:00Z')+i*86400000).toISOString().slice(0,10);
function clock(){
 let [date,time]=dateTime();
 if(!plugin.desk||window.innerWidth<1041)$('#nxTime').textContent=time;
 const dateNode=$('#nxDate');
 if(dateNode.dataset.day!==date){
   dateNode.dataset.day=date;
   dateNode.textContent=date.replaceAll('-','.')+'  星期'+'日一二三四五六'[new Date(date).getUTCDay()];
 }
}
clock();const timer=setInterval(()=>{if(!root.isConnected){clearInterval(timer);return}if(document.hidden)return;clock();if(stats.diary?.running)updateStudy();if(dayInShanghai()!==today&&!writing)plugin.show(false)},1000);
session.dispose(()=>clearInterval(timer));
const icon=(name,alt='◇')=>'<span class="ico"><i aria-hidden="true" data-lucide="'+name+'" data-alt="'+alt+'"></i></span>';
const tool=(id,label,name,alt)=>'<button data-do="'+id+'" class="round" title="'+label+'">'+icon(name,alt)+'</button>';
function uiIcons(){for(const node of all('i[data-lucide]')){const name=node.dataset.lucide;node.removeAttribute('data-lucide');try{setIcon(node,name)}catch{}const svg=node.querySelector('svg');if(svg){svg.classList.add('lucide');node.removeAttribute('data-alt')}else if(!node.closest('.ico'))node.textContent=node.dataset.alt||'◇'}for(const b of all('[data-tooltip]'))b.title=b.dataset.tooltip}
const notify=text=>$('.screenReader').textContent=text;
// Use the actual first path component, preserving case, punctuation and nesting.
// A loose file at the root belongs to the vault, not to an inferred subject.
const groups=[],folders=new Map(),notes=[],links=[],files=[],byPath=new Map(),byId=new Map();
const order=new Intl.Collator('zh-CN',{numeric:true}),rootOf=path=>path.includes('/')?path.slice(0,path.indexOf('/')):'';
function folder(dir){
 let g=folders.get(dir);
 if(g)return g;
 g={type:'group',dir,name:dir||app.vault.getName(),notes:[],files:[],adj:[],phase:rnd()*tau,size:3};
 folders.set(dir,g);groups.push(g);return g
}
const indexed=app.vault.getFiles().slice().sort((a,b)=>order.compare(a.path,b.path));
for(const f of app.vault.getRoot?.().children||[])if(Array.isArray(f.children))folder(f.name);
const journal=lyraDaily(app).folder;
for(const file of indexed){
 const g=folder(rootOf(file.path)),isNote=file.extension.toLowerCase()==='md',id=byId.size;
 const n={id,type:isNote?'note':'file',file,get path(){return file.path},g,get name(){return isNote?file.basename:file.name},adj:[],phase:rnd()*tau,size:1.2+rnd()*1.35,
          day:isNote&&file.path.startsWith(journal)&&/^\d{4}-\d{2}-\d{2}$/.test(file.basename)?file.basename:null};
 byPath.set(file.path,n);byId.set(id,n);
 if(isNote){g.notes.push(n);notes.push(n)}
 else{g.files.push(n);files.push(n);n.parent=g;n.color='#d0d1d6'}
}
groups.sort((a,b)=>order.compare(a.name,b.name));
const tracker=byPath.get(stats.trackerPath),nowNote=byPath.get(stats.dailyPath)||byPath.get(journal+today+'.md')||notes.find(n=>n.day===today);
const cal=nowNote?.g||folders.get(rootOf(journal))||notes.find(n=>n.day)?.g||tracker?.g||null;
const months=[...new Set((cal?.notes||[]).filter(n=>n.day).map(n=>n.day.slice(0,7)))].sort().reverse();
const monthIndex=new Map(months.map((m,i)=>[m,i]));
const overviewLimit=Math.max(8,Math.min(100,Math.ceil(550/Math.max(1,groups.length))));
const golden=pi*(3-sqrt(5));
for(const [i,g] of groups.entries()){
 g.i=i;
 // Downsample only the far view. On entering a folder every descendant
 // receives its own point. Keeping the layouts separate prevents overdraw.
 g.overview=g===cal?(nowNote?[nowNote]:[]):g.notes.slice(0,overviewLimit);
 const others=g===cal&&months.length?g.notes.reduce((count,n)=>count+!n.day,0):g.notes.length;
 const inner=others?Math.min(.139,.035+.009*sqrt(others)):0;
 let spare=0;
 for(const [j,n] of g.notes.entries()){
   n.j=j;
   const a=j*golden+i*.82,r=.35+.65*sqrt((j+1)/Math.max(1,g.overview.length));
   n.dx=cos(a)*r*(.13+.082*rnd());n.dy=sin(a)*r*(.19+.13*rnd());n.dz=(rnd()-.5)*.33;
   if(n===nowNote){n.dx=-.126;n.dy=.19;n.dz=.03}
   if(g===cal&&n.day){
     const d=new Date(n.day+'T00:00:00Z'),ring=monthIndex.get(n.day.slice(0,7));
     const angle=(d.getUTCDate()-1)*tau/new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()-pi/2;
     const radius=inner+(.37-inner)*sqrt((ring+.58)/(months.length-.42));
     n.detail={x:radius*cos(angle),y:radius*sin(angle),z:.045*cos(2*angle+ring)};
   }else{
     const index=spare++,angle=index*golden+.5;
     const radius=(g===cal&&months.length?inner*.84:.274)*sqrt((index+.48)/Math.max(1,others));
     n.detail={x:radius*cos(angle),y:radius*sin(angle),z:.064*sin(3.1*angle)};
   }
 }
 for(const [j,n] of g.files.entries()){
   n.j=j;
   const a=j*golden,r=sqrt((j+.5)/g.files.length);
   n.dx=.18*cos(a)*r;n.dy=.28*sin(a)*r;n.dz=.05*cos(2*a);
   const radius=g.notes.length?.285+.037*r:.274*r;
   n.detail={x:cos(a)*radius,y:sin(a)*radius,z:n.dz}
 }
}
let anchorsDirty=true,indexedLinks=false;
function reindex(){
 anchorsDirty=true;indexedLinks=false;
 links.length=0;
 byPath.clear();
 for(const n of byId.values()){n.adj.length=0;byPath.set(n.path,n)}
 const pairs=new Set();
 for(const [path,targets] of Object.entries(app.metadataCache.resolvedLinks||{})){
   const a=byPath.get(path);if(!a)continue;
   for(const dest of Object.keys(targets||{})){
     const b=byPath.get(dest);if(!b||a===b)continue;
     const key=a.id<b.id?a.id+':'+b.id:b.id+':'+a.id;if(pairs.has(key))continue;
     pairs.add(key);a.adj.push(b);b.adj.push(a);links.push({a,b})
   }
 }
 const counts=all('.meta b');
 counts[0].textContent=String(notes.length);counts[1].textContent=String(links.length);
 counts[1].parentElement.title='已解析的文件关联，每对文件仅计一次，含附件。背景细网不计入关联。'
}
reindex();
function age(f){
 const ms=Math.max(0,Date.now()-f.stat.mtime),mins=Math.floor(ms/60000);
 if(mins<1)return '刚刚';
 if(mins<60)return mins+' 分钟前';
 if(mins<1440)return Math.floor(mins/60)+' 小时前';
 if(mins<10080)return Math.floor(mins/1440)+' 天前';
 return new Date(f.stat.mtime).toLocaleDateString('zh-CN',{month:'short',day:'numeric'})
}
let recent=[],recentKey='',recentTimer=0;
function refreshRecent(){
 const latest=lyraRecentFiles(app.vault.getMarkdownFiles?.()??indexed);
 const key=JSON.stringify(latest.map(f=>[f.path,f.stat.mtime]));
 if(key===recentKey&&latest.every((f,i)=>f===recent[i]?.file))return;
 recentKey=key;
 recent=latest.map((file,i)=>{
   const node=byPath.get(file.path);
   if(node?.file===file)return node;
   // A file created after the graph was indexed gets a temporary row.
   // Rebuild the graph only if that row is actually selected.
   return {id:-1-i,type:'note',file,path:file.path,name:file.basename,g:{name:rootOf(file.path)||app.vault.getName()}}
 });
 $('.dock .recent').innerHTML=recent.slice(0,3).map(n=>'<button data-note="'+n.id+'" title="'+esc(n.path)+'">'+icon('file-text','▤')+'<span class="cut">'+esc(n.name)+'</span><time>'+age(n.file)+'</time></button>').join('')||'<span class="dim">尚无笔记</span>';
 if(panelMode==='recent')recentPanel();
 else uiIcons();
 if(!results.hidden&&!queryTerm)search()
}
function queueRecent(file,old){
 if(recentTimer||!(file?.extension?.toLowerCase()==='md'||typeof old==='string'&&/\.md$/i.test(old)))return;
 recentTimer=setTimeout(()=>{recentTimer=0;if(session.alive())refreshRecent()},180)
}
const categories=stats.categories;
const tones=lyraHeat(plugin.options);
let trackType=0,trackYear=Number(today.slice(0,4)),annual=null,yearRequest=0,weekOffset=null,trackDay=today;
let writing=false,readVersion=0,pendingRead=0;
function updateStudy(){
 const duration=stats.diary?lyraStudySeconds(stats.diary):null;
 const node=$('.summary .study-time');
 if(node)node.textContent=duration==null?'—':lyraDuration(duration);
}
function updateSummary(){
 const tasks=stats.tasks,count=tasks.filter(t=>t.done).length,p=tasks.length?count/tasks.length:0;
 $('.summary').innerHTML='<button class="donut" data-do="tasks" aria-label="今日任务已完成 '+count+' 项"><svg viewBox="0 0 72 72" aria-hidden="true"><defs><linearGradient id="nx-meter"><stop stop-color="#8a8b90"/><stop offset="1" stop-color="#b9babf"/></linearGradient></defs><circle cx="36" cy="36" r="30" stroke="#1c1c1e" fill="none" stroke-width="5"/><circle cx="36" cy="36" r="30" stroke="url(#nx-meter)" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="'+(60*pi*p)+' 200" transform="rotate(-90 36 36)"/></svg><span>'+(tasks.length?Math.round(100*p)+'%':'—')+'</span></button><div class="twoStats"><span>学习时长</span><b class="study-time"></b><span>任务完成</span><b>'+count+'<small> / '+tasks.length+'</small></b></div>';
}
function dock(){
 const {series,dates}=stats;
 const len=root.clientWidth<430?10:root.clientWidth<800?14:18;
 $('.micro').innerHTML=series.map((s,k)=>'<span>'+categories[k]+'</span><span class="strip" style="grid-template-columns:repeat('+len+',1fr)">'+s.slice(-len).map((v,i)=>'<span class="cell" data-category="'+k+'" title="'+dates[dates.length-len+i]+' · '+categories[k]+' '+lyraDayDetail(stats,k,dates.length-len+i)+'" style="--cell:'+lyraCellColor(stats,k,dates.length-len+i,tones[k])+'"></span>').join('')+'</span>').join('');
 updateSummary();updateStudy();uiIcons();
}

const reduce=!plugin.options.motion;
let play=!reduce,attachments=false,selected=null,sector=null,panelMode='',hover=null,dirty=true;
let W=0,H=0,dpr=1,mobile=false,base=null,bg=null,phase=0,intro=reduce||!animate?1:0;
const neutral=()=>({x:0,y:0,z:0,scale:1,yaw:0,pitch:0,roll:0,panX:0,panY:0});
let cam=neutral(),goal={...cam},pauseUntil=0;
const INTRO_SECONDS=6.4,skipBtn=$('.skip'),header=$('.top'),footer=$('.dock'),dockUnits=all('.dock .unit');
const ramp=(a,b,t)=>{const x=clamp((t-a)/(b-a),0,1);return x*x*(3-2*x)};
let padTop=0,padBottom=0,travel=0,velocity=0,shot=null,elapsed=0,topShade,bottomShade;
let introWasVisible=false,skyAngle=0;
function chromeAt(t){
 const css=shell.style;
 const show=(k,a,b)=>css.setProperty('--entry-'+k,String(ramp(a,b,t)));
 show('head',.696,.868);show('stats',.785,.94);show('tools',.755,.918);
 show('dock',.747,.932);show('hint',.91,1);
 for(let i=0;i<dockUnits.length;i++)dockUnits[i].style.setProperty('--entry-unit',ramp(.767+.036*i,.92+.036*i,t));
 skipBtn.style.setProperty('--progress',String(44*(1-t)));
 css.setProperty('--skip-lit',1-ramp(.69,.8,t));
 skipBtn.hidden=t>=.8;
 const opening=t<.81;
 shell.classList.toggle('opening',t<1);
 shell.classList.toggle('entering',opening);
 if(introWasVisible!==opening){
    for(const el of [header,footer,$('.rail.left'),$('.rail.right'),$('.corner'),$('.labels')])el.inert=opening;
    introWasVisible=opening
 }
}
const tuning={glow:1,density:1,motion:plugin.options.speed/.6*.55,showDock:true,locate:2.8};
const globalView=()=>({zone:null,note:null,detail:0,focus:0,spread:0});
let view=globalView(),journey=null,settling=null;
const ease=(a,b,t)=>.5-.5*cos(pi*clamp((t-a)/(b-a),0,1));
let labelsOn=true;
const shade=(color,a)=>color+Math.round(255*clamp(a,0,1)).toString(16).padStart(2,'0');
const coreObj={x:0,y:0,z:.105};
const systems=[coreObj,...groups],colors=['#cacbd0','#c7c8cd','#d4d5da','#cfd0d5','#d4d5da','#dedfe4','#d2d3d8'];
// Distribute names around the same filaments with an inner spiral for crowded vaults.
for(const g of groups){
 const count=groups.length,outer=count>14?Math.ceil(count*.6):count;
 const a=g.i<outer?pi+.11+tau*g.i/outer:golden*(g.i-outer)+.24;
 const scale=g.i<outer?1:.68*sqrt((g.i-outer+.63)/(count-outer));
 g.x=.735*cos(a)*scale;g.y=.55*sin(a)*scale;g.z=.144*sin(1.4*a+1.19);
 g.color=colors[g.i%colors.length];
 for(const n of g.notes)n.color=g.color
}
const haloAnchors=groups.filter(g=>g.i===Math.floor(groups.length*.28)||g.i===Math.floor(groups.length*.86));
const mesh=[],threads=[],ribbons=[];
function gauss(){return (rnd()+rnd()+rnd()+rnd()-2)*1.73}
const routes=[
 [[.11,-.01,.13],[.017,.005,.072],[-.21,.036,.06],[-.33,-.106,.035],[-.228,-.326,-.046],[.005,-.472,-.104],[.27,-.51,-.197],[.53,-.44,-.182],[.737,-.246,-.083],[.847,.007,.068],[.804,.243,.156],[.626,.455,.18]],
 [[-.05,-.034,.082],[.109,-.075,.024],[.252,.057,.081],[.21,.254,.165],[.006,.373,.226],[-.293,.403,.201],[-.535,.329,.116],[-.713,.128,.075],[-.76,-.084,.014],[-.651,-.37,-.137],[-.393,-.566,-.211],[-.112,-.686,-.298],[.168,-.715,-.293],[.373,-.674,-.26]],
 [[-.662,.164,.014],[-.52,.433,.169],[-.236,.586,.257],[.033,.552,.194],[.221,.383,.125],[.284,.171,.046],[.195,.008,-.017],[.04,-.02,.078]],
 [[.027,.025,.104],[-.145,-.07,.117],[-.152,-.246,.084],[.021,-.366,.026],[.29,-.41,-.035],[.542,-.326,.028],[.696,-.158,.074],[.738,.106,.16]]
];
function ribbonAt(k,t){
 const v=routes[k],s=clamp(t,0,.999999)*(v.length-1),j=Math.floor(s),u=s-j;
 const a=v[Math.max(0,j-1)],b=v[j],c=v[j+1],d=v[Math.min(v.length-1,j+2)];
 return b.map((x,i)=>x+.5*u*(c[i]-a[i]+u*(2*a[i]-5*x+4*c[i]-d[i]+u*(3*x-a[i]-3*c[i]+d[i]))))
}
function fillMesh(){
 const counts=[229,263,100,89];
 for(let k=0;k<routes.length;k++){
   const group=[];
   for(let i=0;i<counts[k];i++){
     const t=(i+.94*rnd())/counts[k],a=ribbonAt(k,t);
     const width=(.029+.022*pow(sin(9*t+k),2)+.011*pow(sin(22*t+.7),2))*(k<2?1:.64);
     const x=a[0]+gauss()*width*.77,y=a[1]+gauss()*width*1.27,z=a[2]+gauss()*width*1.24;
     let first=coreObj,second=coreObj,low=Infinity,next=Infinity;
     for(const g of systems){
       const d=(x-g.x)**2+((y-g.y)*.69)**2+(z-g.z)**2;
       if(d<low){next=low;second=first;low=d;first=g}
       else if(d<next){next=d;second=g}
     }
     const w=Number.isFinite(next)?sqrt(next)/(sqrt(low)+sqrt(next)||1):1;
     const n={x,y,z,i:mesh.length,k,t,owner:first,second,w,
       type:'mesh',color:'#cacbd0',adj:[],size:.42+pow(rnd(),3)*.97,seed:rnd(),phase:rnd()*tau};
     mesh.push(n);group.push(n)
   }
   ribbons.push(group)
 }
 for(const band of ribbons)for(let i=0;i<band.length;i++){
   const n=band[i],end=Math.min(i+13,band.length);
   for(let j=i+1;j<end;j++){
     const o=band[j],d=hypot((n.x-o.x)*1.27,(n.y-o.y)*.75,(n.z-o.z)*.68);
     if(j!==i+1&&(d>.238||rnd()>.65-.024*(j-i)))continue;
     const alpha=(.061+.262*rnd())*clamp(1.22-d*3,.26,1);
     threads.push({a:n,b:o,alpha});n.adj.push(o);o.adj.push(n)
   }
 }
 for(let i=0;i<3;i++){
   const k=i===0?0:1;
   for(const v of ribbons[i+1]){
    if(rnd()>.33)continue;
    const candidates=ribbons[k].filter(n=>hypot(n.x-v.x,n.y-v.y,n.z-v.z)<.117);
    if(candidates.length)threads.push({a:v,b:candidates[Math.floor(candidates.length*rnd())],alpha:.127})
   }
 }
}
fillMesh();
// A wave travels along each strand. Its timing belongs to the 3D points,
// so the direction of the light stays consistent as the camera banks.
coreObj.born=-.035;
for(const m of mesh){
  m.path=m.k===2?1-m.t:m.t;
  m.front=[-.202,-.086,.058,.176][m.k]+[.855,.746,.58,.50][m.k]*m.path;
  m.born=m.front+.05*(m.seed-.5);
}
for(const g of groups){
 g.born=.246+.275*((g.i*.61803+.32)%1);
 g.notes.forEach((n,j)=>n.born=g.born-.053+.197*((j*.618+g.i*.29)%1));
 for(const n of g.files)n.born=g.born+.05;
 if(g===cal)continue;
 const band=mesh.filter(m=>m.owner===g&&hypot(m.x-g.x,.69*(m.y-g.y))<.235);
 g.overview.forEach((n,j)=>{
   const m=band[Math.floor(((j*.61803398+.091)%1)*band.length)];
   if(!m)return;
   n.dx=n.dx*.64+.59*(m.x-g.x);n.dy=n.dy*.69+.64*(m.y-g.y);n.dz=n.dz*.49+.54*(m.z-g.z)
 });
 const origin={dx:0,dy:0},local=[origin,...g.overview];
 for(let i=0;i<6;i++)for(let a=1;a<local.length;a++)for(let b=0;b<a;b++){
   const one=local[a],two=local[b],x=one.dx-two.dx,y=(one.dy-two.dy)*.54;
   const r2=x*x+y*y,cut=two===origin?.062:.039;
   if(r2>=cut*cut)continue;
   const r=sqrt(r2)||.001,w=(cut-r)/r*(two===origin?.82:.49);
   one.dx+=x*w;one.dy+=y*w/.54;
   if(two!==origin){two.dx-=x*w;two.dy-=y*w/.54}
 }
}
if(nowNote)nowNote.born=.619;
function surface(w,h){let c=document.createElement('canvas');c.width=w;c.height=h;return c}
const sprites=new Map();
function glow(x,y,r,color,alpha){
 if(r<.1||alpha<=.005||!Number.isFinite(r+x+y))return;
 let layer=sprites.get(color);
 if(!layer){layer=surface(100,100);const b=layer.getContext('2d'),grad=b.createRadialGradient(50,50,0,50,50,50);
 for(let [p,a] of [[0,1],[.06,.87],[.16,.48],[.32,.19],[.55,.072],[.8,.019],[1,0]])grad.addColorStop(p,shade(color,a));
 b.fillStyle=grad;b.fillRect(0,0,100,100);sprites.set(color,layer)}
 ctx.globalAlpha=clamp(alpha*tuning.glow,0,1);ctx.drawImage(layer,x-r,y-r,r*2,r*2);ctx.globalAlpha=1;
}
function point(x,y,r,c){ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill()}
function stroke(ax,ay,bx,by,col,width=1){ctx.strokeStyle=col;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(bx,by);ctx.stroke()}
function ellipse(x,y,rx,ry,rot,col,w=1,a=0,b=tau){ctx.strokeStyle=col;ctx.lineWidth=w;ctx.beginPath();ctx.ellipse(x,y,rx,ry,rot,a,b);ctx.stroke()}
const backdrop=Array.from({length:241},(_,i)=>({x:rnd(),y:rnd(),p:rnd()*tau,layer:rnd(),glint:i<32}));
function background(){
 // The broad gradients need far fewer pixels than the foreground text.
 const k=Math.min(dpr,sqrt(420000/Math.max(1,W*H)));
 if(bg)bg.width=bg.height=0;
 bg=surface(Math.max(1,Math.ceil(W*k)),Math.max(1,Math.ceil(H*k)));const b=bg.getContext('2d');
 b.scale(bg.width/W,bg.height/H);
 b.fillStyle='#020203';b.fillRect(0,0,W,H);
 // The reflecting edges live in the cached camera backdrop. No masks,
 // pixel reads, shadow filters or additional drawing per animation frame.
 const radius=Math.min(W*.12,H*.29);
 function lip(x,y,direction,power){
   b.save();b.translate(x,y);b.scale(direction,direction);
   // One continuous gradient across the straight and rounded part of
   // each rim, painted once at reduced resolution.
   const margin=.58*radius,outer=radius+margin;
   const stops=[[0,0],[.46,.014],[.68,.048],[.84,.113],[.95,.19],[.994,.26],[1,.59],
                [1.009,.245],[1.055,.174],[1.13,.10],[1.24,.052],[1.42,.016],[1.58,0]];
   const round=b.createRadialGradient(0,0,0,0,0,outer);
   const linear=b.createLinearGradient(0,0,0,outer);
   for(const [r,a] of stops){
     const color=shade('#c3c6d2',a*power);
     round.addColorStop(r/1.58,color);linear.addColorStop(r/1.58,color);
   }
   b.fillStyle=round;b.fillRect(0,-outer,outer,outer*2);
   b.fillStyle=linear;b.fillRect(-W,0,W,outer);
   b.scale(1,-1);b.fillRect(-W,0,W,outer);
   b.restore();
 }
 lip(W*.286,H*.055,1,.84);
 lip(W*.81,H*.938,-1,.84);
 const light=b.createRadialGradient(W*.54,H*.5,0,W*.54,H*.5,W*.55);
 light.addColorStop(0,'#1f2025a1');light.addColorStop(.52,'#10101351');light.addColorStop(1,'#04040500');
 b.fillStyle=light;b.fillRect(0,0,W,H);
}
function resize(){
 const r=map.getBoundingClientRect();if(!r.width||!r.height)return;
 if(still)still.width=still.height=0;
 still=stillView=null;
 W=r.width;H=r.height;mobile=W<=675;
 dpr=Math.min(window.devicePixelRatio||1,2,Math.sqrt(3200000/Math.max(1,W*shell.clientHeight)));
 padTop=map.offsetTop;padBottom=Math.max(0,shell.clientHeight-padTop-H);
 const full=H+padTop+padBottom;
 canvas.style.top=-padTop+'px';canvas.style.height=full+'px';canvas.style.bottom='auto';
 canvas.width=Math.round(W*dpr);canvas.height=Math.round(full*dpr);
 ctx.setTransform(dpr,0,0,dpr,0,dpr*padTop);base={x:W/2,y:H*.49,sx:mobile?W*.527:(W-110)*.476,sy:mobile?(H-55)*.525:H*.484};
 if(mobile){base.y=H*.46;base.sx=W*.466}
 topShade=ctx.createLinearGradient(0,0,0,61);
 topShade.addColorStop(0,'#0c0c0eee');topShade.addColorStop(.56,mobile?'#0e0e10de':'#0e0e10a0');topShade.addColorStop(1,'#0e0e1000');
 bottomShade=ctx.createLinearGradient(0,H,0,H-(mobile?85:49));
 bottomShade.addColorStop(0,'#0c0c0ed6');bottomShade.addColorStop(.49,'#0c0c0e95');bottomShade.addColorStop(1,'#0c0c0e00');
 for(const g of anchors)g.measure=null;
 background();dock();alignPanel();invalidate();
}
// Folder nodes are navigation targets. A file's exact basename remains
// available on hover and in the local view, even for duplicate basenames.
let anchors=[],points=[],centre,pose,textHits=[],flow=0;
function labelAnchors(){
 anchorsDirty=false;
 anchors=nowNote?[...groups,nowNote]:groups;
 for(const n of anchors){
   if(!n.el){
     const el=document.createElement('button');
     el.className='world-label'+(n===nowNote?' today':'');
     el.style.setProperty('--accent',n===nowNote?'#dcdde2':n.color);
     if(n.type==='group')el.dataset.group=n.i;else el.dataset.note=n.id;
     el.hidden=true;labels.appendChild(el);n.el=el
   }
   if(n.el.textContent!==n.name){n.el.textContent=n.name;n.measure=null}
 }
}
// A virtual viewfinder keeps the main subjects in the shot. Its guides do
// not follow the pointer, so dragging one point never moves the camera.
const guides=[...groups,{x:-.25,y:-.25,z:0},{x:.25,y:.25,z:0}];
if(cal&&nowNote)guides.push({x:cal.x-.126,y:cal.y+.19,z:cal.z+.03});
function frameOrbit(v,blend){
 if(!blend||!base)return v;
 const ca=cos(v.yaw),sa=sin(v.yaw),cp=cos(v.pitch),sp=sin(v.pitch),cr=cos(v.roll),sr=sin(v.roll);
 let x0=0,y0=0,x1=0,y1=0;
 for(const g of guides){
   const x=ca*g.x+sa*g.z,z=ca*g.z-sa*g.x,y=cp*g.y-sp*z;
   const f=3.75/(3.75-cp*z-sp*g.y);
   const px=(x*cr-y*sr)*base.sx*f,py=(y*cr+x*sr)*base.sy*f;
   x0=Math.min(x0,px);x1=Math.max(x1,px);y0=Math.min(y0,py);y1=Math.max(y1,py)
 }
 const edge=mobile?26:81,top=63,foot=mobile?86:62;
 const low=(a,b,s)=>(a+b-Math.sqrt((a-b)**2+s*s))*.5;
 const fit=Math.max(.1,low(low(v.k,Math.max(1,W-edge*2)/Math.max(1,x1-x0),.045),Math.max(1,H-top-foot)/Math.max(1,y1-y0),.045));
 const within=(a,lo,hi)=>low(-low(-a,-lo,13),hi,13);
 v.dx=mix(v.dx,within(v.dx,edge-base.x-x0*fit,W-edge-base.x-x1*fit),blend);
 v.dy=mix(v.dy,within(v.dy,top-base.y-y0*fit,H-foot-base.y-y1*fit),blend);
 v.k=mix(v.k,fit,blend);return v
}
function flight(u,t){
 // One continuous move through the inner filaments, then a wide orbit.
 const leave=ramp(.206,.931,u),close=1-leave,bank=ramp(.026,.753,u),tilt=ramp(.074,.635,u);
 const crest=sin(pi*ramp(0,.84,u)),swoop=sin(pi*ramp(.14,.961,u));
 const beat=(1-cos(.32*t))*.5;
 const k=1+close*(1.78+.97*ramp(0,.275,u))+.11*sin(.38*t)+.057*sin(.71*t)+.088*sin(.21*t)**2+.132*beat**4;
 const yaw=-.81*(1-bank)+.34*swoop+.55*sin(.29*t)+.12*sin(.72*t);
 const pitch=.87*(1-tilt)-.34*swoop+.47*sin(.235*t)+.138*sin(.5*t);
 const roll=-.735*(1-bank)+.29*crest+t*.147+.111*sin(.55*t);
 const dx=W*(-.016*close+.148*crest+.067*sin(.31*t));
 const dy=H*(.039*close-.137*swoop+.077*sin(.47*t))+(padBottom-padTop)*.5*close;
 return frameOrbit({yaw,pitch,roll,k,dx,dy,close},ramp(.8,.955,u)*ramp(.09,1.55,t))
}
function project(x,y,z,out={}){
 const {ca,sa,cp,sp,cr,sr}=pose;
 let dx=x-cam.x,dy=y-cam.y,dz=z-cam.z,X=ca*dx+sa*dz,Z=ca*dz-sa*dx,Y=dy*cp-Z*sp;
 Z=Z*cp+dy*sp;const d=3.75/Math.max(.4,3.75-Z),sz=cam.scale*shot.k*d;
 out.x=base.x+cam.panX+shot.dx+(X*cr-Y*sr)*base.sx*sz;
 out.y=base.y+cam.panY+shot.dy+(Y*cr+X*sr)*base.sy*sz;
 out.z=Z;out.sz=sz;return out
}
const vec=()=>({x:0,y:0,z:0}),axes=['x','y','z'];
const bodies=[...groups,...notes,...files];
for(const o of bodies){
 o.shift=vec();o.bend=vec();o.velocity=vec();o.force=0
}
const affected=new Set();
let impulse=null;
let restoring=false;
function restoreLayout(){
 restoring=true;
 impulse=null;
  for(const o of bodies){
    if(!o.shift.x&&!o.shift.y&&!o.shift.z&&!o.bend.x&&!o.bend.y&&!o.bend.z&&!affected.has(o))continue;
    affected.add(o);
    for(const k of axes)o.bend[k]=reduce?0:o.bend[k]+o.shift[k];
    o.velocity=vec();o.shift=vec();o.force=0;
 }
 drag=null;pointers.clear();previousTap=null;resetView();pauseUntil=performance.now()+900;notify('已还原图谱布局')
}
function layout(skipThreads=false){
 if(anchorsDirty)labelAnchors();
 shot=flight(intro,travel);
 const a=cam.yaw+shot.yaw,b=cam.pitch+shot.pitch,r=cam.roll+shot.roll;
 pose={ca:cos(a),sa:sin(a),cp:cos(b),sp:sin(b),cr:cos(r),sr:sin(r)};
 const packet=(o,x,y,z)=>{
   if(o.file&&o.type!=='group'){
     // Independent three-dimensional sway. Keep projection stable while
     // dragging, hovering or flying to the precise location of a note.
     const u=flow*(.52+.21*cos(o.phase*4.7)),v=o.phase;
     const size=(o.type==='file'?.008:o.day?.009:.019)*(1-.84*view.detail);
     x+=size*(sin(u*1.17+v)+.48*cos(u*.53+v*4));
     y+=size*(1.52*cos(u*.94+v*3)+.55*sin(u*1.25-v));
     z+=size*1.18*sin(u*.83+v*5.2);
   }
   // Positions are consumed in this frame. Reuse each node's own vectors
   // rather than allocating two temporary objects per mesh point per frame.
   const p=o.pos??=vec();
   if(o.type==='group'||o.file){
     const a=o.shift,b=o.bend;
     p.x=x+a.x+b.x;p.y=y+a.y+b.y;p.z=z+a.z+b.z
   }else {p.x=x;p.y=y;p.z=z}
   const q=o.p=project(p.x,p.y,p.z,o.p);
   q.reveal=intro>=1?1:ramp(o.born,o.born+.174,intro);
   return q
 };
 const t=phase;
 centre=packet(coreObj,.029*sin(t*.39)+.011*sin(t*.82+1),.041*sin(t*.54+.34),.105+.046*sin(.32*t));
 points.length=0;
 const detail=view.detail,level=ease(.03,.97,detail),other=1-ease(.13,.97,detail);
 for(const g of groups){
   const wave=phase*.31+g.i*2.17;
   const p=packet(g,g.x+.011*sin(wave),g.y+.019*cos(wave),g.z+.017*sin(wave*.85));
   const q=g.pos,local=view.zone===g,expand=local?level:0;
   p.reveal*=1-ease(.03,.68,detail);
   if(p.reveal>.004)points.push(g);
   if(!local&&other<.004)continue;
   const angle=.126*sin(.155*phase+.51*g.i),c=cos(angle),s=sin(angle);
   const children=expand>0?g.notes:g.overview;
   const place=n=>{
     const folded=n.type==='file'?n.j>=overviewLimit:g===cal?n!==nowNote:n.j>=overviewLimit;
     const ox=folded?0:n.dx*c+n.dz*s,oy=folded?0:n.dy,oz=folded?0:n.dz*c-n.dx*s;
     const pos=packet(n,q.x+mix(ox,n.detail.x,expand),q.y+mix(oy,n.detail.y,expand),q.z+mix(oz,n.detail.z,expand));
     if(folded)pos.reveal*=ease(.004+.009*(n.j%9),.91,expand);
     if(!local)pos.reveal*=other;
     if(pos.reveal>.004)points.push(n)
   };
   for(const n of children)place(n);
   if(attachments){
     const count=expand>0?g.files.length:Math.min(g.files.length,overviewLimit);
     for(let j=0;j<count;j++)place(g.files[j])
   }else if(view.note?.type==='file'&&view.note.g===g)place(view.note)
 }
 if(skipThreads)return;
 const drift=phase*.55;
 for(const n of mesh){
   const {owner:o,second:b,w}=n,u=1-w,v=n.t*11+n.k*2.43+drift;
   packet(n,n.x+(o.pos.x-o.x)*w+(b.pos.x-b.x)*u+.007*cos(v),
     n.y+(o.pos.y-o.y)*w+(b.pos.y-b.y)*u+.019*sin(v)+.008*cos(n.phase+drift),
     n.z+(o.pos.z-o.z)*w+(b.pos.z-b.z)*u+.023*sin(v*.72))
 }
}
function writeLabels(){
 textHits.length=0;
 const {zone:sector,note:selected,detail,focus}=view;
 const boxes=[],isNear=detail>.72,edge=mobile?5:55;
 for(const g of anchors){
   const start=g===nowNote?.845:.699+.018*((g.i+4)%7);
   const strength=1-ease(.015,.72,detail);
   const el=g.el,p=g.p,vis=labelsOn&&intro>start&&p.reveal>.65&&p.x>=0&&p.x<=W&&p.y>=0&&p.y<=H&&strength>.005;
   if(!vis){if(!el.hidden)el.hidden=true;continue}
   if(el.hidden&&!g.measure)el.hidden=false;
   const [w,h]=g.measure||(g.measure=[el.offsetWidth,el.offsetHeight]);
   const upper=g!==nowNote&&(g.y<0||g===cal);
   const rise=g===nowNote?11:mix(mobile?19:23,14,detail);
   const lo=44,hi=H-(mobile?61:38)-h;
   const edgeDist=upper?p.y-lo-h:hi-p.y;
   const push=1-ramp(9,31,edgeDist);
   const side=g===nowNote||g.x<0?-1:1;
   const gx=clamp(p.x-w*.5+side*(w*.5+12)*push,edge,W-edge-w);
   const gy=clamp(upper?p.y-h-rise:p.y+rise,lo,hi);
   const places=[[gx,gy],[p.x-w/2,upper?p.y+14:p.y-14-h],[p.x+12,p.y-h*.5],[p.x-12-w,p.y-h*.5],[p.x-w/2,p.y-13-h],[p.x-w/2,p.y+13]];
   const ok=([x,y])=>x>=edge&&x+w<=W-edge&&y>=lo&&y<=hi&&
      !boxes.some(b=>x+w>b.x&&x<b.x+b.w&&y+h>b.y&&y<b.y+b.h)&&
      !anchors.some(a=>(!isNear||g===a)&&a.p.x>x-6&&a.p.x<x+w+6&&a.p.y>y-6&&a.p.y<y+h+6);
   const spot=places.find(ok);
   if(!spot){if(!el.hidden)el.hidden=true;continue}
   if(el.hidden)el.hidden=false;
   const [x,y]=spot;
   const fade=ramp(start,start+.145,intro)*ramp(0,23,Math.min(p.x,W-p.x,p.y,H-p.y));
   el.style.transform='translate('+x.toFixed(2)+'px,'+(y+9*(1-fade)).toFixed(2)+'px)';el.style.opacity=String(fade*strength);
   el.classList.toggle('picked',g===hover||g===drag?.target||journey?.note===g&&journey.u>.13);
   if(strength>.22){boxes.push({x,y,w,h});textHits.push({x,y,w,h,n:g})}
 }
 const zoomed=!sector&&detail<.01&&cam.scale>1.38;
 if(!labelsOn||!zoomed&&(!sector||!isNear&&focus<.08))return;
 const available=n=>n.p&&n.p.reveal>.35&&onStage(n.p,0);
 let list=points;
 if(selected){
   list=[selected];
   for(const n of selected.adj){
     if(activePoints.has(n)&&available(n))list.push(n);
     if(list.length===9)break
   }
 }
 ctx.font='12px "Segoe UI","Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
 const limit=Math.max(18,Math.min(120,Math.round(W*H/6500)));
 for(const n of list){
   if(boxes.length>=limit)break;
   if(!selected&&(!available(n)||(zoomed?n.el:n.g!==sector)))continue;
   const strength=zoomed?ease(1.38,2.3,cam.scale):selected?selected===n?ease(.15,.65,focus):ease(.72,1,focus):ease(.76,1,detail);
   if(strength<.01)continue;
   const text=n.name,pt=n.p;
   if(n.labelText!==text){n.labelText=text;n.labelWidth=ctx.measureText(text).width+13}
   const w=n.labelWidth,h=20,x=pt.x-w/2,y=pt.y+(selected===n?21:9);
   if(x<edge||x+w>W-edge||y<38||y>H-(mobile?78:45)||boxes.some(b=>x+w>b.x&&x<b.x+b.w&&y+h>b.y&&y<b.y+b.h))continue;
   ctx.globalAlpha=strength;
   boxes.push({x,y,w,h});textHits.push({x,y,w,h,n});ctx.lineWidth=4;ctx.lineJoin='round';ctx.strokeStyle='#070707';ctx.strokeText(text,pt.x,y+9);ctx.fillStyle=n===hover||n===selected?'#dbdce1':'#ebecf1';ctx.fillText(text,pt.x,y+9);ctx.globalAlpha=1
 }
}
function onStage(p,m=28){return p.x>-m&&p.x<W+m&&p.y>-padTop-m&&p.y<H+padBottom+m}
function softLine(a,b,c,w,alpha){
 ctx.strokeStyle=c;ctx.globalAlpha=clamp(alpha,0,1);ctx.lineWidth=w;
 ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()
}
function lightPoint(p,r,light,color,amount){
 if(!onStage(p,60)||amount<.005)return;
 const {x,y}=p;
 if(light>.025){
   glow(x,y,Math.max(7,7*r+15*light),'#86878c',.47*amount*light);
   glow(x,y,Math.max(4,4.1*r+6*light),'#c4c5ca',.56*amount*light)
 }
 ctx.globalAlpha=clamp(amount,0,1);point(x,y,r,color);ctx.globalAlpha=1
}
function linkPath(a,b,opacity,lit,color='#8b8c91',trimA=0,trimB=0){
 opacity*=Math.min(a.reveal,b.reveal);
 if(opacity<.008||(!onStage(a,110)&&!onStage(b,110)))return;
 const len=dist(a,b),curve=.034*clamp(len/170,0,1);
 if(trimA||trimB){
   if(len<=trimA+trimB+1)return;
   const ax=a.x,ay=a.y;
   a={x:mix(ax,b.x,trimA/len),y:mix(ay,b.y,trimA/len)};
   b={x:mix(b.x,ax,trimB/len),y:mix(b.y,ay,trimB/len)}
 }
 const x=(a.x+b.x)*.5+(a.y-b.y)*curve,y=(a.y+b.y)*.5+(b.x-a.x)*curve;
 ctx.strokeStyle=lit?'#d1d2d7':color;ctx.lineWidth=lit?1.03:.57;
 ctx.globalAlpha=clamp(opacity,0,1);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo(x,y,b.x,b.y);ctx.stroke();ctx.globalAlpha=1
}
const rails=[$('.rail.left'),$('.rail.right')];
let rideX,rideY,tide;
function environment(fade){
 const full=H+padTop+padBottom;
 const roll=.278*(shot.roll+cam.roll)+skyAngle,xShift=(shot.dx+cam.panX)/W,yShift=(shot.dy+cam.panY)/H;
 const yaw=shot.yaw+cam.yaw,pitch=shot.pitch+cam.pitch;
 const ux=(.04*sin(phase*.42)+.04*yaw+.21*xShift),uy=.038*cos(phase*.34)+.04*pitch+.2*yShift;
 const z=shot.k-1;
 ctx.drawImage(bg,(-.125+clamp(ux,-.12,.12))*W,-padTop+(-.125+clamp(uy,-.12,.12))*full,1.25*W,1.25*full);
 ctx.globalCompositeOperation='lighter';
 const cx=centre.x,cy=centre.y;
 glow(cx,cy,.41*W,'#5c5d60',.11+shot.close*.19);
 for(const g of haloAnchors){
   const q=g.p;
   glow(q.x,q.y,W*.275,'#727378',.092*q.reveal)
 }
 const cr=cos(roll),sr=sin(roll);
 for(const s of backdrop){
   const l=s.layer,k=.3+.7*l,scale=1.54+z*(.055+.28*l*l);
   const a=(s.x-.5)*scale,b=(s.y-.5)*scale;
   const x=W*(.5+a*cr-b*sr+(.159*yaw+.55*xShift+.029*sin(phase*.51+s.p))*k);
   const y=full*(.5+a*sr+b*cr+(.18*pitch+.47*yShift+.026*cos(phase*.39+s.p))*k)-padTop;
   if(x<-80||x>W+80||y<-padTop-80||y>H+padBottom+80)continue;
   const lum=(.76+.24*cos(s.p+phase*.67))*fade;
   if(s.glint){
      const blur=1+shot.close*3.6*l*l;
      glow(x,y,(25*k+9)*blur,'#a7a8ad',lum*k*.50);glow(x,y,7*k*blur,'#d1d2d7',lum*k*.39);
      point(x,y,.51+l*.54,shade('#d4d5da',.73*lum/blur))
   }else point(x,y,.25+.42*l,shade('#b1b2b7',lum*(.32+.34*l)))
 }
 // Keep inherited animation variables on their consumers, out of the
 // search results, notes, node labels and other unrelated descendants.
 const x=(3.8*sin(yaw)).toFixed(1),y=(7.5*sin(pitch+roll)).toFixed(1);
 const light=(50+48*sin(.52*phase)).toFixed(1);
 if(x!==rideX){rideX=x;for(const el of rails)el.style.setProperty('--ride-x',x+'px')}
 if(y!==rideY){rideY=y;for(const el of rails)el.style.setProperty('--ride-y',y+'px')}
 if(light!==tide){
   tide=light;header.style.setProperty('--tide',light+'%');footer.style.setProperty('--tide',light+'%')
 }
}
// A short glint moves along the existing links, without adding new targets.
function illuminate(strand,base){
 const strength=base*(1-ramp(.58,.93,intro));
 if(strength<.015)return;
 const flip=strand[0].k===2;
 const front=flip?strand[strand.length-1]:strand[0],tail=flip?strand[0]:strand[strand.length-1];
 const u=(intro-.11-front.front)/(tail.front-front.front);
 if(u<0||u>=1)return;
 const power=strength*ramp(0,.09,u)*(1-ramp(.84,1,u));
 const cursor=(flip?1-u:u)*(strand.length-1),i=Math.floor(cursor);
 // Spread the light over neighbouring points rather than flashing one at a time.
 let x=0,y=0,sum=0;
 for(let j=Math.max(i-10,0);j<Math.min(strand.length,i+12);j++){
   const a=strand[j].p,w=Math.exp(-.052*(cursor-j)**2);
   sum+=w;x+=a.x*w;y+=a.y*w
 }
 glow(x/sum,y/sum,76+46*shot.close,'#a7a8ad',.45*power);
 for(let j=Math.max(i-12,1);j<Math.min(strand.length,i+14);j++){
    const a=strand[j-1].p,b=strand[j].p;
    const light=power*Math.exp(-.027*(cursor-j)**2)*Math.min(a.reveal,b.reveal);
    softLine(a,b,'#dcdde2',.77,light*.74)
 }
 ctx.globalAlpha=1
}
// Composite strands by luminosity. This avoids a canvas state change and a
// stroke per background edge, leaving time for real notes on pointer frames.
const bundles=Array.from({length:24},()=>[]);
function fabric(exposure,focus){
 const base=exposure*tuning.density*(focus?.65:1);
 if(base<.001)return;
 const movement=phase*.35;
 for(const m of mesh){
   const u=m.path*1.11-.225*phase+.372*m.k;
   const d=abs(u-Math.round(u));
   m.p.luminance=(1-ramp(.0,.105,d))*.75+3.7*m.p.reveal*(1-m.p.reveal)
 }
 for(const t of threads){
   const a=t.a.p,b=t.b.p;
   const life=Math.min(a.reveal,b.reveal);
   if(life<.01||!onStage(a,75)&&!onStage(b,75))continue;
   const pulse=.5*(a.luminance+b.luminance);
   const f=clamp(.81+(a.z+b.z)*.36,.41,1.18)*life*(1+.97*pulse+.39*shot.close);
   const level=Math.min(23,Math.round(sqrt(t.alpha*base*f)*23));
   if(level)bundles[level].push(a,b)
 }
 ctx.strokeStyle='#88898e';ctx.lineWidth=.51+.19*shot.close;
 for(let index=1;index<bundles.length;index++){
   const group=bundles[index];if(!group.length)continue;
   ctx.globalAlpha=(index/23)**2;ctx.beginPath();
   for(let i=0;i<group.length;i+=2){
     const a=group[i],b=group[i+1];ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y)
   }
   ctx.stroke();group.length=0
 }
 ctx.globalAlpha=1;
 for(const strand of ribbons){
   illuminate(strand,base);
   for(let row=0;row<17;row+=(base<.32?3:1)){
     let offset=sin(row*2.691)*.73,first=true;
     ctx.beginPath();
     for(let i=row%6;i<strand.length-9;i+=5){
       const p=strand[i].p,q=strand[i+4].p,v=strand[i+7].p;
       if(p.reveal<.47||v.reveal<.47){first=true;continue}
       const m=.5+offset+.091*cos(i*.074+row+movement),x=m*p.x+(1-m)*q.x,y=m*p.y+(1-m)*q.y;
       if(first){ctx.moveTo(x,y);first=false}
       else ctx.quadraticCurveTo(x,y,.5*x+.5*v.x,.5*y+.5*v.y)
     }
     ctx.lineWidth=.37;ctx.strokeStyle=shade('#86878c',base*.09*ramp(.21,.74,intro));ctx.stroke()
   }
 }
 for(const m of mesh){
   const p=m.p;if(p.reveal<.004||!onStage(p))continue;
   const amp=.84+.16*cos(m.phase+phase*.56),near=clamp(.86+p.z*.56,.48,1.22);
   
   const light=(m.seed>.888?.37+(m.seed-.888)*4.7:.015)+p.luminance*(m.seed>.64?.57:.061);
   const size=clamp(m.size*sqrt(p.sz)*near+(m.seed>.935?.54:0),.46,1.79+1.8*shot.close);
   lightPoint(p,Math.min(1.15,size),light*.45,'#b4b5ba',base*amp*near*(.38+.22*m.seed+.22*p.luminance)*p.reveal)
 }
}
// Follow the same quadratic arcs used for the links. The moving highlight
// is drawn from live projections so it remains attached while zooming.
function tracePath(a,b,t,opacity){
 if(opacity<.002||t<=0||!a||!b)return;
 const len=dist(a,b),curve=.034*clamp(len/170,0,1);
 const x=(a.x+b.x)*.5+(a.y-b.y)*curve,y=(a.y+b.y)*.5+(b.x-a.x)*curve;
 const qx=mix(a.x,x,t),qy=mix(a.y,y,t);
 const xx=mix(qx,mix(x,b.x,t),t),yy=mix(qy,mix(y,b.y,t),t);
 ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo(qx,qy,xx,yy);
 ctx.strokeStyle='#bbbcc1';ctx.lineWidth=3.4;ctx.globalAlpha=.106*opacity;ctx.stroke();
 ctx.lineWidth=.92;ctx.globalAlpha=.89*opacity;ctx.stroke();ctx.globalAlpha=1;
 glow(xx,yy,23,'#b9babf',opacity*.8);
 ctx.globalAlpha=opacity;point(xx,yy,1.85,'#f4f5fa');ctx.globalAlpha=1
}
function drawTrace(){
 const j=journey;if(!j?.zone)return;
 const {zone,note,u,local}=j,g=zone.p;
 const light=ease(0,.145,u)*(1-ease(.50,.895,u));
 const find=ease(.17,.43,u)*(1-ease(.48,.74,u));
 if(!local)tracePath(centre,g,ease(.015,.315,u),light*.87);
 if(find>.001){
   glow(g.x,g.y,52,'#bbbcc1',find*.7);
   ellipse(g.x,g.y,9.5,9.5,0,shade('#d1d2d7',find*.87),1.1)
 }
 if(!note||!note.p)return;
 const q=note.p,land=ease(.36,.59,u)*(1-ease(.66,.98,u));
 const route=ease(.25,.41,u)*(1-ease(.63,.92,u));
 const mid=note.parent?.p;
 if(mid){
    tracePath(g,mid,ease(.25,.458,u),route*.79);
    tracePath(mid,q,ease(.419,.591,u),route)
 }else tracePath(g,q,ease(.25,.535,u),route);
 const radius=10.5+9.5*(1-ease(.52,.95,u));
 if(land>.002){
    glow(q.x,q.y,47,'#bcbdc2',.65*land);
    ellipse(q.x,q.y,radius,radius,0,shade('#dddee3',land*.74),1.06)
 }
}
const activePoints=new Set(),visibleLinks=[];
// Once a folder flight finishes, the camera and filaments are still but
// individual files keep moving. Cache only the background, never the notes.
let nearby,adjacent,neighbours,still,stillView;
function paint(){
 if(!bg||!W)return;
 const stable=view.zone&&view.detail===1&&intro===1&&!journey&&!settling&&!impulse&&!restoring&&!drag&&!hover&&keys.every(key=>cam[key]===goal[key]);
 const cached=stable&&stillView?.view===view&&keys.every(key=>cam[key]===stillView[key]);
 if(!stable)stillView=null;
 layout(cached);
 ctx=mainContext;ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
 const {zone:sector,note:selected,detail,focus:weight}=view;
 const fade=.7+.30*ramp(.04,.5,intro),exposure=1,zoom=clamp((cam.scale-1)/1.12,0,1);
 const focus=(drag?.moved&&drag.target)||hover,local=focus||selected;
 const emphasis=focus&&local?1:weight;
  if(nearby!==local||!indexedLinks){
    nearby=local;
    adjacent=local?new Set(local.adj):null;
    neighbours=adjacent?.size>26?new Set(local.adj.slice(0,6)):null;
  }
  const dense=adjacent?.size>26&&view.spread>.03;
  const denseWeight=dense?view.spread*emphasis:0;

  // Camera movement changes projected positions but rarely membership.
  // Refilter on transitions, attachment toggles and metadata changes only.
  if(!indexedLinks||points.length!==activePoints.size||points.some(n=>!activePoints.has(n))){
    activePoints.clear();
    for(const n of points)activePoints.add(n);
    visibleLinks.length=0;
    for(const link of links)if(activePoints.has(link.a)&&activePoints.has(link.b))visibleLinks.push(link);
    indexedLinks=true
  }
 if(cached){
   ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(still,0,0);ctx.restore();
   ctx.globalCompositeOperation='lighter';
 }else{
   environment(fade*mix(1,.51,detail));
   fabric(exposure*mix(1-.53*zoom,.19,detail)*mix(1,.34,weight),focus);
   if(stable&&play&&!panelMode){
     if(!still)still=surface(canvas.width,canvas.height);
     still.getContext('2d').drawImage(canvas,0,0);
     stillView={...cam,view};
   }
 }

 for(const {a,b} of visibleLinks){
   const lit=local===a||local===b,same=a.g===b.g;
   const start=same?mix(.23,.46,zoom):.083;
   const near=sector!==a.g?mix(start,.04,detail):start;
   const quiet=dense&&lit&&!neighbours.has(local===a?b:a);
   const alpha=mix(near,lit?.8:.035,emphasis)*(lit?1:mix(1,.54,view.spread))*mix(1,quiet?.109:.62,lit?denseWeight:0);
   linkPath(a.p,b.p,alpha*exposure,lit&&emphasis>.57&&!quiet,'#95969b',a===local?denseWeight*13:0,b===local?denseWeight*13:0)
 }

 for(const n of points){
   const p=n.p;if(!onStage(p))continue;
   const lit=n===local||n===selected,related=local&&(local===n.g||adjacent.has(n));
   const prominent=!!n.el;
   const r=n.type==='group'?clamp(4.5*sqrt(p.sz),3.4,6.8):clamp((.88+n.size*.55)*pow(p.sz,.6)*(prominent?1.64:1)*(mobile?mix(.89,1,detail):1),1.38,4.7);
   const baseLight=prominent?.94:.35+.58*pow(n.size/2.92,2)+.056*cos(n.phase+phase*.7);
   const quiet=dense&&related&&!neighbours.has(n);
   const light=mix(baseLight,lit?1:related?(quiet?.36:.94):baseLight,emphasis);
   const normal=clamp(.77+p.z*.36,.43,.98),near=mix(normal,n.g===sector?normal:.27,detail);
   const alpha=exposure*p.reveal*mix(near,lit?1:related?(quiet?.45:.93):.29,emphasis);
   const tone=n===nowNote?'#dfe0e5':n.size>2.17?'#f6f7fc':'#c0c1c6';
   lightPoint(p,r*(lit?1+.42*emphasis:1),points.length>500&&!lit&&!prominent&&!related&&n.size<2.1?.02:light,lit&&emphasis>.6?'#ffffff':tone,alpha);
   if(lit)ellipse(p.x,p.y,10.5,10.5,0,shade('#d7d8dd',.78*emphasis),.93)
 }

 drawTrace();ctx.globalCompositeOperation='source-over';ctx.globalAlpha=ramp(.76,.946,intro);
 ctx.fillStyle='#0a0a0cec';ctx.fillRect(0,-padTop,W,padTop);ctx.fillRect(0,H,W,padBottom);
 ctx.fillStyle=topShade;ctx.fillRect(0,0,W,61);
 if(mobile||!shell.classList.contains('focus')){
   ctx.fillStyle=bottomShade;ctx.fillRect(0,H-85,W,85)
 }
 ctx.globalAlpha=1;writeLabels()
}
const lookupNote=id=>id<0?recent[-1-id]:byId.get(id);
function heading(title,sub=''){return '<div class="panel-head split"><div><div class="cap">'+esc(sub)+'</div><h2>'+esc(title)+'</h2></div>'+tool('close','关闭','x','×')+'</div>'}
function entry(n,trail='',action='note',active=false){
 const kind=n.type==='group'?'folder':n.type==='file'?'paperclip':'file-text';
 return '<button class="rowBtn'+(active?' active':'')+'" title="'+esc(n.path||n.dir)+'" data-'+action+'="'+(n.type==='group'?n.i:n.id)+'">'+icon(kind,n.type==='group'?'▱':'▤')+'<span class="cut">'+esc(n.name)+'</span><span class="trail">'+esc(trail)+'</span></button>'
}
const dockModes=['tasks','tracker','recent'];
function alignPanel(){
 const index=dockModes.indexOf(panelMode);
 if(index<0||panel.hidden)return;
 const area=map.getBoundingClientRect(),cell=dockUnits[index].getBoundingClientRect();
 const width=Math.max(0,Math.min(area.width-24,index===1?Math.min(685,Math.max(530,cell.width)):Math.min(445,Math.max(296,cell.width-26))));
 const left=clamp(cell.left-area.left+(cell.width-width)/2,12,area.width-width-12);
 panel.style.setProperty('--fly-left',left+'px');
 panel.style.setProperty('--fly-width',width+'px');
}
function markDock(){
 for(const [i,b] of dockUnits.entries())b.querySelector('.unit-title').setAttribute('aria-expanded',String(dockModes[i]===panelMode));
}
function hidePanel(){
 if(panelMode)invalidate();
 panel.hidden=true;panelMode='';markDock();all('.rail .active').forEach(b=>b.classList.remove('active'))
}
function showPanel(mode,content,style=''){
 const same=panelMode===mode,scroll=same?panel.scrollTop:0;
 const anchored=dockModes.includes(mode);
 panelMode=mode;panel.className='floater panel '+(anchored?'atlas-up '+(mode==='recent'?'recent-panel':mode):style);
 panel.innerHTML=content;panel.hidden=false;panel.scrollTop=scroll;
 if(anchored){
   alignPanel();
   if(!same&&!reduce)panel.animate([
     {opacity:0,transform:'translateY(16px) scaleY(.82)'},
     {opacity:1,transform:'translateY(0) scaleY(1)'}
   ],{duration:335,easing:'cubic-bezier(.16,.8,.22,1)'});
 }
 all('.rail button').forEach(el=>el.classList.toggle('active',el.dataset.do===mode));markDock();uiIcons()
}
function recentPanel(){
 showPanel('recent',heading('最近编辑','RECENT')+(recent.map(n=>entry(n,age(n.file))).join('')||'<p>尚无笔记</p>'))
}
function tasksPanel(){
 const tasks=stats.tasks;
 let list='',prev=null;
 tasks.forEach((t,i)=>{
   if(t.sectionLine!==prev){list+='<h3 class="atlas-section">'+esc(t.section)+'</h3>';prev=t.sectionLine}
   list+='<label class="task"><input type="checkbox" data-task="'+i+'" '+(t.done?'checked ':'')+(writing?'disabled':'')+'><span>'+esc(t.text)+'</span></label>'
 });
 const state=!stats.loaded?'正在读取日记…':!stats.dailyPath?'今天还没有日记。':!stats.diary?'无法读取，请检查日记的编辑状态。':'今日日记暂无任务。';
 showPanel('tasks',heading('今日概览','TODAY')+'<div class="split dim"><span>今日任务</span><span class="cyan">'+tasks.filter(t=>t.done).length+' / '+tasks.length+'</span></div>'+(list||'<p>'+state+'</p>')+(stats.dailyPath?'<div class="section"><button class="cta" data-do="today">打开今日日记</button></div>':''))
}
async function changeTask(i){
 if(writing)return;
 const entry=stats.tasks[i],file=app.vault.getAbstractFileByPath(stats.dailyPath);
 if(!entry||!file||dayInShanghai()!==today){scheduleRead();return}
 writing=true;readVersion++;clearTimeout(pendingRead);
 for(const el of all('[data-task]'))el.disabled=true;
 try{
   const next=await lyraToggleTask(app,file,entry);
   if(!session.alive())return;
   stats.diary=next;stats.tasks=next.tasks;
   updateSummary();updateStudy();
 }catch(err){
   new Notice('Lyra · '+(err.message||'无法更新任务，请重新打开日记。'))
 }finally{
   writing=false;
   if(session.alive()){
     if(panelMode==='tasks'){
       tasksPanel();
       panel.querySelector('[data-task="'+i+'"]')?.focus({preventScroll:true})
     }
     scheduleRead();
   }
 }
}
function scheduleRead(){
 clearTimeout(pendingRead);const version=++readVersion;
 pendingRead=setTimeout(()=>readDock(version),150)
}
async function readDock(version){
 const alive=()=>session.alive()&&version===readVersion&&!writing;
 if(!alive())return;
 try{
   const data=await nexusStats(app,today,{days:18,cache:plugin.dayCache,alive});
   if(!data||!alive())return;
   Object.assign(stats,data,{loaded:true});dock();
   if(panelMode==='tasks')tasksPanel();
   if(panelMode==='tracker')loadAnnual();
 }catch{if(alive())notify('活动记录读取失败')}
}
function watchDaily(){
 const folder=lyraDaily(app).folder;
 const changed=(file,old)=>{
   const matches=path=>typeof path==='string'&&path.startsWith(folder)&&/(?:^|\/)\d{4}-\d\d-\d\d\.md$/i.test(path);
   if(!matches(file?.path)&&!matches(old))return;
   plugin.dayCache.delete(file?.path);plugin.dayCache.delete(old);
   annual=null;yearRequest++;scheduleRead()
 };
 for(const event of ['create','delete','rename','modify']){
   const ref=app.vault.on(event,(file,old)=>{queueRecent(file,old);changed(file,old)});
    session.dispose(()=>app.vault.offref(ref))
 }
 const listener=app.workspace.on('editor-change',(_editor,info)=>changed(info?.file));
 session.dispose(()=>{clearTimeout(pendingRead);clearTimeout(recentTimer);app.workspace.offref(listener)});
 scheduleRead()
}
function selectDay(i,focus=false){
 if(!annual?.dates[i]||panelMode!=='tracker')return;
 trackDay=annual.dates[i];
 const before=panel.querySelector('[data-day].sel');
 if(before){before.classList.remove('sel');before.tabIndex=-1}
 const button=panel.querySelector('[data-day="'+i+'"]');
 if(!button)return;
 button.classList.add('sel');button.tabIndex=0;
 if(focus)button.focus();
 $('.atlas-day').textContent=trackDay+'　'+categories[trackType]+' · '+lyraDayDetail(annual,trackType,i)
}
function trackerPanel(){
 const k=trackType,same=panelMode==='tracker';
 const oldScroll=same?panel.querySelector('.atlas-scroll'):null;
 const chartLeft=same&&panel.querySelector('.chip.sel')?.dataset.track===String(k)?panel.querySelector('.atlas-chart')?.scrollLeft:undefined;
 if(annual&&oldScroll)weekOffset=oldScroll.scrollLeft;
 const nav='<div class="atlas-years"><button data-year="-1" aria-label="上一年">‹</button><button data-year="0" aria-label="回到今年">'+trackYear+' 年</button><button data-year="1" aria-label="下一年">›</button></div>';
 let body=heading('活动追踪','TRACKER')+'<div class="atlas-filters"><div class="chips">'+categories.map((t,i)=>'<button class="chip '+(i===k?'sel':'')+'" data-track="'+i+'" aria-pressed="'+(i===k)+'">'+t+'</button>').join('')+'</div>'+nav+'</div>';
 if(!annual){
   showPanel('tracker',body+'<p class="read-state">读取全年记录…</p>');loadAnnual();return
 }
 if(!annual.dates.includes(trackDay))trackDay=annual.dates.includes(today)?today:annual.dates[0];
 body+='<div class="split dim"><span>'+trackYear+' · 已打卡 '+annual.series[k].filter(Boolean).length+' 天</span><span>全年 '+annual.dates.length+' 天</span></div>';
 body+=lyraActivityGrid(annual,k,today,trackDay,tones[k])+'<div class="atlas-day cyan"></div>'+lyraActivityChart(annual,k,plugin.options);
 showPanel('tracker',body+(tracker?'<div class="section"><button class="cta" data-open="'+tracker.id+'">打开 Tracker 原笔记</button></div>':''));
 const scroller=$('.atlas-scroll'),cell=scroller.querySelector('.today'),graph=$('.atlas-chart');
 scroller.scrollLeft=weekOffset??(cell?cell.offsetLeft-scroller.clientWidth*.76:0);
 if(graph)graph.scrollLeft=chartLeft??graph.scrollWidth;
 selectDay(annual.dates.indexOf(trackDay));
}
async function loadAnnual(){
 const version=++yearRequest,year=trackYear;
 const alive=()=>session.alive()&&version===yearRequest&&panelMode==='tracker';
 try{
   const result=await nexusStats(app,today,{year,cache:plugin.dayCache,alive});
   if(!alive()||!result)return;
   annual=result;trackerPanel()
 }catch{if(alive()&&$('.read-state'))$('.read-state').textContent='活动记录读取失败，请重新展开。'}
}
panel.addEventListener('pointerover',e=>{
 const i=e.target.closest('[data-day]')?.dataset.day;
 if(i!==undefined)selectDay(+i)
});
panel.addEventListener('keydown',e=>{
 if(e.target.dataset.day===undefined||!annual)return;
 const step={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}[e.key];
 if(step){e.preventDefault();e.stopPropagation();selectDay(clamp(Number(e.target.dataset.day)+step,0,annual.dates.length-1),true)}
});
function preview(n){
 const related=n===tracker?'<button class="cta" data-do="tracker">查看 Tracker</button>':'<div class="split dim"><span>'+n.adj.length+' 个关联</span><button class="chip" data-group="'+n.g.i+'">'+esc(n.g.name)+' ↗</button></div>';
 showPanel('preview',heading(n.name,n.type==='file'?'文件预览':'笔记预览')+'<div class="dim cut" title="'+esc(n.path)+'">'+esc(n.path)+'</div><p class="excerpt"></p>'+related+'<div class="section"><button data-open="'+n.id+'" class="cta">'+icon('panels-top-left','▣')+'在新标签中打开'+icon('corner-down-left','↵')+'</button></div>','preview');
 const target=panel.querySelector('.excerpt');
 if(n.type==='file'){
    target.textContent=n.file.extension.toUpperCase()+' · '+Math.ceil(n.file.stat.size/1024)+' KB';
    if(/^(png|jpg|jpeg|webp|gif)$/i.test(n.file.extension)){
      const img=document.createElement('img');img.src=app.vault.getResourcePath(n.file);img.alt=n.name;target.append(img)
    }
    return
 }
 target.textContent='正在读取…';
 // A plain-text excerpt cannot run scripts, follow embeds or fetch remote images.
 app.vault.cachedRead(n.file).then(src=>{
   if(!target.isConnected||!session.alive())return;
   const text=src.replace(/^\uFEFF?---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,'')
     .replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~)/g,' ')
     .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->|!\[\[[^\]]+\]\]|<[^>]+>/g,' ')
     .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g,'$1').replace(/[#>*_\x60]/g,' ').replace(/\s+/g,' ').trim();
   target.textContent=text?text.slice(0,135)+(text.length>135?'…':''):n===tracker?'日记打卡与学习记录，打开原笔记查看完整图表。':'暂无正文摘要，打开原笔记查看。'
 }).catch(()=>{target.textContent='暂时无法读取此文件。'})
}
function leave(){hidePanel();invalidate()}
function openNote(n){
 if(!n)return;
 interruptTrip();finishIntro();closeSearch();hidePanel();
 plugin.open(n.file,session)
}

let searchHits=[],cursor=0,queryTerm='';
function searchView(){
 results.hidden=false;input.setAttribute('aria-expanded','true');
 results.innerHTML=searchHits.length?searchHits.map((n,i)=>entry(n,n.type==='group'?'文件夹':n.g.name,'result',i===cursor).replace('data-result="'+(n.type==='group'?n.i:n.id)+'"','data-result="'+i+'"')).join(''):'<div class="empty dim">仓库中没有匹配项</div>';uiIcons()
}
function search(){
 queryTerm=input.value.trim().toLowerCase();cursor=0;
 searchHits=queryTerm?lyraSearchPage([notes,files,groups],queryTerm):recent;
 searchView()
}
function closeSearch(){if(!results.hidden)invalidate();results.hidden=true;input.setAttribute('aria-expanded','false');input.value='';if(root.getRootNode().activeElement===input){input.blur();root.focus({preventScroll:true})}queryTerm=''}
function pickResult(n,open=false){
 if(!n)return;closeSearch();
 if(n.type==='group')chooseGroup(n);else chooseNote(n,open)
}
input.addEventListener('focus',()=>{finishIntro();interruptTrip();clearTip();hidePanel();search()});
input.addEventListener('input',search);
input.addEventListener('keydown',e=>{
 if(e.isComposing)return;
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeSearch();return}
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   results.children[cursor]?.classList.remove('active');
   cursor=(cursor+(e.key==='ArrowDown'?1:-1)+searchHits.length)%Math.max(1,searchHits.length);
   const row=results.children[cursor];
   row?.classList.add('active');row?.scrollIntoView({block:'nearest'})
 }
 if(e.key==='Enter'){e.preventDefault();e.stopPropagation();pickResult(searchHits[cursor],true)}
});
function finishIntro(){
 if(intro===1)return;
 intro=1;elapsed=INTRO_SECONDS;travel=0;velocity=0;chromeAt(1);invalidate();
 shot=flight(1,0)
}
// Keep the current orbit and manual angles. Interpolate the focus point
// in projected space to avoid pushing an off-centre subject out of frame.
function blendCamera(a,b,t){
 const scale=mix(a.scale,b.scale,t),w=b.scale*t/scale;
 return {scale,x:mix(a.x,b.x,w),y:mix(a.y,b.y,w),z:mix(a.z,b.z,w),
   yaw:mix(a.yaw,b.yaw,t),pitch:mix(a.pitch,b.pitch,t),roll:mix(a.roll,b.roll,t),
   panX:mix(a.panX,b.panX,t),panY:mix(a.panY,b.panY,t)}
}
function tripTarget(n){
 const q=n.g.pos;
 const v={x:q.x+n.detail.x,y:q.y+n.detail.y,z:q.z+n.detail.z};
 for(const axis of axes)v[axis]+=n.shift[axis]+n.bend[axis];
 return v
}
function tripCamera(j){
 const {from,zone,note,u,t,local,bridge}=j;
 const wide={...neutral(),yaw:from.yaw,pitch:from.pitch,roll:from.roll};
 if(!zone){
   const end=j.realign?neutral():wide;
   return blendCamera(from,end,ease(0,1,t))
 }
 const f=flight(1,travel),g=zone.pos;
 const start=bridge?blendCamera(from,wide,ease(0,bridge+.065,t)):from;
 const frame=(v,scale,offsetX,offsetY)=>({...wide,x:v.x,y:v.y,z:v.z,scale:scale/f.k,
   panX:offsetX-f.dx,panY:offsetY-f.dy});
 if(!note){
   const fit=zone===cal&&months.length?1.72:mobile?2.04:2.18;
   return blendCamera(start,frame(g,fit,0,0),ease(.01,.985,u))
 }
 const offsetX=mobile?0:-Math.min(124,W*.155),offsetY=mobile?-H*(W<410?.266:.223):0;
 const end=frame(tripTarget(note),zone===cal?2.22:2.68,offsetX,offsetY);
 if(local)return blendCamera(start,end,ease(.02,.98,u));
 const middle=frame({x:.73*g.x,y:.73*g.y,z:.73*g.z},1.52,.215*offsetX,.17*offsetY);
 return blendCamera(blendCamera(start,middle,ease(.018,.70,u)),end,ease(.308,.995,u))
}
function tripStyle(j){
 const {initial,zone,note,bridge,local,t,u}=j;
 let detail;
 if(!zone)detail=initial.detail*(1-ease(.04,.89,t));
 else if(local)detail=mix(initial.detail,1,ease(.01,.64,u));
 else detail=initial.detail*(1-ease(0,bridge||.34,t))+ease(.16,.86,u);
 detail=clamp(detail,0,1);
 const old=initial.focus*(1-ease(.01,bridge?bridge*.89:zone ? .39 : .63,t));
 const next=note?ease(local ? .24 : .35,.916,u):0;
 const region=!zone||bridge&&t<bridge?initial.zone:zone;
 const spread=local&&zone===cal?mix(initial.spread,1,ease(.04,.75,u)):
   initial.spread*(1-ease(.02,bridge||.875,t))+(zone===cal?ease(.21,.827,u):0);
 return {zone:region,note:old>.0001?initial.note:note,detail,focus:Math.max(old,next),spread:clamp(spread,0,1)}
}
function noteIndicator(n){
 for(const b of all('.recent [data-note]'))b.classList.toggle('locating',!!n&&+b.dataset.note===n.id)
}
function interruptTrip(){
 if(!journey)return;
 journey=null;goal={...cam};velocity=0;pauseUntil=performance.now()+1300;
 sector=view.detail>.45?view.zone:null;selected=sector&&view.focus>.54?view.note:null;
 settling={from:{...view},to:{zone:sector,note:selected,detail:sector?1:0,focus:selected?1:0,spread:sector===cal?1:0},elapsed:0};
 noteIndicator(null);controls();invalidate()
}
function settleStyle(dt){
 const s=settling;if(!s||drag)return;
 s.elapsed+=dt;
 const k=ease(0,390,s.elapsed);
 if(k===1){view=s.to;settling=null}
 else for(const key of ['detail','focus','spread'])view[key]=mix(s.from[key],s.to[key],k);
 invalidate()
}
function arrive(j){
 if(j!==journey)return;
 journey=null;sector=j.zone;selected=j.note;
 view={zone:sector,note:selected,detail:sector?1:0,focus:selected?1:0,spread:sector===cal?1:0};
 goal={...cam};pauseUntil=performance.now()+480;noteIndicator(null);controls();invalidate();
 if(selected){
   if(j.open)openNote(selected);
   else{preview(selected);notify('已定位 '+selected.name)}
 }else notify(sector?sector.name+'，'+sector.notes.length+' 篇笔记':'已返回全图')
}
function moveTrip(dt){
 const j=journey;
 j.elapsed+=dt;
 j.t=j.skip?1:Math.min(1,j.elapsed/j.duration);
 j.u=clamp((j.t-j.bridge)/(1-j.bridge),0,1);
 if(j.coast&&j.elapsed<470)travel+=j.coast*dt*.001*(1-ease(0,.47,j.elapsed*.001));
 cam=tripCamera(j);view=tripStyle(j);invalidate();
 if(j.t===1)arrive(j)
}
function navigate(zone,note=null,open=false,realign=false){
 if(note&&selected===note&&!journey&&panelMode==='preview'&&!open)return;
 if(journey&&journey.note===note&&journey.zone===zone){
   if(open)journey.open=true;
   return
 }
 finishIntro();settling=null;leave();closeSearch();clearTip();
 const local=!!zone&&view.zone===zone&&view.detail>.54;
 const p=zone?.p;
 const outside=p&&(p.x<30||p.x>W-30||p.y<20||p.y>H-30);
 const bridge=zone&&!local&&(view.detail>.04||cam.scale>1.58||outside) ? .353 : 0;
 const duration=1000*tuning.locate*(!zone ? .584 : local ? .525 : bridge ? 1.33 : !note ? .76 : 1);
 const from={...cam};
 if(realign)from.yaw=Math.atan2(sin(from.yaw),cos(from.yaw));
 journey={zone,note,open,initial:{...view},from,local,realign,duration,bridge,t:0,u:0,elapsed:0,skip:reduce&&!play,
          coast:play&&!sector?velocity*tuning.motion:0};
 velocity=0;goal={...cam};noteIndicator(note);controls();invalidate();
 if(zone)notify('正在定位 '+zone.name+(note?'，'+note.name:''));
 if(journey.skip)moveTrip(0)
}
function clearTip(){bubble.hidden=true;hover=null;canvas.style.cursor='grab';invalidate()}
function controls(){
 const zone=journey?journey.zone:sector,note=journey?journey.note:selected;
 $('.meta').hidden=!!zone;$('.navback').hidden=!zone;
 if(zone){
   $('.navback').innerHTML=icon('arrow-left','←')+'<span class="cut">'+(note?esc(zone.name):'全部文件夹')+'　/　<span class="destination">'+esc(note?note.name:zone.name)+'</span>'+(note?'':' · '+zone.notes.length+' 篇')+'</span>';
   $('.navback').setAttribute('aria-label',journey?'取消定位，返回全图':note?'返回'+zone.name:'返回全部文件夹')
 }
 $('.rail.left').innerHTML=tool('month','打开日历','calendar-days','▦')+tool('calendar','日记时间线','history','◷');
 $('.rail.right').innerHTML=tool('in','放大','plus','＋')+tool('out','缩小','minus','−')+'<div class="divider"></div>'+tool('home','回到全局','scan','⊙')+tool('motion',play?'暂停运镜':'继续运镜',play?'pause':'play',play?'Ⅱ':'▷');
 $('.corner').innerHTML='<button class="label-switch" data-do="labels" aria-pressed="'+labelsOn+'" data-tooltip="'+(labelsOn?'隐藏名称':'显示名称')+'">'+icon(labelsOn?'eye':'eye-off',labelsOn?'◉':'○')+'<span>名称</span></button><button class="label-switch" data-do="attachments" aria-pressed="'+attachments+'" data-tooltip="'+(attachments?'隐藏附件':'显示附件')+'">'+icon('paperclip','▤')+'<span>附件</span></button><button class="reset-net" data-do="restore">'+icon('network','⌘')+'还原布局</button>'+tool('replay','重播启动动画','rotate-ccw','↺')+tool('focus',shell.classList.contains('focus')?'显示概览':'沉浸模式',shell.classList.contains('focus')?'minimize':'maximize','⛶');
 uiIcons()
}
function resetView(restart=false){
 previousTap=null;
 if(!restart){navigate(null,null,false,true);return}
 leave();closeSearch();clearTip();sector=null;selected=null;journey=null;settling=null;view=globalView();noteIndicator(null);controls();
 intro=0;elapsed=0;travel=0;phase=0;flow=0;velocity=0;skyAngle=0;pauseUntil=0;lastTime=0;
 cam=neutral();goal=neutral();chromeAt(0);paint()
}
function chooseGroup(g){
 if(!g)return;
 if(!g.notes.length&&g.files.length&&!attachments)attachments=true;
 navigate(g)
}
function chooseNote(n,open=false){
 if(n?.id<0)return open?openNote(n):plugin.show(false,n.file);
 if(n)navigate(n.g,n,open)
}
function back(){
 if(!results.hidden){closeSearch();return}
 if(journey){navigate(null);return}
 if(!panel.hidden&&panelMode!=='preview'){hidePanel();return}
 if(selected){chooseGroup(sector);return}
 if(sector){resetView();return}
 if(intro<1)finishIntro();else resetView()
}
function zoom(amount,x=base.x,y=base.y){
 interruptTrip();
 finishIntro();const prev=goal.scale;goal.scale=clamp(prev*amount,.52,5.6);let m=goal.scale/prev;
 goal.panX=(goal.panX+base.x+shot.dx-x)*m+x-base.x-shot.dx;
 goal.panY=(goal.panY+base.y+shot.dy-y)*m+y-base.y-shot.dy;invalidate();pauseUntil=performance.now()+1800;clearTip()
}
function action(id){
 if(journey&&['files','recent','tracker','tasks','copilot'].includes(id))interruptTrip();
 if(panelMode&&id===panelMode){hidePanel();return}
 if(id!=='replay')finishIntro();
 switch(id){
  case 'skip':finishIntro();break;
  case 'restore':restoreLayout();break;
  case 'labels':labelsOn=!labelsOn;controls();invalidate();break;
  case 'attachments':attachments=!attachments;clearTip();controls();invalidate();break;
  case 'replay':resetView(true);break;
  case 'focus':hidePanel();shell.classList.toggle('focus');controls();break;
  case 'motion':play=!play;pauseUntil=0;clearTip();controls();break;
  case 'today':{const f=stats.dailyPath&&app.vault.getAbstractFileByPath(stats.dailyPath);if(f)plugin.open(f,session);break}
  case 'month':plugin.showCalendar();break;
  case 'calendar':
    if(cal)chooseGroup(cal);
    else new Notice('尚无日记，创建日记后可在此查看时间线。');
    break;
  case 'recent':recentPanel();break;
  case 'copilot':plugin.reveal('copilot-chat-view',session);break;
  case 'explorer':plugin.reveal('file-explorer',session);break;
  case 'exit':plugin.hide();break;
  case 'tracker':trackerPanel();break;
  case 'tasks':tasksPanel();break;
  case 'home':resetView();break;
  case 'leave':leave();break;
  case 'back':back();break;
  case 'close':if(panelMode==='preview')chooseGroup(sector);else hidePanel();break;
  case 'in':zoom(1.24);break;
  case 'out':zoom(.805);break
 }
}
root.addEventListener('click',e=>{
 const t=e.target.closest('button');
 if(!t){const unit=e.target.closest('.unit');if(unit)action(unit.querySelector('.unit-title').dataset.do);return}const d=t.dataset;
 if(!t.closest('.lookup'))closeSearch();
 if(d.do){
   if(d.do==='tracker'&&e.target.dataset.category!==undefined)trackType=+e.target.dataset.category;
   action(d.do)
 }else if(d.note!==undefined){const n=lookupNote(+d.note);if((selected===n||journey?.note===n)&&e.detail===2)openNote(n);else chooseNote(n)}
 else if(d.group!==undefined)chooseGroup(groups[+d.group]);

 else if(d.open!==undefined)openNote(lookupNote(Number(d.open)));
 else if(d.result!==undefined)pickResult(searchHits[+d.result]);
 else if(d.track!==undefined){trackType=+d.track;trackerPanel()}
 else if(d.day!==undefined)selectDay(+d.day);
 else if(d.year!==undefined){
   trackYear=clamp(+d.year?trackYear+Number(d.year):Number(today.slice(0,4)),1000,9999);
   annual=null;weekOffset=null;trackDay=today;trackerPanel()
 }
});
root.addEventListener('change',e=>{
 if(e.target.dataset.task!==undefined)changeTask(Number(e.target.dataset.task))
});
root.addEventListener('pointerdown',e=>{
 if(!e.target.closest('.lookup')&&!results.hidden)closeSearch();
 if(dockModes.includes(panelMode)&&!e.target.closest('.panel,.unit'))hidePanel()
});
document.addEventListener('keydown',e=>{
 if(!session.alive()||plugin.calendarModal||e.isComposing||e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey)return;
 // Obsidian may dismiss a modal in its own capture handler before ours.
 if(e.composedPath().some(n=>n.classList?.contains('modal-container')))return;
 if(document.activeElement!==session.host&&document.activeElement!==document.body)return;
 const pressed=e.composedPath()[0];if(pressed===input||e.key==='Enter'&&pressed.matches('input,button'))return;
 if(!['/','Escape','Enter'].includes(e.key))return;
 if(e.key==='Escape'){e.stopPropagation();e.preventDefault();if(drag)stopGesture();else if(intro<1||journey||!results.hidden||!panel.hidden||selected||sector)back();else plugin.hide();return}
 if(e.key==='/'){e.preventDefault();e.stopPropagation();finishIntro();input.focus()}
 if(e.key==='Enter'&&journey?.note&&(!pressed.closest('button')||pressed.closest('[data-note]'))){
   e.preventDefault();openNote(journey.note);return
 }
 if(e.key==='Enter'&&selected&&panelMode==='preview'&&(!pressed.closest('button')||pressed.closest('[data-note]'))){e.preventDefault();openNote(selected)}
},{capture:true,signal:listeners.signal});
let pointers=new Map(),drag=null,previousTap=null,visible=true;
function local(e){const box=map.getBoundingClientRect();return {x:e.clientX-box.left,y:e.clientY-box.top}}
function hit(p){
 if(!centre)return null;

 const touch=mobile?14:9;
 let item=null,limit=Infinity;
 for(const n of points){
  if(n.p.reveal<.3)continue;
  const radius=touch+Math.min(3,n.p.sz),dx=p.x-n.p.x;
  if(abs(dx)>radius)continue;
  const dy=p.y-n.p.y,d2=dx*dx+dy*dy;
  if(d2>radius*radius)continue;
  const d=sqrt(d2);
  const score=d-.2*n.p.z+(n===selected?-.45:0)-(n.type==='group'&&d<7?4:0);
  if(score<limit){item=n;limit=score}
 }
 if(limit<=5)return item;
 const label=textHits.find(b=>p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h);
 return label?.n||item
}
let tipWidth=0;
function inspect(p){
 if(intro<1||journey)return;
 const n=hit(p);if(!n){if(hover)clearTip();return}

 if(hover!==n){
   hover=n;invalidate();canvas.style.cursor='grab';
   bubble.hidden=false;bubble.textContent=n.name;
   tipWidth=bubble.offsetWidth
 }
 pauseUntil=performance.now()+800;
 bubble.style.left=clamp(p.x+12,6,W-tipWidth-8)+'px';bubble.style.top=clamp(p.y-37,4,H-40)+'px'
}
function tap(n,p){
 const now=performance.now();
 if(previousTap&&now-previousTap.time<390&&dist(p,previousTap.p)<24&&previousTap.n&&['note','file'].includes(previousTap.n.type)){
   openNote(previousTap.n);previousTap=null;return
 }
 previousTap={n,p,time:now};

 if(n){if(n.type==='group')chooseGroup(n);else chooseNote(n);return}
 if(panelMode||selected||sector)back()
}
canvas.addEventListener('contextmenu',e=>e.preventDefault());
// A pointer moves in the camera plane at the grabbed point's depth. Use
// the same inverse projection for short-range, pixel-sized repulsion.
function planeOffset(x,y,depth){
 const {ca,sa,cp,sp,cr,sr}=pose;
 const dx=x/(base.sx*depth),dy=y/(base.sy*depth);
 const a=cr*dx+sr*dy,b=cr*dy-sr*dx;
 return {x:ca*a+sa*sp*b,y:cp*b,z:sa*a-ca*sp*b}
}
function setNeighbours(source){
 const active=activePoints;
 for(const n of affected)n.force=0;
 // Propagate only over visible real edges, never through the decorative web.
 for(const n of source.adj)if(active.has(n)){
   const degree=n.adj.reduce((sum,q)=>sum+Number(active.has(q)),0);
   n.force=.19+.67/Math.sqrt(Math.max(1,degree));affected.add(n)
 }
 for(const n of source.adj)if(n.force)for(const q of n.adj){
   if(q!==source&&active.has(q)&&!q.force){q.force=.085+.09/(1+.29*q.adj.length);affected.add(q)}
 }
 affected.add(source);impulse=source
}
function relax(dt){
 const held=drag?.moved&&drag.target;
 let changed=false;
 if(!impulse&&!restoring)return;
 const radius=mobile?58:109;
 const steps=Math.ceil(dt/10)||1,h=dt*.001/steps;
 const source=impulse,origin=source?.bend;
 const active=activePoints;
 if(held){
   // Evaluate collisions at the latest pointer position, not the last frame.
   const {x,y}=drag.cursor;
   for(const o of points){
     if(o===held||o.g===held||o.force||o.p.reveal<.3)continue;
     if(abs(o.p.x-x)<radius&&abs(o.p.y-y)<radius)affected.add(o)
   }
 }
 for(const o of affected){
   if(o===held)continue;
   let repel;
   if(held&&o.g!==held&&!o.force&&o.p&&o.p.reveal>.3&&active.has(o)){
     const dx=o.p.x-drag.cursor.x,dy=o.p.y-drag.cursor.y,d=hypot(dx,dy);
     if(d<radius){
       const q=(mobile?24:48)*(1-d/radius)**2/Math.max(1,d);
       repel=planeOffset(dx*q,dy*q,o.p.sz)
     }
   }
   const frequency=(o===source?7.5:o.force>.3?15:o.force?10:14)+1.3*sin(o.phase);
   const stiffness=frequency*frequency,damping=frequency*(o===source?1.29:1.49);
   for(const k of axes){
     const target=repel?repel[k]:o.force&&origin?o.force*origin[k]:0;
     let b=o.bend[k],v=o.velocity[k];
     if(reduce||abs(target-b)<.000019&&abs(v)<.00015){
       if(b!==target)changed=true;
       o.bend[k]=target;o.velocity[k]=0;continue
     }
     for(let i=0;i<steps;i++){
       v+=((target-b)*stiffness-v*damping)*h;
       b+=v*h
     }
     o.bend[k]=b;o.velocity[k]=v;changed=true
   }
 }
 if(changed)invalidate();
 else if(!held){
   for(const o of affected)o.force=0;
   affected.clear();impulse=null;restoring=false
 }
}
function startPull(op){
 const n=op.target;previousTap=null;Object.assign(goal,cam);
 op.before={...n.bend};op.grip={...n.p};op.depth=n.p.sz;
 op.direction=vec();op.time=performance.now();n.velocity=vec();
 setNeighbours(n)
}
function pull(op,p){
 const n=op.target;
 const x=clamp(op.grip.x+p.x-op.p.x,8,W-8),y=clamp(op.grip.y+p.y-op.p.y,8,H-8);
 op.cursor={x,y};
 const delta=planeOffset(x-op.grip.x,y-op.grip.y,op.depth);
 const now=performance.now(),dt=clamp((now-op.time)*.001,.002,.1);
 for(const k of axes){
   const next=op.before[k]+delta[k],speed=clamp((next-n.bend[k])/dt,-.8,.8);
   op.direction[k]=mix(op.direction[k],speed,1-Math.exp(-dt/.041));n.bend[k]=next
 }
 op.time=now;invalidate()
}
function endPull(abort=false){
 if(!drag?.moved||!drag.target||!drag.before)return;
 const n=drag.target;
 if(abort){
   Object.assign(n.bend,drag.before);impulse=null;restoring=true
 }else{
   // Let the rest arrangement yield a little. Keep screen positions
   // continuous on release, then allow every file to settle with inertia.
   const retained=reduce?1:.68,carry=performance.now()-drag.time<100;
   for(const k of axes){
     const stay=retained*n.bend[k];
     for(const q of affected)if(q===n||q.force){
       const delta=q===n?stay:q.force*stay;
       q.shift[k]+=delta;q.bend[k]-=delta
     }
     n.velocity[k]=!reduce&&carry?drag.direction[k]:0
   }
   notify(n.name+' 已移动')
 }
 previousTap=null;invalidate();pauseUntil=performance.now()+1250
}
function stopGesture(){
 endPull(true);pointers.clear();drag=null;previousTap=null;clearTip()
}
canvas.addEventListener('pointerdown',e=>{
 if(e.button!==0&&e.button!==2)return;
 if(intro<1){finishIntro();paint();return}
 if(journey)interruptTrip();
 const p=local(e);pointers.set(e.pointerId,p);canvas.setPointerCapture(e.pointerId);
 clearTip();canvas.style.cursor='grabbing';
 if(pointers.size===2){
    endPull();const [a,b]=[...pointers.values()];drag={pinch:Math.max(1,dist(a,b)),moved:true};return
 }
 if(pointers.size>2)return;
 const pan=e.button===2||e.shiftKey;
 drag={p,last:p,moved:false,target:pan?null:hit(p),pan,threshold:e.pointerType==='touch'?7:4};
 pauseUntil=performance.now()+1800
});
function moveGesture(e){
 const p=local(e);
 if(!pointers.has(e.pointerId)){if(e.pointerType!=='touch'&&!drag)inspect(p);return}
 pointers.set(e.pointerId,p);
 if(!drag)return;
 if(drag.pinch){
   if(pointers.size===2){
      const [a,b]=[...pointers.values()],d=Math.max(1,dist(a,b));zoom(d/drag.pinch,(a.x+b.x)/2,(a.y+b.y)/2);drag.pinch=d
   }return
 }
 if(!drag.moved&&dist(p,drag.p)<drag.threshold)return;
 if(!drag.moved){previousTap=null;if(drag.target)startPull(drag)}
 const dx=p.x-drag.last.x,dy=p.y-drag.last.y;drag.moved=true;drag.last=p;
 if(drag.target)pull(drag,p);
 else if(drag.pan){goal.panX+=dx;goal.panY+=dy}
 else{goal.yaw+=dx*.007;goal.pitch=clamp(goal.pitch-dy*.007,-1.5,1.5)}
 pauseUntil=performance.now()+1400;invalidate()
}
canvas.addEventListener('pointermove',moveGesture);
function release(e){
 if(!pointers.has(e.pointerId))return;
 if(e.type==='pointerup'&&!drag?.pinch)moveGesture(e);
 const was=drag;
 endPull(e.type!=='pointerup');pointers.delete(e.pointerId);if(pointers.size===0){drag=null;invalidate()}
 canvas.style.cursor='grab';
 if(e.type==='pointerup'&&was&&!was.moved&&!was.pan)tap(was.target,local(e))
}
canvas.addEventListener('pointerup',release);canvas.addEventListener('pointercancel',release);
canvas.addEventListener('lostpointercapture',e=>{if(pointers.has(e.pointerId))stopGesture()});
canvas.addEventListener('pointerleave',()=>{if(!drag)clearTip()});
window.addEventListener('blur',()=>{if(drag)stopGesture()},{signal:listeners.signal});
canvas.addEventListener('wheel',e=>{if(drag?.target){e.preventDefault();e.stopImmediatePropagation()}},{passive:false,capture:true});
canvas.addEventListener('wheel',e=>{e.preventDefault();const p=local(e);zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-140,140)*.0019),p.x,p.y)},{passive:false});
// Wake on a visual change. A stationary graph, a search or a dock panel
// has no frame loop. Input preempts the decorative motion timer.
let lastTime=0,frame=0,delay=0,painting=false;
const keys=Object.keys(cam);
const ready=()=>root.isConnected&&session.alive()&&!session.calendarOpen&&visible&&!document.hidden;
const drifting=()=>play&&!drag&&!hover&&!panelMode&&results.hidden;
function invalidate(){
 dirty=true;
 if(painting||frame||!ready())return;
 if(delay){clearTimeout(delay);delay=0}
 frame=requestAnimationFrame(step)
}
function step(now){
 frame=0;
 if(!ready())return;
 painting=true;
 try{advance(now)}finally{painting=false}
 if(!ready())return;
 if(dirty||journey||intro<1||impulse||restoring||settling||keys.some(key=>cam[key]!==goal[key])){
   frame=requestAnimationFrame(step)
 }else if(drifting()){
   // Target ~30 fps at rest, including on high refresh displays. Real
   // gestures and flights immediately return to display cadence.
   const wait=Math.max(0,24-(performance.now()-now));
   delay=setTimeout(()=>{delay=0;if(ready())frame=requestAnimationFrame(step)},wait)
 }else lastTime=0
}
function advance(now){
 if(lastTime&&!drag&&now-lastTime<12)return;
 const elapsedMs=lastTime?Math.min(600,now-lastTime):0,dt=Math.min(86,elapsedMs);lastTime=now;
 relax(dt);
 settleStyle(dt);
 if(journey){
   moveTrip(elapsedMs);
   paint();dirty=false;return
 }
 // File motion has its own clock even while the global camera is
 // stationary in a cluster. Freeze it during targeting and point drags.
 if(play&&!drag&&!hover&&!panelMode&&results.hidden){
   flow+=dt*.001*tuning.motion;invalidate()
 }
 if(intro<1){
    elapsed+=elapsedMs*.001;intro=clamp(elapsed/INTRO_SECONDS,0,1);invalidate();
    chromeAt(intro);
    phase+=dt*.001;
    if(play){velocity=ramp(.86,1,intro);travel+=dt*.001*tuning.motion*velocity}
 }else if(play&&!drag&&!sector&&now>pauseUntil&&!hover&&!panelMode&&results.hidden){
    velocity+=(1-velocity)*(1-Math.exp(-dt/470));
    const tick=dt*.001*tuning.motion*velocity;
    travel+=tick;phase+=tick;invalidate()
 }else{
    velocity=0
 }
 const speed=reduce?1:1-Math.exp(-dt/(drag?42:115));
 for(const key of keys){
   const diff=goal[key]-cam[key];
   if(abs(diff)<.00009)cam[key]=goal[key];else {cam[key]+=diff*speed;invalidate()}
 }
 if(dirty){paint();dirty=false}
}
function syncVisibility(){
 clearTimeout(delay);delay=0;
 if(frame)cancelAnimationFrame(frame);
 frame=0;lastTime=0;
 if(ready()){frame=requestAnimationFrame(step)}
}
document.addEventListener("visibilitychange",syncVisibility,{signal:listeners.signal});
session.updateLinks=()=>{if(session.alive()){reindex();invalidate()}};
session.dispose(()=>{
 clearTimeout(delay);cancelAnimationFrame(frame);
 canvas.width=canvas.height=0;
 if(bg)bg.width=bg.height=0;
 if(still)still.width=still.height=0;
 still=stillView=null;
 sprites.clear()
});
const ro=new ResizeObserver(()=>{if(abs(map.clientWidth-W)>.6||abs(map.clientHeight-H)>.6)resize()});ro.observe(map);session.dispose(()=>ro.disconnect());
const io=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;invalidate();syncVisibility()});io.observe(root);session.dispose(()=>io.disconnect());
session.syncVisibility=syncVisibility;
session.home=()=>{closeSearch();hidePanel();resetView()};
session.locate=file=>{const n=byPath.get(file?.path);if(n)chooseNote(n)};
refreshRecent();resize();controls();chromeAt(intro);paint();watchDaily();
if(!frame)frame=requestAnimationFrame(step);
}
