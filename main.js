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
   this.graphIcon=this.addRibbonIcon('waypoints','Lyra · 知识图谱',()=>this.toggle());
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
     this.hide();
     await lyraOpenFile(this,file)
   }catch(e){
     new Notice('Obsidian 无法打开这个文件。');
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
  const index=dayIndex||lyraCatalog(vault).dates(folder);
  const files=dates.map(day=>{
    const path=index.get(day);
    return path?find(path):null;
  });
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
function lyraRecentFiles(files,rank){
 const top=[];
 for(const file of files){
   if(file.extension.toLowerCase()!=='md')continue;
   let i=top.length;
   while(i>0){
     const previous=top[i-1];
     if(previous.stat.mtime>file.stat.mtime)break;
     if(previous.stat.mtime===file.stat.mtime&&(!rank||rank.get(previous)<rank.get(file)))break;
     i--;
   }
   if(i===10)continue;
   top.splice(i,0,file);
   if(top.length>10)top.pop()
 }
 return top
}
const NEXUS_TEMPLATE="<div id=\"lazyx-nexus\" lang=\"zh-CN\" aria-label=\"Lyra 知识图谱\">\n<style>\n#lazyx-nexus{\n  --ice:#c5c6cb;--lit:#f2f3f8;--pale:#a5a6ab;--violet:#a7a8ad;--edge:#afb0b524;--glaze:#0c0c0ef5;\n  position:relative;isolation:isolate;overflow:hidden;container-type:inline-size;color-scheme:dark;\n  font:14px/1.5 \"Segoe UI\",\"Microsoft YaHei UI\",\"PingFang SC\",sans-serif;color:var(--lit);background:#040404;\n  -webkit-font-smoothing:antialiased;text-align:left;letter-spacing:normal\n}\n#lazyx-nexus *{box-sizing:border-box}\n#lazyx-nexus .shell [hidden]{display:none}\n#lazyx-nexus :is(h1,h2,h3,p){margin:0;color:inherit}\n#lazyx-nexus button,#lazyx-nexus input{font:inherit;letter-spacing:inherit;line-height:1.4;color:inherit;border:0;box-shadow:none;min-width:0;margin:0;background:transparent}\n#lazyx-nexus button{display:inline-flex;align-items:center;justify-content:center;gap:7px;text-align:left;cursor:pointer;transition:background-color .18s,color .18s;user-select:none;padding:0;white-space:normal;border-radius:7px}\n#lazyx-nexus button:hover{color:var(--ice);background:#acadb216}\n#lazyx-nexus button:focus-visible,#lazyx-nexus input:focus-visible{outline:2px solid var(--ice);outline-offset:1px}\n#lazyx-nexus svg.lucide{width:17px;height:17px;stroke-width:1.65;flex:none}\n#lazyx-nexus .ico{display:inline-grid;place-items:center;width:19px;height:19px;flex:none}\n#lazyx-nexus .ico i:before{content:attr(data-alt);font:17px/1 \"Segoe UI Symbol\",sans-serif}\n#lazyx-nexus .ico i{display:inline-grid;place-items:center}\n#lazyx-nexus .digits{font-variant-numeric:tabular-nums}\n#lazyx-nexus .mono{font-family:Consolas,\"SFMono-Regular\",monospace;letter-spacing:.06em}\n#lazyx-nexus .flex{display:flex;align-items:center;gap:8px}\n#lazyx-nexus .split{display:flex;align-items:center;justify-content:space-between;gap:8px}\n#lazyx-nexus .dim{color:var(--pale);font-size:12px}\n#lazyx-nexus .cyan{color:var(--ice)}\n#lazyx-nexus .cut{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n#lazyx-nexus .shell{position:relative;display:flex;flex-direction:column;height:clamp(665px,68cqw,1020px);background:#040404;overflow:hidden}\n#lazyx-nexus:fullscreen .shell{height:100dvh}\n#lazyx-nexus .top{position:relative;z-index:9;display:grid;align-items:center;grid-template-columns:1fr minmax(225px,34%) 1fr;gap:15px;padding:0 24px;height:72px;flex:none;background:linear-gradient(#08080aeb,#070707bf);border-bottom:1px solid var(--edge)}\n#lazyx-nexus .brand{justify-self:start;gap:10px;text-align:left}\n#lazyx-nexus .brand:hover{background:transparent}\n#lazyx-nexus .brand-mark{width:39px;height:39px;background:radial-gradient(circle,#bebfc425,transparent 73%);display:grid;place-items:center;color:var(--ice);filter:drop-shadow(0 0 7px #96979c8a)}\n#lazyx-nexus .brand-mark svg.lucide{height:34px;width:34px;stroke-width:1.35}\n#lazyx-nexus .brand-mark i:before{font-size:32px}\n#lazyx-nexus .word{display:block;font:650 20px/1.2 \"Segoe UI\",Arial,sans-serif;letter-spacing:.21em;color:#f9faff}\n#lazyx-nexus .vault{display:block;font:11px/1.55 Consolas,monospace;color:#a8a9ae;letter-spacing:.075em}\n#lazyx-nexus .lookup{position:relative}\n#lazyx-nexus .inputWrap{height:38px;border-radius:9px;background:#0e0e10c4;display:flex;gap:10px;align-items:center;padding:0 12px;border:1px solid #bfc0c538;color:#9e9fa4}\n#lazyx-nexus .inputWrap:focus-within{border-color:#bebfc4aa;box-shadow:0 0 14px #82838826}\n#lazyx-nexus .inputWrap input{padding:0;width:100%;height:100%;color:var(--lit);outline:none;font-size:13px}\n#lazyx-nexus .inputWrap input::placeholder{color:#9e9fa4}\n#lazyx-nexus .key{padding:0 5px;min-width:18px;border-radius:4px;border:1px solid #b9babf42;background:#b6b7bc0d;text-align:center;color:#a5a6ab;font:12px/18px Consolas,monospace}\n#lazyx-nexus .topright{display:flex;align-items:center;justify-self:end;gap:19px}\n#lazyx-nexus .clock{text-align:right;display:grid;gap:1px}\n#lazyx-nexus #nxTime{font:500 20px/1.15 Consolas,monospace;letter-spacing:.06em;color:#f6f7fc}\n#lazyx-nexus #nxDate{font:11px/1.5 \"Segoe UI\",sans-serif;color:#adaeb3;white-space:nowrap;letter-spacing:.03em}\n#lazyx-nexus .demoTag{font:11px/1.55 Consolas,monospace;display:flex;align-items:center;gap:6px;letter-spacing:.085em;color:#bbbcc1}\n#lazyx-nexus .demoTag:before{content:\"\";width:5px;height:5px;border-radius:50%;background:#c7c8cd;box-shadow:0 0 8px #c7c8cd}\n#lazyx-nexus .map{flex:1;position:relative;isolation:isolate;min-height:0;background:radial-gradient(ellipse at 45% 50%,#111113,transparent 74%),#040404}\n#lazyx-nexus canvas{display:block;position:absolute;width:100%;height:100%;inset:0;touch-action:none;user-select:none}\n#lazyx-nexus #nxSpace{cursor:grab}\n#lazyx-nexus .labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}\n#lazyx-nexus .world-label{position:absolute;left:0;top:0;will-change:transform;pointer-events:auto;white-space:nowrap;gap:5px;padding:3px 7px;text-shadow:0 1px 4px #050505,0 1px 10px #050505,0 0 15px var(--accent);font-size:14px;font-weight:500;letter-spacing:.025em;color:#f5f6fb;background:radial-gradient(ellipse,#070707cc,transparent 76%)}\n#lazyx-nexus .world-label:hover{color:var(--accent);background:#09090bda}\n#lazyx-nexus .world-label .pip{width:5px;height:5px;box-shadow:0 0 7px var(--accent);background:var(--accent);transform:rotate(45deg);flex:none}\n#lazyx-nexus .world-label .num{color:var(--accent);font:11px/1.2 Consolas,monospace;letter-spacing:0}\n#lazyx-nexus .world-label.today{font-size:12px;color:#e5e6eb;background:#19191bb3;border:1px solid #bbbcc155;border-radius:20px;padding:3px 9px}\n#lazyx-nexus .meta{position:absolute;left:23px;top:17px;display:flex;align-items:center;gap:14px;pointer-events:none;color:#c1c2c7;font-size:12px}\n#lazyx-nexus .meta div{display:flex;align-items:center;gap:6px}\n#lazyx-nexus .meta .ico{color:#acadb2}\n#lazyx-nexus .meta b{font:500 15px/1.4 Consolas,monospace;color:#f3f4f9}\n#lazyx-nexus .meta .sep{width:1px;height:12px;background:#90919655}\n#lazyx-nexus .navback{position:absolute;top:12px;left:20px;background:#0e0e10ed;color:#e4e5ea;border:1px solid #8081864a;padding:6px 10px;font-size:13px}\n#lazyx-nexus .rail{position:absolute;top:50%;transform:translateY(-50%);background:linear-gradient(140deg,#12121494,#09090ba8);border:1px solid #c6c7cc28;border-radius:13px;display:flex;flex-direction:column;align-items:center;padding:4px;color:#bbbcc1;gap:3px}\n#lazyx-nexus .rail.left{left:17px}\n#lazyx-nexus .rail.right{right:17px}\n#lazyx-nexus .rail .divider{width:18px;height:1px;background:var(--edge);margin:2px auto}\n#lazyx-nexus .round{width:34px;height:34px;flex:none;color:#bdbec3}\n#lazyx-nexus .round.active{color:var(--ice);background:#999a9f24}\n#lazyx-nexus .rail .round:is(:hover,.active){color:var(--ice);background:#b4b5ba1f}\n#lazyx-nexus .corner{position:absolute;right:20px;top:10px;display:flex;align-items:center;gap:5px}\n#lazyx-nexus .corner button{font-size:12px;color:#babbc0}\n#lazyx-nexus .corner .reset-net{border:1px solid #a8a9ae38;padding:5px 9px;background:#0b0b0dbd;gap:5px}\n#lazyx-nexus .reset-net .lucide{width:14px;height:14px}\n#lazyx-nexus .labels .world-label{pointer-events:none;color:#dcdde2;font-weight:400;letter-spacing:.02em;font-size:13px;\n background:none;text-shadow:0 1px 4px #0a0a0c,0 0 8px #0a0a0c,0 0 12px #09090b;padding:2px 6px;gap:0}\n#lazyx-nexus .labels .world-label .pip,#lazyx-nexus .labels .world-label .num{display:none}\n#lazyx-nexus .labels .world-label.today{color:#e5e6eb;border:none;background:none;font-size:12px}\n#lazyx-nexus .labels .world-label.picked{color:#fff;background:#0c0c0ed6}\n#lazyx-nexus .corner .label-switch{display:inline-flex;align-items:center;gap:5px;padding:5px 7px;color:#bfc0c5}\n#lazyx-nexus .corner .label-switch[aria-pressed=\"false\"]{color:#94959a}\n#lazyx-nexus .corner .label-switch .ico,#lazyx-nexus .corner .label-switch .lucide{width:15px;height:15px}\n@container (max-width:565px){\n #lazyx-nexus .corner .label-switch span:last-child{display:none}\n #lazyx-nexus .labels .world-label{font-size:12px}\n}\n#lazyx-nexus .labels .world-label.picked{color:var(--accent);background:#0c0c0ecc}\n@container (max-width:440px){\n #lazyx-nexus .corner .reset-net{padding:5px 6px}\n #lazyx-nexus .corner .reset-net .ico{display:none}\n #lazyx-nexus .navback:not([hidden])~.corner .reset-net{display:none}\n}\n#lazyx-nexus .world-label{background:radial-gradient(ellipse,#060606e6 11%,#06060680 58%,transparent 79%);text-shadow:0 2px 3px #040404,0 0 7px #060606,0 0 14px var(--accent)}\n@container (max-width:520px){\n #lazyx-nexus .corner{gap:0;right:5px}\n #lazyx-nexus .meta .ico{display:none}\n}\n#lazyx-nexus .hint{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);color:#909196;display:flex;align-items:center;gap:15px;white-space:nowrap;font-size:11px;pointer-events:none;text-shadow:0 1px 4px #040404}\n#lazyx-nexus .hint span{display:flex;align-items:center;gap:4px}\n#lazyx-nexus .hint .lucide{width:14px;height:14px}\n#lazyx-nexus .skip{position:absolute;bottom:10px;right:16px;font-size:12px;color:var(--ice);padding:6px 10px;background:#111113}\n#lazyx-nexus .dock{position:relative;display:grid;grid-template-columns:.9fr 1.14fr 1fr;gap:0;background:linear-gradient(108deg,#0c0c0e,#0a0a0c 50%,#0b0b0d);border-top:1px solid #b2b3b835;padding:16px 0 17px;flex:none;box-shadow:0 -5px 35px #04040433}\n#lazyx-nexus .dock:before{content:\"\";position:absolute;top:-1px;height:1px;background:linear-gradient(90deg,transparent,#b4b5ba88,#8a8b9088,transparent);left:14%;right:14%}\n#lazyx-nexus .unit{padding:0 clamp(14px,2.4cqw,36px);min-width:0}\n#lazyx-nexus .unit+.unit{border-left:1px solid #b8b9be20}\n#lazyx-nexus .unit-title{width:100%;justify-content:space-between;font-weight:500;color:#e8e9ee;font-size:13px;margin-bottom:10px}\n#lazyx-nexus .unit-title .en{color:#98999e;font:11px/1.3 Consolas,monospace;letter-spacing:.1em}\n#lazyx-nexus .unit-title .ico{color:#8d8e93}\n#lazyx-nexus .unit-title svg.lucide{width:15px;height:15px}\n#lazyx-nexus .summary{display:flex;align-items:center;gap:clamp(10px,2cqw,30px);height:80px}\n#lazyx-nexus .donut{display:grid;place-items:center;position:relative;height:66px;aspect-ratio:1;flex:none}\n#lazyx-nexus .donut svg{position:absolute;inset:0;display:block;width:100%;height:100%}\n#lazyx-nexus .donut span{font:500 16px Consolas,monospace;color:#f3f4f9}\n#lazyx-nexus .twoStats{display:grid;grid-template-columns:auto auto;align-items:center;gap:8px clamp(8px,1.4cqw,23px);font-size:12px;color:var(--pale)}\n#lazyx-nexus .twoStats b{font:500 17px/1.4 Consolas,monospace;letter-spacing:-.04em;color:#f5f6fb;white-space:nowrap}\n#lazyx-nexus .twoStats small{font:12px \"Segoe UI\",sans-serif;color:#c7c8cd}\n#lazyx-nexus .micro{display:grid;width:100%;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;align-items:center;font-size:11px;color:#babbc0;cursor:pointer}\n#lazyx-nexus .strip{display:grid;gap:3px}\n#lazyx-nexus .cell{display:block;background:var(--cell);border-radius:2px;height:11px;min-width:0}\n#lazyx-nexus .recent{display:grid;gap:2px}\n#lazyx-nexus .recent button{font-size:12px;gap:7px;padding:3px 0;justify-content:flex-start;color:#d0d1d6;max-width:100%;min-width:0}\n#lazyx-nexus .recent .ico{width:15px;height:15px;color:#98999e}\n#lazyx-nexus .recent svg.lucide{width:14px;height:14px}\n#lazyx-nexus .recent time{color:#9d9ea3;margin-left:auto;flex:none;font-size:11px}\n\n#lazyx-nexus .brand{gap:12px}\n#lazyx-nexus .lyra-symbol{display:flex;gap:8px;align-items:center}\n#lazyx-nexus .lyra-symbol svg{stroke:none;fill:#f6f7fc}\n#lazyx-nexus .lyra-icon{width:28px;height:28px;overflow:visible}\n#lazyx-nexus .lyra-type{width:59px;height:24px;transform:translateY(2px)}\n#lazyx-nexus[data-desk] .lyra-symbol,#lazyx-nexus[data-desk] .shell .topright .return{display:none}\n@media(min-width:1041px){#lazyx-nexus[data-desk] .clock #nxTime{display:none}}\n#lazyx-nexus[data-desk] .vault{font:500 13px 'Segoe UI',sans-serif;letter-spacing:.04em}\n#lazyx-nexus[data-desk] .shell .top{background:#0d0d0fde}\n@container(min-width:676px){#lazyx-nexus[data-desk] .shell .top{height:57px}}\n@container(max-width:860px){#lazyx-nexus:not([data-desk]) .shell .vault{display:none}}\n#lazyx-nexus .shell .map .labels [data-home-node]{font-weight:600;color:#f5f6fa;font-size:14px;letter-spacing:.09em;padding:3px 8px;border-radius:7px;background:#0e10158c}\n#lazyx-nexus .home-count{margin:10px 0 13px;color:#b7bbc6;font-size:13px}\n#lazyx-nexus .home-preview .home-folders{padding:9px 0;margin:12px 0 4px}\n#lazyx-nexus .home-preview .rowBtn{padding:8px 5px}\n</style>\n<style>\n#lazyx-nexus .floater{position:absolute;box-shadow:0 16px 50px #03030391,0 0 32px #5a5b5e1c;background:linear-gradient(150deg,#121214f9,#0a0a0cfc);border:1px solid #b1b2b74a;border-radius:14px;z-index:6;padding:16px;font-size:13px;overflow:auto;scrollbar-width:thin;scrollbar-color:#535457 transparent;overscroll-behavior:contain}\n#lazyx-nexus .panel{left:70px;width:min(310px,calc(100% - 85px));top:50%;transform:translateY(-50%);max-height:calc(100% - 30px)}\n#lazyx-nexus .panel.rhs{left:auto;right:18px}\n#lazyx-nexus .panel.wide{width:min(414px,calc(100% - 80px));left:50%;transform:translate(-50%,-50%)}\n#lazyx-nexus .panel.preview{top:auto;bottom:18px;transform:none;right:18px;left:auto;width:min(280px,calc(100% - 40px))}\n#lazyx-nexus .panel h2{font-size:16px;font-weight:500;overflow-wrap:anywhere}\n#lazyx-nexus .panel p{font-size:13px;line-height:1.8;color:#cecfd4;margin:10px 0 14px;overflow-wrap:anywhere}\n#lazyx-nexus .cap{font:11px/1.5 Consolas,monospace;letter-spacing:.14em;color:var(--ice);text-transform:uppercase}\n#lazyx-nexus .panel-head{margin-bottom:10px}\n#lazyx-nexus .panel-head button{width:27px;height:27px}\n#lazyx-nexus .panel-head .dim{overflow-wrap:anywhere}\n#lazyx-nexus .rowBtn{display:flex;justify-content:flex-start;padding:9px 7px;gap:9px;width:100%;font-size:13px;min-width:0}\n#lazyx-nexus .rowBtn .ico{color:#aeafb4}\n#lazyx-nexus .rowBtn .trail{margin-left:auto;font-size:11px;flex:none;color:#a4a5aa}\n#lazyx-nexus .rowBtn.active{background:#9d9ea324;color:#dcdde2}\n#lazyx-nexus .rowBtn .dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 9px var(--accent);margin-right:4px;flex:none}\n#lazyx-nexus .cta{display:flex;width:100%;background:linear-gradient(100deg,#5e5f624d,#5a5b5e42);color:#d8d9de;padding:9px;border:1px solid #bcbdc240}\n#lazyx-nexus .section{margin:13px 0 5px;border-top:1px solid #babbc023;padding-top:11px}\n#lazyx-nexus .chip{padding:5px 10px;font-size:12px;background:#92939818;line-height:1.5}\n#lazyx-nexus .chip.sel{color:#d7d8dd;background:#78797e33}\n#lazyx-nexus .chips{display:flex;flex-wrap:wrap;gap:5px;margin:10px 0}\n#lazyx-nexus .task{display:flex;align-items:center;gap:10px;padding:8px 0;cursor:pointer}\n#lazyx-nexus .task input{appearance:auto;accent-color:var(--ice);height:15px;width:15px;flex:none}\n#lazyx-nexus .task input:checked+span{text-decoration:line-through;color:var(--pale)}\n#lazyx-nexus .results{width:max(100%,310px);top:45px;left:50%;transform:translateX(-50%);padding:7px;max-height:360px}\n#lazyx-nexus .results .empty{padding:18px}\n#lazyx-nexus .heat{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,1fr);gap:4px;margin:12px 0 8px}\n#lazyx-nexus .heat button{width:100%;height:17px;background:var(--cell);border-radius:3px}\n#lazyx-nexus .heat button.sel{box-shadow:0 0 0 1px #f2f3f8}\n#lazyx-nexus .trend{width:100%;height:62px;display:block;margin:5px 0 2px}\n#lazyx-nexus .panel.wide{padding:12px 16px}\n#lazyx-nexus .panel.wide .panel-head{margin-bottom:6px}\n#lazyx-nexus .panel.wide .chips{margin:6px 0}\n#lazyx-nexus .panel.wide .section{margin:7px 0 4px;padding-top:7px}\n#lazyx-nexus .panel.wide .heat{margin:7px 0;gap:3px}\n#lazyx-nexus .panel.wide .heat button{height:15px}\n#lazyx-nexus .bubble{position:absolute;pointer-events:none;max-width:calc(100% - 24px);white-space:nowrap;background:#0c0c0eed;color:#f8f9fe;border:1px solid #c5c6cb57;border-radius:7px;padding:6px 9px;font-size:12px;z-index:4}\n#lazyx-nexus .focus .dock,#lazyx-nexus .focus .left,#lazyx-nexus .focus .hint{display:none}\n#lazyx-nexus .screenReader{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;opacity:0;pointer-events:none}\n@container (max-width:855px){\n  #lazyx-nexus .unit-title .en{display:none}\n  #lazyx-nexus .twoStats{display:flex;flex-direction:column;align-items:flex-start;gap:0}\n  #lazyx-nexus .twoStats b{font-size:15px}\n  #lazyx-nexus .unit{padding:0 14px}\n  #lazyx-nexus .dock{grid-template-columns:.83fr 1.14fr 1fr}\n  #lazyx-nexus .topright{gap:10px}\n  #lazyx-nexus .demoTag{font-size:10px}\n  #lazyx-nexus .rail.left{left:10px}#lazyx-nexus .rail.right{right:10px}\n  #lazyx-nexus .world-label{font-size:13px}\n}\n@container (max-width:675px){\n  #lazyx-nexus .top{height:96px;grid-template-columns:1fr auto;gap:4px 10px;padding:6px 14px 8px}\n  #lazyx-nexus .lookup{grid-column:1/-1;order:3}#lazyx-nexus .inputWrap{height:33px}\n  #lazyx-nexus .word{font-size:17px}#lazyx-nexus .brand-mark{width:28px}#lazyx-nexus .brand-mark .lucide{width:28px}\n  #lazyx-nexus #nxTime{font-size:16px}\n  #lazyx-nexus .shell{height:789px}\n  #lazyx-nexus .dock{grid-template-columns:.82fr 1.15fr;row-gap:11px;padding:13px 0 10px}\n  #lazyx-nexus .unit:last-child{grid-column:1/-1;border:0;display:flex;gap:6px;align-items:center;border-top:1px solid var(--edge);padding-top:8px}\n  #lazyx-nexus .unit:last-child .unit-title{width:auto;flex:none;gap:3px;margin:0}\n  #lazyx-nexus .recent{grid-template-columns:1fr 1fr;min-width:0;flex:1}\n  #lazyx-nexus .recent button:nth-child(3),#lazyx-nexus .recent time{display:none}\n  #lazyx-nexus .unit-title{font-size:12px;margin-bottom:6px}\n  #lazyx-nexus .micro{gap:3px 6px}\n  #lazyx-nexus .strip{gap:2px}\n  #lazyx-nexus .donut{height:53px}#lazyx-nexus .donut span{font-size:13px}\n  #lazyx-nexus .rail{transform:none;top:auto;bottom:12px;flex-direction:row;gap:0;padding:2px}\n  #lazyx-nexus .rail .divider{display:none}\n  #lazyx-nexus .hint{display:none}\n  #lazyx-nexus .meta{top:15px;left:13px;gap:9px}\n  #lazyx-nexus .corner{right:10px;top:8px}\n  #lazyx-nexus .skip{bottom:60px}\n  #lazyx-nexus .world-label{font-size:12px;padding:5px}\n  #lazyx-nexus .world-label .num{display:none}\n  #lazyx-nexus .panel,#lazyx-nexus .panel.wide,#lazyx-nexus .panel.rhs,#lazyx-nexus .panel.preview{width:calc(100% - 24px);left:12px;right:auto;bottom:62px;top:auto;transform:none;max-height:calc(100% - 82px)}\n  #lazyx-nexus .panel.preview p{margin:4px 0 10px}\n  #lazyx-nexus .files{display:none}\n  #lazyx-nexus .results{width:100%}\n}\n@container (max-width:410px){\n  #lazyx-nexus .topright .demoTag{display:none}\n  #lazyx-nexus .recent{grid-template-columns:1fr}#lazyx-nexus .recent button:nth-child(2){display:none}\n  #lazyx-nexus .unit{padding:0 9px}\n  #lazyx-nexus .summary{gap:6px}\n  #lazyx-nexus .donut{height:43px}\n  #lazyx-nexus .twoStats b{font-size:13px}\n  #lazyx-nexus .twoStats{font-size:11px}\n  #lazyx-nexus .rail .round{width:33px;height:38px}\n  #lazyx-nexus .rail.left{left:5px}#lazyx-nexus .rail.right{right:5px}\n}\n</style>\n<style>\n#lazyx-nexus .shell{\n --entry-head:0;--entry-dock:0;--entry-tools:0;--entry-stats:0;--entry-hint:0;\n --ride-x:0px;--ride-y:0px;\n}\n#lazyx-nexus .top{opacity:var(--entry-head);transform:translateY(calc((var(--entry-head) - 1)*36px));background:linear-gradient(#08080aeb,#09090bbd)}\n#lazyx-nexus .dock{opacity:var(--entry-dock);transform:translateY(calc((1 - var(--entry-dock))*46px));z-index:2;background:linear-gradient(115deg,#0b0b0def,#0b0b0ddf,#0c0c0ef0)}\n#lazyx-nexus .dock .unit{opacity:var(--entry-unit,1);translate:0 calc((1 - var(--entry-unit,1))*14px)}\n#lazyx-nexus .left,#lazyx-nexus .right{opacity:var(--entry-tools)}\n#lazyx-nexus .rail.left{translate:calc((var(--entry-tools) - 1)*30px + var(--ride-x)) var(--ride-y)}\n#lazyx-nexus .rail.right{translate:calc((1 - var(--entry-tools))*30px + var(--ride-x)) var(--ride-y)}\n#lazyx-nexus .meta,#lazyx-nexus .corner{opacity:var(--entry-stats)}\n#lazyx-nexus .hint{opacity:var(--entry-hint)}\n#lazyx-nexus .shell.entering :is(.top,.dock,.rail,.corner,.meta,.hint,.labels){pointer-events:none}\n#lazyx-nexus .shell.entering .labels button{pointer-events:none}\n#lazyx-nexus .map{overflow:visible}\n#lazyx-nexus .skip{z-index:14;bottom:18px;right:22px;letter-spacing:.04em;display:flex;align-items:center;gap:9px;font-size:12px;background:#0b0b0d9c;color:#dcdde2;padding:8px 13px;border:1px solid #c8c9ce3b;border-radius:24px;}\n#lazyx-nexus .skip svg{width:16px;height:16px;transform:rotate(-90deg)}\n#lazyx-nexus .skip circle:last-child{stroke-dasharray:44;stroke-dashoffset:var(--progress,44)}\n#lazyx-nexus .shell .top,#lazyx-nexus .shell .dock{will-change:transform,opacity}\n#lazyx-nexus .shell.opening .top{transform-origin:50% 0;transform:perspective(840px) translateY(calc((var(--entry-head) - 1)*35px)) rotateX(calc((var(--entry-head) - 1)*18deg))}\n#lazyx-nexus .shell.opening .dock{transform-origin:50% 100%;transform:perspective(840px) translateY(calc((1 - var(--entry-dock))*46px)) rotateX(calc((1 - var(--entry-dock))*21deg))}\n#lazyx-nexus .shell .map .labels .world-label{transition:none;will-change:auto;color:#e9eaef;text-shadow:0 1px 3px #0a0a0c,0 0 5px #0a0a0c,0 0 12px #09090b}\n#lazyx-nexus .shell .map .labels .world-label.today{color:#e2e3e8}\n#lazyx-nexus .shell .map .labels .world-label.picked{color:#fff}\n#lazyx-nexus .shell .recent button.locating{color:#e6e7ec;background:linear-gradient(90deg,#8b8c9127,transparent)}\n#lazyx-nexus .shell .recent button.locating .ico{color:#d2d3d8}\n#lazyx-nexus .shell .navback{max-width:calc(100% - 288px);min-width:0}\n#lazyx-nexus .shell .navback .cut{white-space:nowrap}\n#lazyx-nexus .navback .destination{color:#d7d8dd}\n#lazyx-nexus .map .panel.preview{pointer-events:auto}\n#lazyx-nexus .map .panel.preview,#lazyx-nexus .lazyx-landing{animation:nx-arrival .54s cubic-bezier(.22,.58,.28,1) both}\n@keyframes nx-arrival{from{opacity:0;translate:0 13px}to{opacity:1;translate:0 0}}\n@container (max-width:565px){\n #lazyx-nexus .shell .navback{left:10px;padding:6px 7px;gap:4px;max-width:calc(100% - 175px);font-size:12px}\n}\n@container (max-width:440px){\n #lazyx-nexus .shell .navback{max-width:calc(100% - 116px)}\n}\n@media(prefers-reduced-motion:reduce){\n #lazyx-nexus .map .panel.preview,#lazyx-nexus .lazyx-landing{animation:none}\n}\n#lazyx-nexus .shell .top::after,#lazyx-nexus .shell .dock::after{content:\"\";position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 48% 135% at var(--tide,20%) 10%,#aaabb010,transparent 86%)}\n#lazyx-nexus .shell .top::after{background:radial-gradient(ellipse 33% 135% at calc(100% - var(--tide,20%)) 95%,#babbc013,transparent 80%)}\n#lazyx-nexus .shell .rail .round[data-do=\"motion\"]{color:#dfe0e5}\n#lazyx-nexus .shell.opening .skip{opacity:var(--skip-lit,1)}\n#lazyx-nexus .shell:not(.opening) .skip{display:none}\n#lazyx-nexus .skip:hover{color:#fff;background:#161618}\n@container (max-width:675px){\n #lazyx-nexus .rail.left,#lazyx-nexus .rail.right{translate:0 calc((1 - var(--entry-tools))*18px)}\n #lazyx-nexus .shell>.skip{right:14px;bottom:14px}\n}\n:host{color-scheme:dark;display:block;overflow:hidden;user-select:none}\n#lazyx-nexus,#lazyx-nexus .shell{height:100%;width:100%;outline:none}\n#lazyx-nexus .shell .topright{gap:18px}\n#lazyx-nexus .shell .return{color:#cecfd4;font-size:12px;display:flex;align-items:center;padding:6px 9px;gap:6px;border:1px solid #a4a5aa41}\n#lazyx-nexus .shell .return svg{width:15px;height:15px}\n#lazyx-nexus .excerpt{user-select:text;max-height:10em;overflow:auto}\n#lazyx-nexus .excerpt img{display:block;width:100%;height:100px;object-fit:contain;margin-top:5px}\n#lazyx-nexus .panel .task{overflow-wrap:anywhere}\n#lazyx-nexus .panel .task .ico{flex-shrink:0;color:#c6c7cc}\n#lazyx-nexus .panel .task span{min-width:0}\n#lazyx-nexus .results{max-height:min(52vh,410px)}\n#lazyx-nexus .map .panel.preview{bottom:36px}\n#lazyx-nexus .vault{max-width:23vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n#lazyx-nexus .shell .word,#lazyx-nexus .shell .vault{display:block}\n#lazyx-nexus .ico i:has(svg)::before{display:none;content:none}\n#lazyx-nexus .return i{display:inline-flex;align-items:center}\n#lazyx-nexus .shell #nxQuery{user-select:text;outline:none}\n#lazyx-nexus .shell .rowBtn .trail{max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n#lazyx-nexus .world-label{max-width:230px;overflow:hidden;text-overflow:ellipsis}\n@container(max-width:855px){#lazyx-nexus .shell .topright{gap:4px}#lazyx-nexus .shell .return span{display:none}#lazyx-nexus .shell .return{padding:6px}}\n@container(max-width:675px){#lazyx-nexus .map .panel.preview{bottom:61px;max-height:calc(100% - 103px)}}\n@media(max-height:610px){#lazyx-nexus .dock{padding:8px 0}#lazyx-nexus .dock .unit-title{margin:0}#lazyx-nexus .dock :is(.recent,.summary,.micro){display:none}#lazyx-nexus .top{height:54px}#lazyx-nexus .hint{display:none}}\n@media(max-height:610px) and (max-width:675px){#lazyx-nexus .top{height:91px}}\n\n#lazyx-nexus .dock .unit{cursor:pointer}\n#lazyx-nexus .unit-title[aria-expanded=true]{color:var(--ice)}\n#lazyx-nexus .unit-title[aria-expanded=true] .ico{transform:rotate(135deg)}\n#lazyx-nexus .unit-title .ico{transition:transform .26s}\n#lazyx-nexus .map .panel.atlas-up{width:var(--fly-width);left:var(--fly-left);max-height:calc(100% - 25px);bottom:11px;top:auto;right:auto;transform:none;transform-origin:50% 100%;padding:15px 17px;background:linear-gradient(144deg,#161618f7,#0d0d0ffc 62%,#0e0e10fa);border:1px solid #b2b3b847;box-shadow:0 12px 32px #03030366,0 1px 0 #cfd0d529 inset;z-index:8}\n#lazyx-nexus .atlas-up .cap{font-size:10px;letter-spacing:.15em}\n#lazyx-nexus .atlas-up .panel-head{margin-bottom:8px}\n#lazyx-nexus .panel .atlas-section{font-size:12px;color:#aeafb4;padding:9px 0 4px;margin:7px 0 2px;border-top:1px solid var(--edge);font-weight:500}\n#lazyx-nexus .panel.atlas-up .task{padding:6px 3px;line-height:1.45;border-radius:5px}\n#lazyx-nexus .panel.atlas-up .task:hover{background:#b1b2b712}\n#lazyx-nexus .panel.atlas-up .task input{cursor:pointer}\n#lazyx-nexus .study-time{font-variant-numeric:tabular-nums;font-size:clamp(12px,1.34cqw,18px)}\n#lazyx-nexus .atlas-up.recent-panel .rowBtn{padding-block:8px}\n#lazyx-nexus .atlas-up .section{margin-top:10px;padding-top:10px}\n#lazyx-nexus .atlas-filters{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;margin:6px 0 12px;gap:5px}\n#lazyx-nexus .atlas-filters .chips{margin:0}\n#lazyx-nexus .atlas-years{display:flex;gap:3px;align-items:center}\n#lazyx-nexus .atlas-years button{padding:1px 7px;font-size:20px;color:#c5c6cb}\n#lazyx-nexus .atlas-years [data-year=\"0\"]{font:13px/2 system-ui;color:#ecedf2}\n#lazyx-nexus .atlas-calendar{display:grid;grid-template-columns:auto minmax(0,1fr);gap:9px;margin:7px 0}\n#lazyx-nexus .atlas-weekdays{color:#a5a6ab;font:11px/17px system-ui;padding-top:23px}\n#lazyx-nexus :is(.atlas-chart,.atlas-scroll){position:relative;overflow-x:auto;overflow-y:hidden;overscroll-behavior:contain;scrollbar-color:#66676c #0e0e10;scrollbar-width:thin}\n#lazyx-nexus .atlas-months,#lazyx-nexus .atlas-up .heat{display:grid;grid-template-columns:repeat(var(--weeks),14px);gap:3px;width:max-content;padding:2px}\n#lazyx-nexus .atlas-months{font:11px/17px system-ui;color:#adaeb3}\n#lazyx-nexus .atlas-up .heat{margin:0;padding-bottom:9px;grid-template-rows:repeat(7,14px)}\n#lazyx-nexus .atlas-up .heat button{display:block;width:14px;height:14px;padding:0}\n#lazyx-nexus .atlas-up .heat button:is(.sel,:hover,:focus-visible){outline:1px solid #f1f2f7;outline-offset:0;box-shadow:0 0 6px #bbbcc188}\n#lazyx-nexus .atlas-day{font-size:12px;font-variant-numeric:tabular-nums;min-height:17px}\n#lazyx-nexus .atlas-trend{border-top:2px solid;display:inline-block;width:16px;margin-right:6px;vertical-align:middle}\n#lazyx-nexus .atlas-plot{display:flex;min-width:0}\n#lazyx-nexus .atlas-plot svg{display:block;height:140px;max-width:none;fill:#afb0b5;font:10px system-ui}\n#lazyx-nexus .atlas-scale{flex:none;width:38px}\n#lazyx-nexus .atlas-chart{flex:1;min-width:0}\n#lazyx-nexus .atlas-chart [data-sample]:hover{fill:#cecfd412}\n@container(max-width:675px){\n #lazyx-nexus .map .panel.atlas-up{padding:12px}\n #lazyx-nexus .atlas-filters .chip{padding:5px 7px}\n}\n/* Silver-on-carbon surfaces. Keep the graph visible between the controls. */\n#lazyx-nexus .shell .top{\n background:linear-gradient(180deg,#09090afc,#0c0c0ee6);\n border-bottom:1px solid #efefff17;\n}\n#lazyx-nexus .shell .inputWrap{\n background:linear-gradient(165deg,#161618,#101012);\n border-color:#d2d3dd33;border-radius:20px;\n box-shadow:inset 0 1px #fff1,0 2px 7px #0003;\n color:#c2c4cc;\n}\n#lazyx-nexus .shell .inputWrap:focus-within{\n border-color:#c4c7d394;box-shadow:0 0 0 3px #d1d4e70d\n}\n#lazyx-nexus .shell .rail{\n border-radius:26px;border:1px solid #d4d5dd42;\n background:linear-gradient(158deg,#34353aeb 0%,#121214ee 23%,#09090af2 72%,#26272aec);\n box-shadow:inset 0 1px #fafaff38,0 7px 22px #0007;\n}\n#lazyx-nexus .shell .round{border-radius:50%;color:#c8c9cf}\n#lazyx-nexus .shell .round:is(:hover,.active){color:#fff;background:#e7ebff1a}\n#lazyx-nexus .shell .floater{background:linear-gradient(145deg,#1e1e21fc,#101012fc);border-color:#bfc3ce47;box-shadow:inset 0 1px #fff1,0 14px 40px #0008}\n#lazyx-nexus .shell .dock{\n background:linear-gradient(162deg,#202125ed 0%,#0e0e10f2 27%,#0a0a0cf7 76%,#1d1d21f5);\n box-shadow:inset 0 1px #fff1,0 -7px 36px #0005;\n border:1px solid #dedfeb33;border-bottom:0;\n border-radius:24px 24px 0 0;\n}\n#lazyx-nexus .shell .dock:before{left:3%;right:3%;background:linear-gradient(90deg,transparent,#d8dce670,transparent 45%,#bfc3cf42,transparent)}\n#lazyx-nexus .shell .dock .unit-title{font-weight:550;color:#f5f5f7}\n#lazyx-nexus .shell .en{font-size:10px;letter-spacing:.15em;color:#9a9ca6}\n#lazyx-nexus .shell .cell{border-radius:3px}\n#lazyx-nexus .shell .meta{color:#c6c6cb}\n#lazyx-nexus .shell .map .labels .world-label{font-weight:500;color:#ebebee;text-shadow:0 1px 4px #000,0 0 10px #030304}\n#lazyx-nexus .shell .hint{color:#b3b3bb}\n@container(min-width:861px){\n #lazyx-nexus .shell .dock{margin:0 clamp(14px,1.4cqw,28px)}\n #lazyx-nexus .shell .top{grid-template-columns:1fr minmax(315px,35%) 1fr}\n}\n</style>\n<div class=\"shell\">\n  <header class=\"top\">\n    <button class=\"brand\" data-do=\"home\" aria-label=\"返回知识图谱\">\n      <span class=\"lyra-symbol\"><svg class=\"lyra-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><g fill=\"none\" stroke=\"var(--lyra-accent,#cacbd0)\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"4\" r=\"2\"/><circle cx=\"4\" cy=\"12\" r=\"2\"/><circle cx=\"20\" cy=\"12\" r=\"2\"/><circle cx=\"12\" cy=\"20\" r=\"2\"/><path d=\"M10.58 5.42 5.42 10.58M6 12H18M18.58 13.42 13.42 18.58\"/></g></svg><svg class=\"lyra-type\" viewBox=\"0 0 54 22\" aria-hidden=\"true\"><title>Lyra</title><path fill-rule=\"evenodd\" d=\"M0 0H2.9V13.4H11.6V16H0ZM12.5 4H15.57L19.14 12.89 22.45 4H25.42L19.92 17.9C18.84 20.64 17.48 21.84 14.95 21.84 14.13 21.84 13.35 21.67 12.6 21.39L13.33 19.1Q14.12 19.4 14.86 19.4C16.07 19.4 16.73 18.9 17.35 17.49L17.75 16.49ZM28.2 4H30.94V6.23C31.9 4.51 33.54 3.64 35.96 3.77V6.55C32.99 6.33 31 7.97 31 11.05V16H28.2ZM50.39 4H53.1V16H50.39V14.32Q48.84 16.32 45.98 16.32C42.56 16.32 39.92 13.6 39.92 10S42.56 3.68 45.98 3.68Q48.86 3.68 50.39 5.68ZM46.56 6.13C44.34 6.13 42.72 7.77 42.72 10S44.34 13.87 46.56 13.87 50.4 12.23 50.4 10 48.78 6.13 46.56 6.13Z\"/></svg></span><span class=\"vault\"></span>\n    </button>\n    <div class=\"lookup\">\n      <label class=\"inputWrap\">\n        <span class=\"ico\"><i data-lucide=\"search\" data-alt=\"⌕\" aria-hidden=\"true\"></i></span>\n        <input id=\"nxQuery\" autocomplete=\"off\" spellcheck=\"false\" aria-label=\"搜索笔记或文件夹\" placeholder=\"搜索笔记、文件夹或日期…\" aria-controls=\"nxResults\" aria-expanded=\"false\">\n        <span class=\"key\">/</span>\n      </label>\n      <div id=\"nxResults\" class=\"floater results\" hidden></div>\n    </div>\n    <div class=\"topright\">\n<button class=\"return\" data-do=\"exit\" title=\"返回工作台 (Esc)\"><i data-lucide=\"panels-top-left\" data-alt=\"↩\"></i><span>工作台</span></button>\n      <div class=\"clock digits\"><time id=\"nxTime\">--:--:--</time><div id=\"nxDate\"></div></div>\n    </div>\n  </header>\n  <main class=\"map\" aria-label=\"三维图谱\">\n    <canvas id=\"nxSpace\" role=\"img\" aria-label=\"三维知识图谱。选择中心节点浏览笔记目录，也可搜索或按文件夹查找笔记。\"></canvas>\n    <div class=\"labels\"></div>\n    <div class=\"meta\"><div><span class=\"ico\"><i data-lucide=\"files\" data-alt=\"▤\"></i></span>笔记 <b>—</b></div><span class=\"sep\"></span><div><span class=\"ico\"><i data-lucide=\"waypoints\" data-alt=\"◇\"></i></span>关联 <b>—</b></div></div>\n    <button class=\"navback\" data-do=\"back\" hidden></button>\n    <nav class=\"rail left\" aria-label=\"常用功能\"></nav>\n    <nav class=\"rail right\" aria-label=\"镜头控制\"></nav>\n    <div class=\"corner\"></div>\n    <div class=\"hint\"><span><i data-lucide=\"move\"></i> 拖动节点</span><span><i data-lucide=\"move-3d\"></i> 拖空白处旋转</span><span><i data-lucide=\"mouse\"></i> 滚轮缩放</span><span><i data-lucide=\"mouse-pointer-2\"></i> 单击文件夹展开 · 双击笔记打开</span></div>\n    <div class=\"bubble cut\" hidden></div>\n    <aside class=\"floater panel\" hidden></aside>\n  </main>\n  <footer class=\"dock\">\n    <section class=\"unit\">\n      <button class=\"unit-title\" data-do=\"tasks\"><span class=\"flex\">今日概览 <span class=\"en\">TODAY</span></span><span class=\"ico\"><i data-lucide=\"arrow-up-right\" data-alt=\"↗\"></i></span></button>\n      <div class=\"summary\"></div>\n    </section>\n    <section class=\"unit\">\n      <button class=\"unit-title\" data-do=\"tracker\"><span class=\"flex\">活动追踪 <span class=\"en\">TRACKER</span></span><span class=\"ico\"><i data-lucide=\"arrow-up-right\" data-alt=\"↗\"></i></span></button>\n      <button class=\"micro\" data-do=\"tracker\" aria-label=\"展开打卡记录和趋势图\"></button>\n    </section>\n    <section class=\"unit\">\n      <button class=\"unit-title\" data-do=\"recent\"><span class=\"flex\">最近编辑 <span class=\"en\">RECENT</span></span><span class=\"ico\"><i data-lucide=\"arrow-up-right\" data-alt=\"↗\"></i></span></button>\n      <div class=\"recent\"></div>\n    </section>\n  </footer>\n  <button class=\"skip\" data-do=\"skip\" hidden><svg viewBox=\"0 0 18 18\" aria-hidden=\"true\"><circle cx=\"9\" cy=\"9\" r=\"7\" stroke=\"#b3b4b944\" stroke-width=\"1.4\" fill=\"none\"/><circle cx=\"9\" cy=\"9\" r=\"7\" stroke=\"#d9dadf\" stroke-linecap=\"round\" stroke-width=\"1.5\" fill=\"none\"/></svg>跳过开场</button>\n  <div class=\"screenReader\" aria-live=\"polite\"></div>\n</div>\n</div>";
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
const catalog=lyraCatalog(app.vault),indexed=catalog.graph(order);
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
// A real homepage remains one searchable note with its own backlinks.
// Its only plotted position is the origin. Without the note, offer a
// read-only folder menu without creating anything in a user's vault.
// Keep the 2.5.0 filename working without renaming or writing anyone's notes.
const homeNote=byPath.get('HOME.md')||byPath.get('主页.md');
if(homeNote){
 const rootGroup=homeNote.g;
 rootGroup.notes=rootGroup.notes.filter(n=>n!==homeNote);
 if(!rootGroup.notes.length&&!rootGroup.files.length){
   groups.splice(groups.indexOf(rootGroup),1);
   folders.delete(rootGroup.dir);
 }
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
 const latest=catalog.recent();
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
let introWasVisible=false;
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
const coreObj=homeNote||{name:'HOME',type:'menu',phase:0,adj:[]};
Object.assign(coreObj,{x:0,y:0,z:.105,color:'#ebeef6',size:4});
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
function background(){
 const h=H+padTop+padBottom;
 const k=Math.min(dpr,sqrt(620000/Math.max(1,W*h)));
 if(bg)bg.width=bg.height=0;
 bg=surface(Math.max(1,Math.ceil(W*k)),Math.max(1,Math.ceil(h*k)));
 const b=bg.getContext('2d');
 b.scale(bg.width/W,bg.height/h);
 lyraSky(b,W,h);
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
 anchors=[coreObj,...groups];
 if(nowNote&&nowNote!==coreObj)anchors.push(nowNote);
 for(const n of anchors){
   if(!n.el){
     const el=document.createElement('button');
     el.className='world-label'+(n===nowNote?' today':'');
     el.style.setProperty('--accent',n===nowNote?'#dcdde2':n.color);
     if(n===coreObj)el.dataset.homeNode='';
     else if(n.type==='group')el.dataset.group=n.i;
     else el.dataset.note=n.id;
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
if(!homeNote)bodies.push(coreObj);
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
   if(o.type==='group'||o.file||o===coreObj){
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
 // Keep the launch point visible as the route starts, then fade with
 // the overview before arriving inside a folder.
 centre.reveal*=1-ease(.08,.75,detail);
 if(centre.reveal>.004)points.push(coreObj);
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
   const start=g===coreObj?.61:g===nowNote?.845:.699+.018*((g.i+4)%7);
   const strength=1-ease(.015,.72,detail);
   const el=g.el,p=g.p,vis=labelsOn&&intro>start&&p.reveal>.65&&p.x>=0&&p.x<=W&&p.y>=0&&p.y<=H&&strength>.005;
   if(!vis){if(!el.hidden)el.hidden=true;continue}
   if(el.hidden&&!g.measure)el.hidden=false;
   const [w,h]=g.measure||(g.measure=[el.offsetWidth,el.offsetHeight]);
   const upper=g!==nowNote&&(g.y<0||g===cal);
   const rise=g===coreObj?16:g===nowNote?11:mix(mobile?19:23,14,detail);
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
 if(selected===coreObj||!labelsOn||!zoomed&&(!sector||!isNear&&focus<.08))return;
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
function environment(){
 ctx.drawImage(bg,0,-padTop,W,H+padTop+padBottom);
 ctx.globalCompositeOperation='lighter';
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
 const exposure=1,zoom=clamp((cam.scale-1)/1.12,0,1);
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
   environment();
   fabric(exposure*mix(1-.53*zoom,.19,detail)*mix(1,.34,weight),focus);
   if(stable&&play&&!panelMode){
     if(!still)still=surface(canvas.width,canvas.height);
     still.getContext('2d').drawImage(canvas,0,0);
     stillView={...cam,view};
   }
 }

 // A small set of navigation rays shows the route to each folder.
 // They are not metadata links or forces and do not change link counts.
 if(centre.reveal>.01){
   const highlight=local===coreObj;
   const step=Math.max(1,Math.ceil(groups.length/36));
   for(let i=0;i<groups.length;i+=step){
     const g=groups[i],active=local===g||local?.g===g;
     linkPath(centre,g.p,active?.66:highlight?.32:.13,active,'#b3bccc',9,6);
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
   if(n===coreObj){
     const lit=n===local||n===selected,alpha=p.reveal;
     const radius=clamp(6.4*sqrt(p.sz),5.5,9.5);
     glow(p.x,p.y,78,'#b4c0df',alpha*(lit?.38:.21));
     lightPoint(p,radius,1,'#ffffff',alpha);
     ellipse(p.x,p.y,radius+4,radius+4,0,shade('#e3eaff',alpha*(lit?.92:.54)),lit?1.15:.8);
     continue;
   }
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
   const matches=path=>typeof path==='string'&&(file?.children?
     (path+'/').startsWith(folder)||folder.startsWith(path+'/'):
     path.startsWith(folder)&&/(?:^|\/)\d{4}-\d\d-\d\d\.md$/i.test(path));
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
function homePreview(){
 const count=notes.length-(homeNote?1:0);
 const action=homeNote?'<button class="cta" data-open="'+homeNote.id+'">'+icon('book-open','▤')+'打开笔记'+icon('corner-down-left','↵')+'</button>':'';
 const rows=groups.filter(g=>g.notes.length||g.files.length);
 const list=rows.slice(0,homeNote?5:100).map(g=>entry(g,g.notes.length+' 篇','group')).join('');
 showPanel('preview',heading(coreObj.name,'笔记目录')+'<p class="home-count">'+count+' 篇笔记 · '+rows.length+' 个分区</p>'+action+
   (list?'<div class="section home-folders">'+list+'</div>':'')+
   '<button class="rowBtn" data-do="find">'+icon('search','⌕')+'搜索全部笔记</button>','preview home-preview');
}
function preview(n){
 if(n===coreObj){homePreview();return}
 const related=n===tracker?'<button class="cta" data-do="tracker">查看 Tracker</button>':'<div class="split dim"><span>'+n.adj.length+' 个关联</span><button class="chip" data-group="'+n.g.i+'">'+esc(n.g.name)+' ↗</button></div>';
 showPanel('preview',heading(n.name,n.type==='file'?'文件预览':'笔记预览')+'<div class="dim cut" title="'+esc(n.path)+'">'+esc(n.path)+'</div><p class="excerpt"></p>'+related+'<div class="section"><button data-open="'+n.id+'" class="cta">'+icon('book-open','▤')+(n.type==='file'?'打开文件':'打开笔记')+icon('corner-down-left','↵')+'</button></div>','preview');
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
 if(n===coreObj&&!homeNote){homePreview();return}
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
   if(note===coreObj){
     const f=flight(1,travel),q=coreObj.pos;
     const dest={...wide,x:q.x,y:q.y,z:q.z,scale:1.08/f.k,
       panX:(mobile?0:-Math.min(102,W*.115))-f.dx,panY:(mobile?-H*.18:0)-f.dy};
     return blendCamera(from,dest,ease(0,1,t));
   }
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
 intro=0;elapsed=0;travel=0;phase=0;flow=0;velocity=0;pauseUntil=0;lastTime=0;
 cam=neutral();goal=neutral();chromeAt(0);paint()
}
function chooseGroup(g){
 if(!g)return;
 if(!g.notes.length&&g.files.length&&!attachments)attachments=true;
 navigate(g)
}
function chooseNote(n,open=false){
 if(n===coreObj){
   if(open&&selected===n&&!journey){openNote(n);return}
   if(!journey&&!view.zone&&!view.detail&&n.p&&onStage(n.p,0)&&cam.scale<1.5){
     finishIntro();closeSearch();clearTip();settling=null;selected=n;sector=null;
     view={...globalView(),note:n,focus:1};
     if(open)openNote(n);else homePreview();
   }else navigate(null,n,open);
   return;
 }
 if(n?.id<0)return open?openNote(n):plugin.show(false,n.file);
 if(n)navigate(n.g,n,open)
}
function back(){
 if(!results.hidden){closeSearch();return}
 if(journey){navigate(null);return}
 if(!panel.hidden&&panelMode!=='preview'){hidePanel();return}
 if(selected===coreObj){leave();selected=null;view=globalView();clearTip();return}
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
  case 'close':if(panelMode==='preview')back();else hidePanel();break;
  case 'find':leave();input.focus();break;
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
 }else if(d.homeNode!==undefined){chooseNote(coreObj,e.detail===2||e.detail===0&&selected===coreObj)}
 else if(d.note!==undefined){const n=lookupNote(+d.note);if((selected===n||journey?.note===n)&&e.detail===2)openNote(n);else chooseNote(n)}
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
 if(centre.reveal>.45&&dist(p,centre)<(mobile?15:10))return coreObj;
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
   // Arriving at a file can synchronously close the graph and free its canvases.
   if(!session.alive())return;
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
 bg=still=stillView=null;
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
 style.textContent="/* Scope display changes to the two recognized chart containers. */\n.lyra-bar-container{max-width:100%;min-width:0;height:auto;min-height:min-content;max-height:max-content}\n/* Chart.js may set display and size inline. Keep its canvas attached for\n   restoration, out of flow and invisible while the annual view is present. */\n.lyra-bar-container>canvas.lyra-year-source{position:absolute;visibility:hidden;pointer-events:none;max-width:0;max-height:0}\n.lyra-year-bars{width:100%;max-width:100%;min-width:0;box-sizing:border-box;user-select:none;padding:14px 0 12px;line-height:1.5;color:var(--text-normal)}\n.lyra-year-bars :is(.lyra-year-title,.split){display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px}\n.lyra-year-bars .lyra-year-title strong{color:var(--text-normal);font-size:16px}\n.lyra-year-bars .lyra-year-title>div{display:flex;align-items:center;gap:6px}\n.lyra-year-bars button[data-switch]{height:30px;min-width:30px;padding:0 8px;border:1px solid var(--background-modifier-border);background-color:var(--background-secondary);border-radius:7px;box-shadow:none;font-size:18px;color:var(--text-normal);cursor:pointer}\n.lyra-year-bars button[data-switch=\"0\"]{font-size:13px;min-width:74px;font-variant-numeric:tabular-nums}\n.lyra-year-bars button[data-switch]:hover{color:var(--text-accent);background:var(--background-modifier-hover)}\n.lyra-year-bars .section{padding:10px 0 3px;font-size:12px;color:var(--text-muted)}\n.lyra-year-bars .atlas-plot{display:flex;width:100%;min-width:0}\n.lyra-year-bars .atlas-plot svg{display:block;max-width:none;min-height:0;height:calc(140px * var(--scale));fill:var(--text-muted);font:10px system-ui;overflow:visible}\n.lyra-year-bars .atlas-plot .atlas-scale{width:calc(38px * var(--scale));flex:none}\n.lyra-year-bars .atlas-chart{flex:1;min-width:0;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scrollbar-color:var(--interactive-accent) var(--background-secondary);scrollbar-width:auto}\n.lyra-year-bars .atlas-chart [data-sample]:hover{fill:var(--background-modifier-hover)}\n.lyra-year-bars .atlas-chart::-webkit-scrollbar{height:10px}\n.lyra-year-bars .atlas-chart::-webkit-scrollbar-thumb{background:var(--interactive-accent);border-radius:5px}";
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
const LYRA_MARK="<svg class=\"lyra-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><g fill=\"none\" stroke=\"var(--lyra-accent,#cacbd0)\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"4\" r=\"2\"/><circle cx=\"4\" cy=\"12\" r=\"2\"/><circle cx=\"20\" cy=\"12\" r=\"2\"/><circle cx=\"12\" cy=\"20\" r=\"2\"/><path d=\"M10.58 5.42 5.42 10.58M6 12H18M18.58 13.42 13.42 18.58\"/></g></svg><svg class=\"lyra-type\" viewBox=\"0 0 54 22\" aria-hidden=\"true\"><title>Lyra</title><path fill-rule=\"evenodd\" d=\"M0 0H2.9V13.4H11.6V16H0ZM12.5 4H15.57L19.14 12.89 22.45 4H25.42L19.92 17.9C18.84 20.64 17.48 21.84 14.95 21.84 14.13 21.84 13.35 21.67 12.6 21.39L13.33 19.1Q14.12 19.4 14.86 19.4C16.07 19.4 16.73 18.9 17.35 17.49L17.75 16.49ZM28.2 4H30.94V6.23C31.9 4.51 33.54 3.64 35.96 3.77V6.55C32.99 6.33 31 7.97 31 11.05V16H28.2ZM50.39 4H53.1V16H50.39V14.32Q48.84 16.32 45.98 16.32C42.56 16.32 39.92 13.6 39.92 10S42.56 3.68 45.98 3.68Q48.86 3.68 50.39 5.68ZM46.56 6.13C44.34 6.13 42.72 7.77 42.72 10S44.34 13.87 46.56 13.87 50.4 12.23 50.4 10 48.78 6.13 46.56 6.13Z\"/></svg>";
const LYRA_DIRECTORY_STYLE="/* Local to each Markdown directory, including pop-outs without the desk. */\n.lyra-directory{\n --lyd-line:#a8b1c52b;--lyd-dim:#acb2bf;--lyd-ink:#eceef5;\n --lyd-fill:#ffffff08;--lyd-raise:#ffffff12;\n position:relative;box-sizing:border-box;padding:clamp(14px,3.5%,24px);\n margin:8px 0 24px;color:var(--lyd-ink);color-scheme:dark;\n border:1px solid var(--lyd-line);border-top-color:#cdd3e04f;border-radius:18px;\n background:radial-gradient(ellipse at 4% 0%,#c3cbe411,transparent 50%),linear-gradient(155deg,#141519ed,#0e0e10f2);\n box-shadow:inset 0 1px 1px #ffffff04;\n font:14px/1.5 var(--font-interface);text-align:left;white-space:normal;\n container-type:inline-size\n}\n.lyra-directory [hidden]{display:none}\n.lyra-directory .lyd-row,.lyra-directory .lyd-field,.lyra-directory button{\n display:flex;align-items:center;gap:10px;min-width:0\n}\n.lyra-directory .lyd-title{font-size:17px;font-weight:600;letter-spacing:.03em}\n.lyra-directory .lyd-stat,.lyra-directory .lyd-sub,.lyra-directory .lyd-page{\n font-size:12px;color:var(--lyd-dim);font-variant-numeric:tabular-nums;\n}\n.lyra-directory .lyd-stat{margin-inline-start:auto;flex:none}\n.lyra-directory .lyd-cut{display:block;min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}\n.lyra-directory .lyd-icon{display:inline-flex;flex:none;color:#c3c9d6;pointer-events:none}\n.lyra-directory .lyd-icon svg{width:16px;height:16px;stroke-width:1.65}\n.lyra-directory .lyd-row>.lyd-icon svg{width:19px;height:19px}\n.lyra-directory .lyd-field{\n margin:16px 0 0;padding:0 12px;border:1px solid #b8bfce3b;\n border-radius:10px;background:#07080b80\n}\n.lyra-directory .lyd-field:focus-within{border-color:#cbd5ee8a;box-shadow:0 0 0 2px #cbd5ee10}\n.lyra-directory .lyd-field input.lyd-input{\n flex:1 1 0%;min-width:0;height:40px;background:transparent;border:0;\n color:var(--lyd-ink);font:inherit;box-shadow:none;padding:0;outline:none\n}\n.lyra-directory .lyd-field input.lyd-input::placeholder{color:#989eac}\n.lyra-directory .lyd-section,.lyra-directory .lyd-trail{\n margin:20px 0 9px;color:#c8cdd8;font-size:13px;font-weight:500\n}\n.lyra-directory .lyd-list,.lyra-directory .lyd-cards{\n display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px\n}\n.lyra-directory .lyd-cards{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}\n.lyra-directory .lyd-empty{color:var(--lyd-dim);grid-column:1/-1;padding:18px 0;text-align:center}\n.lyra-directory button[type=button]{\n justify-content:flex-start;margin:0;padding:9px 10px;height:auto;\n background:transparent;border:1px solid transparent;border-radius:9px;\n color:var(--lyd-ink);font:inherit;box-shadow:none;text-align:left;cursor:pointer\n}\n.lyra-directory .lyd-cards button.lyd-file{\n background:var(--lyd-fill);border-color:var(--lyd-line);border-top-color:#c8cdda36;\n padding:12px;align-items:flex-start\n}\n.lyra-directory .lyd-cards button .lyd-sub{margin-top:4px}\n.lyra-directory button .lyd-name{min-width:0;flex:1}\n.lyra-directory button .lyd-icon:last-child{color:#979eac}\n.lyra-directory button .lyd-icon:last-child svg{width:14px;height:14px}\n.lyra-directory .lyd-cards button .lyd-icon:last-child{margin-top:3px}\n.lyra-directory button.lyd-back{padding:5px}\n.lyra-directory button.lyd-turn{font-size:12px;padding:6px 12px;border-color:var(--lyd-line)}\n.lyra-directory button[type=button]:enabled:hover{background:var(--lyd-raise);border-color:#dce2f238}\n.lyra-directory button[type=button]:focus-visible{outline:1px solid #e1e7f6;outline-offset:-1px}\n.lyra-directory button[type=button]:disabled{opacity:.42;cursor:default}\n.lyra-directory .lyd-pager{justify-content:center;gap:14px;padding-top:14px;margin-top:12px;border-top:1px solid var(--lyd-line)}\n.lyra-directory .lyd-row.lyd-pager[hidden]{display:none}\n@container (max-width:480px){\n .lyra-directory .lyd-cards,.lyra-directory .lyd-list{grid-template-columns:minmax(0,1fr)}\n .lyra-directory .lyd-cards button.lyd-file{padding:8px 10px}\n .lyra-directory .lyd-cards button .lyd-sub{margin-top:1px}\n}";
const LYRA_CALENDAR_STYLE=".modal.lyra-calendar-modal {\n  --bold-color:inherit;--italic-color:inherit;\n  width:min(530px,94vw);max-width:94vw;max-height:94vh;overflow-y:auto;\n  padding:23px 26px 21px;box-sizing:border-box;color:#e4e5ea;\n  background:radial-gradient(ellipse at 0% 0%,#27282d,transparent 52%),linear-gradient(153deg,#131315,#0b0b0d);\n  border:1px solid #404045;border-top-color:#6a6b73;border-radius:22px;\n  box-shadow:inset 0 1px #dadbdf17,0 24px 70px #0008;\n  font:14px/1.5 var(--font-interface);font-variant-numeric:tabular-nums;\n}\n.lyra-calendar-modal .modal-content :is(strong,i){color:inherit}\n.lyra-calendar-modal .modal-header{margin:0 0 12px;padding:0}\n.lyra-calendar-modal .modal-title{font-size:13px;letter-spacing:.12em;color:#babac1;font-weight:500}\n.lyra-calendar-modal .modal-close-button{top:12px;right:12px;color:#babac2}\n.lyra-calendar-modal .modal-content{padding:0;overflow:visible}\n.lyra-calendar-modal .modal-content button {\n  display:flex;align-items:center;justify-content:center;position:relative;width:100%;\n  min-width:0;border-radius:10px;padding:0;margin:0;font:inherit;font-variant-numeric:tabular-nums;\n  height:auto;cursor:pointer;background:none;border:1px solid transparent;color:inherit;box-shadow:none\n}\n.lyra-calendar-modal .modal-content button:hover{background:#c6c9d018;color:#fff}\n.lyra-calendar-modal .modal-content button:focus-visible{outline:1px solid #c8ccd4;outline-offset:-1px}\n.lyra-calendar-modal .lcal-head{display:flex;align-items:center;gap:4px}\n.lyra-calendar-modal .lcal-head strong{flex:1;font-size:clamp(16px,3.6vw,23px);font-weight:580;letter-spacing:-.035em}\n.lyra-calendar-modal .lcal-head button{width:30px;height:30px;color:#d0d1d8;font-size:12px}\n.lyra-calendar-modal .lcal-head [data-symbol]{display:flex}\n.lyra-calendar-modal [data-symbol] svg{width:16px;height:16px}\n.lyra-calendar-modal .lcal-head :is([data-cal=today],[data-cal=weekly]){width:auto;padding:0 10px;border:1px solid #444448;background:#ffffff09}\n.lyra-calendar-modal .lcal-dates{margin:14px 0;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-auto-rows:clamp(37px,6.2vh,49px);gap:3px}\n.lyra-calendar-modal .lcal-dates.with-weeks{grid-template-columns:.7fr repeat(7,minmax(0,1fr))}\n.lyra-calendar-modal .lcal-dates>span,.lyra-calendar-modal .lcal-dates .lcal-week{align-self:center;text-align:center;font-size:12px;color:#9c9da5}\n.lyra-calendar-modal .lcal-dates .lcal-week{height:100%;color:#9c9da5;font-size:11px}\n.lyra-calendar-modal .lcal-dates [data-day]{font-size:15px;padding-bottom:6px;color:#9b9ca4}\n.lyra-calendar-modal .lcal-dates .lyc-has-note{color:#efeff3;background:#d7d9e00a}\n.lyra-calendar-modal .lcal-dates .lcal-open{border-color:#5e6066}\n.lyra-calendar-modal .lcal-dates button.lyc-today{color:#0b0b0e;background:linear-gradient(145deg,#fff,#b9bbc5);font-weight:650;box-shadow:0 4px 18px #c5c6d120}\n.lyra-calendar-modal .lcal-dots{display:flex;justify-content:center;gap:2px}\n.lyra-calendar-modal .lcal-dates .lcal-dots{position:absolute;bottom:15%}\n.lyra-calendar-modal .lcal-dots i,.lyra-calendar-modal .lcal-legend i{background:currentColor;width:4px;height:4px;border-radius:50%;box-sizing:border-box}\n.lyra-calendar-modal .lcal-dots i.lcal-todo,.lyra-calendar-modal .lcal-legend i.lcal-todo{background:none;border:1px solid}\n.lyra-calendar-modal .lcal-legend{display:flex;align-items:center;gap:14px;color:#a7a7af;font-size:12px}\n.lyra-calendar-modal .lcal-legend span{display:flex;align-items:center;gap:6px}\n.lyra-calendar-modal .lcal-legend i{width:6px;height:6px}\n.lyra-calendar-modal .lcal-legend small{font-size:inherit;margin-left:auto}\n.lyra-calendar-modal .lcal-detail{margin-top:15px;padding:14px 0 0;border-top:1px solid #ffffff1c;font-size:13px}\n.lyra-calendar-modal .lcal-detail strong{font-weight:550}\n.lyra-calendar-modal .lcal-detail div{color:#adaeb5;font-size:12px;margin-top:4px;display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2;min-height:3em;overflow-wrap:anywhere}\n.lyra-calendar-modal .lyc-sr{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;opacity:0;pointer-events:none}\n.lyra-calendar-modal .lcal-week-list{display:grid;gap:3px;margin:18px 0}\n.lyra-calendar-modal .lcal-week-list button{min-height:42px;padding:0 10px;gap:14px;justify-content:start;background:transparent}\n.lyra-calendar-modal .lcal-week-list button.lyc-has-note{background:#ffffff07}\n.lyra-calendar-modal .lcal-week-list strong{font-weight:500}\n.lyra-calendar-modal .lcal-week-list small{margin-left:auto;color:#b2b2ba}\n@media(max-width:450px){\n  .modal.lyra-calendar-modal{padding:19px 13px}\n  .lyra-calendar-modal .lcal-head{gap:0}\n  .lyra-calendar-modal .lcal-head button{width:25px}\n  .lyra-calendar-modal .lcal-dates{gap:1px}\n  .lyra-calendar-modal .lcal-dots i{width:3px;height:3px}\n}";
const LYRA_CSS="/* All workspace paint is reversible. Keep the native titlebar buttons, editor,\n   tab drag zones, plugin containers, resizers and status bar in their own DOM. */\n@media screen {\nbody.lyra-on {\n --lyra-gap:clamp(10px,1vw,19px);--lyra-rail-width:46px;\n --lyra-line:#d6d9e127;--lyra-text:#e9e9ec;--lyra-muted:#a7a7af;\n --lyra-panel:linear-gradient(155deg,#cdd5f00b,transparent 35%,#9198b105),rgba(12,12,14,var(--lyra-glass));\n --lyra-shadow:inset 0 1px #ffffff0b,0 8px 25px #0004;\n --titlebar-background:#080809;--titlebar-background-focused:#080809;\n --status-bar-background:#09090a;--status-bar-border-color:#eff2ff1c;--status-bar-text-color:#a7a7af;\n --status-bar-position:relative;--status-bar-radius:0;\n}\nbody.lyra-on .app-container{background:#040405}\nbody.lyra-on .horizontal-main-container{\n position:relative;isolation:isolate;min-height:0;min-width:0;box-sizing:border-box;align-items:stretch;\n padding:var(--lyra-gap) var(--lyra-gap) 8px;gap:var(--lyra-gap);background:transparent;\n}\n/* Static graphite wash. Only the panel opacity changes with preferences. */\nbody.lyra-on .lyra-sky{\n position:absolute;inset:0;z-index:-1;pointer-events:none;opacity:var(--lyra-opacity);contain:strict;\n background:radial-gradient(ellipse 68% 78% at 12% -8%,#393c46,transparent 88%),\n   radial-gradient(ellipse 70% 78% at 96% 113%,#292b34,transparent 91%),\n   linear-gradient(150deg,#111217,#060609 61%,#0c0d11)\n}\nbody.lyra-on.lyra-graph .lyra-sky{opacity:0}\nbody.lyra-on .lyra-head {\n flex:0 0 56px;display:flex;align-items:center;position:relative;user-select:none;gap:10px;\n background:linear-gradient(174deg,#161618 0%,#09090a 48%,#0f0f10);\n border-bottom:1px solid #ffffff1a;\n padding:0 18px;-webkit-app-region:none;color:var(--lyra-text);\n}\nbody.lyra-on.is-hidden-frameless:not(.is-fullscreen) .lyra-head{padding-right:calc(16px + var(--frame-right-space,140px));padding-left:calc(18px + var(--frame-left-space,0px))}\nbody.lyra-on.is-hidden-frameless .workspace .workspace-tabs:is(.mod-top-left-space,.mod-top-right-space) .workspace-tab-header-container{padding-inline:6px}\nbody.lyra-on.is-hidden-frameless .workspace .workspace-tabs:is(.mod-top-left-space,.mod-top-right-space) .workspace-tab-header-container:is(:before,:after){display:none}\nbody.lyra-on.is-hidden-frameless .titlebar{\n --titlebar-background:transparent;--titlebar-background-focused:transparent;\n background:transparent;pointer-events:none;-webkit-app-region:no-drag;z-index:calc(var(--layer-popover,30) + 1)\n}\nbody.lyra-on.is-hidden-frameless .titlebar-button-container{pointer-events:auto;background:transparent}\nbody.lyra-on :is(.lyra-head,.lyra-rail) button{\n --icon-size:16px;-webkit-app-region:no-drag;position:relative;display:flex;align-items:center;justify-content:center;gap:8px;height:34px;flex:none;\n background:transparent;border:none;box-shadow:none;border-radius:8px;padding:0 9px;margin:0;cursor:pointer;\n color:#c6c7cc;font:500 13px/1.25 var(--font-interface);text-transform:none;letter-spacing:normal;white-space:nowrap\n}\nbody.lyra-on .lyra-glyph{display:inline-flex;align-items:center;justify-content:center}\nbody.lyra-on .lyra-head [data-lyra=brand]{gap:8px;padding:0 9px 0 0;margin-right:8px;color:#f6f7fc}\nbody.lyra-on .lyra-head [data-lyra=brand] svg{stroke:none;stroke-width:0;fill:currentColor;flex:none}\nbody.lyra-on .lyra-head .lyra-icon{width:28px;height:28px;overflow:visible}\nbody.lyra-on .lyra-head .lyra-type{height:24px;width:59px;transform:translateY(2px)}\nbody.lyra-on .lyra-head [data-lyra=desk]{height:32px;border-radius:20px;padding:0 14px}\nbody.lyra-on :is(.lyra-head,.lyra-rail) button:hover{background-color:#ffffff12;color:white}\nbody.lyra-on .lyra-head button[aria-pressed=true]:not([data-lyra=brand]){\n color:var(--lyra-accent);background:linear-gradient(170deg,#333439,#19191c);\n box-shadow:inset 0 0 0 1px #dce2ff29,inset 0 1px #eceefd2e,0 2px 5px #0003\n}\nbody.lyra-on .lyra-head [data-lyra=inspector]{display:flex}\nbody.lyra-on .lyra-head time{font-variant-numeric:tabular-nums}\nbody.lyra-on.lyra-graph .lyra-head [data-lyra=inspector]{display:none}\nbody.lyra-on .lyra-head [data-lyra=brand][aria-pressed=true]{background:none;color:#fafafa}\nbody.lyra-on .lyra-head .lyra-space{flex:1;min-width:6px;align-self:stretch;-webkit-app-region:drag}\nbody.lyra-on.is-hidden-frameless .titlebar-button-container.mod-right,\nbody.lyra-on.is-hidden-frameless .titlebar-button-container.mod-right .titlebar-button{pointer-events:auto;-webkit-app-region:no-drag}\nbody.lyra-on.is-hidden-frameless .titlebar-button svg{pointer-events:none}\nbody.lyra-on .lyra-head [data-lyra=command]{width:clamp(178px,21vw,300px);justify-content:flex-start;background:#21212361;border:1px solid #8a8b904d;color:#d5d6db}\nbody.lyra-on .lyra-head kbd{margin-left:auto;border-radius:4px;padding:0 5px;background:#bfc0c50a;border:1px solid #95969b54;font:11px/19px var(--font-monospace)}\nbody.lyra-on .lyra-head time{font:15px/1.2 var(--font-monospace);color:#e5e6eb;padding-left:16px;margin-right:4px;border-left:1px solid #2e2f32;letter-spacing:1px}\n/* Keep the native ribbon in its layout slot. Minimal can attach a floating\n   ribbon, a frame cap and a hover margin to the left dock. Normalize all\n   three while keeping native visibility and drag controls. */\nbody.lyra-on .app-container .horizontal-main-container .workspace-ribbon.lyra-rail{\n --ribbon-width:var(--lyra-rail-width);--ribbon-background:transparent;--ribbon-background-collapsed:transparent;\n --background-primary:#0f0f11;--background-secondary:#111113;--hider-ribbon-display:flex;\n --icon-color:#c2c3c8;--icon-color-focused:var(--lyra-accent);--icon-color-hover:#f3f4f9;--background-modifier-hover:#abacb116;\n position:relative;inset:auto;z-index:auto;display:flex;flex:0 0 var(--lyra-rail-width);flex-direction:column;\n box-sizing:border-box;width:var(--lyra-rail-width);height:auto;max-height:100%;min-height:0;align-self:flex-start;\n align-items:center;justify-content:flex-start;gap:4px;padding:7px 0;margin:0;\n background:linear-gradient(165deg,#131315ed,#111113ba);border:1px solid var(--lyra-line);border-radius:14px;\n overflow:auto;overscroll-behavior:contain;scrollbar-width:none;box-shadow:var(--lyra-shadow);\n opacity:1;visibility:visible;pointer-events:auto;transition:none;transform:none;filter:none;-webkit-app-region:no-drag\n}\nbody.lyra-on .app-container .horizontal-main-container .workspace>.workspace-ribbon.mod-left.lyra-rail{margin-inline-end:var(--lyra-gap)}\nbody.lyra-on .app-container .workspace .workspace-ribbon.lyra-rail .sidebar-toggle-button.mod-left{display:none}\nbody.lyra-on .app-container .workspace .workspace-ribbon.lyra-rail .workspace-ribbon-collapse-btn{position:static;flex:0 0 32px}\nbody.lyra-on .app-container .horizontal-main-container .workspace-ribbon.mod-left.lyra-rail::before,\nbody.lyra-on .app-container .horizontal-main-container .workspace-ribbon.mod-left.lyra-rail::after{content:none;display:none}\nbody.lyra-on .app-container .horizontal-main-container .lyra-rail.workspace-ribbon.mod-left :is(.side-dock-actions,.side-dock-settings){\n display:flex;flex:0 0 auto;flex-direction:column;align-items:center;gap:2px;padding:0;margin:0;\n width:100%;height:auto;overflow:visible;opacity:1;position:static;transition:none;background:transparent\n}\nbody.lyra-on .app-container .horizontal-main-container .lyra-rail.workspace-ribbon.mod-left .workspace-ribbon-collapse-btn{\n position:relative;inset:auto;height:32px;min-height:32px;padding:0;margin:0;\n background:transparent;border:0;opacity:1;-webkit-app-region:no-drag\n}\nbody.lyra-on .app-container .horizontal-main-container .lyra-rail .side-dock-ribbon-action{\n --icon-size:18px;flex:none;width:35px;height:clamp(26px,calc((100vh - 150px) / var(--lyra-action-count,1) - 2px),35px);\n min-height:26px;margin:0;padding:0;border-radius:8px;\n align-items:center;justify-content:center;-webkit-app-region:no-drag\n}\nbody.lyra-on .horizontal-main-container .lyra-rail [data-lyra][aria-pressed=true]{\n color:var(--lyra-accent);box-shadow:inset 0 0 0 1px #c9cacf36,0 0 14px #a5a6ab11;background-color:#80818610\n}\nbody.lyra-on .app-container .horizontal-main-container .workspace-ribbon.lyra-rail[hidden],\nbody.lyra-on.lyra-focus .app-container .horizontal-main-container .workspace-ribbon.lyra-rail{display:none}\nbody.lyra-on .lyra-context{flex:0 0 clamp(276px,24.5vw,366px);align-self:stretch;position:relative}\nbody.lyra-on.lyra-overlay .lyra-context{position:absolute;right:var(--lyra-gap);top:var(--lyra-gap);bottom:10px;width:min(330px,100% - 90px);z-index:var(--layer-sidedock,10);border-radius:15px;background:#0e0e10}\nbody.lyra-on .app-container .horizontal-main-container .workspace {\n position:relative;background:transparent;min-width:0;min-height:0;\n --bg1:#0f0f11;--bg2:#0d0d0f;--bg3:#18181a;--tx1:var(--lyra-text);--tx2:var(--lyra-muted);--tx3:#9e9fa4;\n --ui1:#b2b3b82b;--ui2:#bdbec350;--ui3:#c9cacf9c;--background-modifier-form-field:#0d0d0f;\n --interactive-normal:#19191b;--interactive-hover:#232325;--text-on-accent:#f6f7fc;\n --background-primary:#0d0d0f;--background-primary-alt:#0e0e10;--background-secondary:#0e0e10;--background-secondary-alt:#101012;\n --background-modifier-border:#aeafb42a;--background-modifier-border-hover:#c3c4c955;--divider-color:#b4b5ba35;\n --text-normal:var(--lyra-text);--text-muted:var(--lyra-muted);--text-faint:#919297;--text-accent:var(--lyra-accent);\n --icon-color:#b4b5ba;--icon-color-focused:var(--lyra-accent);--icon-color-hover:#edeef3;\n --tab-container-background:transparent;--tab-background-active:transparent;--tab-outline-color:transparent;\n --tab-text-color:#b6b7bc;--tab-text-color-active:#f0f1f6;--tab-text-color-focused-active:#f0f1f6;--tab-text-color-focused-active-current:#f0f1f6;\n --tab-divider-color:#cfd0d520;--tab-radius-active:10px;--tab-curve:0px;\n --nav-item-color:#c9cacf;--nav-item-color-active:#f0f1f6;--nav-item-background-active:#5b5c5f4d;--nav-item-background-hover:#8e8f9422;\n --interactive-accent:#4b4c4f;--interactive-accent-hover:#5e5f62;--background-modifier-hover:#b2b3b816;\n}\nbody.lyra-on .workspace :is(.workspace-split,.workspace-tabs,.workspace-tab-container,.workspace-leaf,.workspace-leaf-content){background:transparent}\nbody.lyra-on .workspace .mod-root.workspace-split {\n min-width:0;overflow:hidden;border:1px solid transparent;border-radius:19px;\n background:\n   linear-gradient(126deg,#898b9b14,transparent 18%,transparent 85%,#8e90a014),\n   radial-gradient(ellipse at 49% 54%,#0e0e10 7%,#0e0e10c7 47%,#0e0e1000 89%),\n   rgba(11,11,13,var(--lyra-glass));\n border-color:#d2d4e229;border-top-color:#d4d5df50;\n box-shadow:var(--lyra-shadow),inset 0 0 0 1px #ffffff05\n}\nbody.lyra-on .workspace :is(.mod-left-split,.mod-right-split){background:linear-gradient(145deg,#161618ed,#0b0b0ded);border-radius:14px;box-shadow:inset 0 0 0 1px var(--lyra-line);overflow:hidden}\nbody.lyra-on .workspace .mod-left-split{margin-right:var(--lyra-gap)}\nbody.lyra-on .workspace .mod-right-split{margin-left:var(--lyra-gap)}\nbody.lyra-on .workspace .workspace-leaf-content[data-type=markdown] :is(.view-content,.markdown-reading-view,.markdown-preview-view,.markdown-source-view,.cm-editor,.cm-scroller,.cm-gutters):not(.daily,.daily *,.markdown-embed *){background-color:transparent}\nbody.lyra-on .workspace .workspace-leaf-content :is(.view-header,.view-header-title-container:after){background:transparent;border-color:#bfc0c517}\nbody.lyra-on .workspace .workspace-tab-header-container{background:#0e0e10a6;border-bottom:1px solid #bfc0c526}\nbody.lyra-on .workspace .mod-root .workspace-tab-header-container-inner{padding:5px 6px}\nbody.lyra-on .workspace .mod-root .workspace-tab-header-container{height:44px;background:linear-gradient(175deg,#1a1b1e,#101012 62%)}\nbody.lyra-on .workspace .mod-root .workspace-tab-header{border:0;border-radius:10px;margin:0 1px}\nbody.lyra-on .workspace .mod-root .workspace-tab-header.is-active{\n background:linear-gradient(172deg,#393a3e,#222226 75%);\n box-shadow:inset 0 1px #f3f3ff2b,inset 0 0 0 1px #ffffff0c,0 2px 4px #0002;color:#f7f7fa\n}\nbody.lyra-on .workspace .mod-root .workspace-tab-header.is-active .workspace-tab-header-inner-icon{color:var(--lyra-accent)}\nbody.lyra-on .workspace :is(.nav-file-title,.nav-folder-title).is-active{color:#f0f1f6;background-color:#5f606345;box-shadow:inset 2px 0 var(--lyra-accent)}\nbody.lyra-on:not(.lyra-right) .workspace .mod-root .sidebar-toggle-button{display:none}\nbody.lyra-on .workspace .mod-root :is(.workspace-tab-header-inner-title,.view-header-title){font-weight:500}\nbody.lyra-on .workspace .mod-root .cm-scroller::-webkit-scrollbar-thumb,body.lyra-on .workspace .markdown-preview-view::-webkit-scrollbar-thumb{background:#b5b6bb3b}\nbody.lyra-on .workspace-leaf-content:is([data-type=calendar],[data-type=copilot-chat-view]){--background-primary:#0e0e10;--background-secondary:#131315;--interactive-accent:#4b4c4f;--text-normal:#e2e3e8;--text-muted:#bcbdc2;--color-accent:var(--lyra-accent);color:var(--text-normal)}\nbody.lyra-on .status-bar{position:relative;flex:none;align-self:stretch;display:flex;min-height:24px;max-height:34px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;color:#b3b4b9;background:#0c0c0ec9;border:0;border-top:1px solid #a2a3a825;border-radius:0}\nbody.lyra-on .workspace .mod-root .workspace-split.lyra-shelf,\nbody.lyra-on .workspace .mod-root .workspace-tabs.lyra-shelf{display:none}\nbody.lyra-on .workspace .mod-root:is(.workspace-split),body.lyra-on .workspace .mod-root .workspace-split{min-height:0;min-width:0}\n/* A single grid track ignores the saved inline flex weights. Removing the\n   class restores the original split ratios without touching leaf styles. */\nbody.lyra-on .workspace .workspace-split.lyra-single{display:grid;grid-template: minmax(0,1fr) / minmax(0,1fr)}\nbody.lyra-on .workspace .workspace-split.lyra-single>:is(.workspace-split,.workspace-tabs):not(.lyra-shelf){\n /* Native splits can assign zero height or width to flex children. */\n grid-area:1/1;place-self:stretch;width:100%;height:100%;min-width:0;min-height:0;max-width:100%;max-height:100%\n}\nbody.lyra-on .workspace .workspace-split.lyra-single>:is(.workspace-split,.workspace-tabs)>.workspace-leaf-resize-handle{display:none}\nbody.lyra-on:not(.lyra-left) .workspace .workspace-split.mod-left-split,\nbody.lyra-on:not(.lyra-right) .workspace .workspace-split.mod-right-split{\n position:absolute;left:-200vw;right:auto;top:0;pointer-events:none;opacity:0;\n /* Skip layout and paint outside the viewport. Search and keyboard focus can still reveal the panel. */\n content-visibility:auto\n}\nbody.lyra-on.lyra-left .workspace .mod-left-split{\n position:absolute;z-index:var(--layer-sidedock,10);left:0;top:0;height:100%;\n max-width:calc(100% - 92px);background:#0f0f11fa;box-shadow:inset 0 0 0 1px #b8b9be4d,0 14px 45px #05050591;\n}\nbody.lyra-on.lyra-left .workspace>.lyra-rail~.workspace-split.mod-left-split{left:calc(var(--lyra-rail-width) + var(--lyra-gap))}\nbody.lyra-on.ribbon-vertical-expand:not(.is-mobile) .app-container .workspace .lyra-rail~.mod-left-split .workspace-tab-container{padding-left:0;transition:none}\nbody.lyra-on.ribbon-vertical-expand.labeled-nav:not(.is-mobile) .app-container .workspace .lyra-rail~.mod-left-split .workspace-tab-header-container{margin-left:0;transition:none}\nbody.lyra-on.ribbon-vertical-expand:not(.is-mobile) .app-container .workspace .lyra-rail~.mod-left-split .workspace-sidedock-vault-profile{padding-left:8px;transition:none}\nbody.lyra-on.lyra-right .workspace .mod-right-split{max-width:min(465px,45vw)}\nbody.lyra-on .modal.lyra-settings{background:linear-gradient(145deg,#131315,#0c0c0e);color:var(--lyra-text);border:1px solid var(--lyra-line);border-radius:16px;--text-normal:#ebecf1;--text-muted:#aeafb4;--background-modifier-border:#aaabb030;--interactive-accent:#57585b;--background-modifier-form-field:#0c0c0e}\n@media(max-width:1040px){\n body.lyra-on .lyra-head{gap:5px}\n body.lyra-on .lyra-head time{display:none}\n body.lyra-on .lyra-context{flex-basis:236px}\n}\n@media(max-width:815px){\n body.lyra-on .lyra-head [data-lyra=command]{width:34px;background:transparent;border:0}\n body.lyra-on .lyra-head :is([data-lyra=command],[data-lyra=focus]) :is(.lyra-label,kbd){display:none}\n body.lyra-on .lyra-head [data-lyra=desk]{padding-inline:7px}\n body.lyra-on .lyra-head [data-lyra=brand]{margin-right:0;padding:0}\n}\n@media(max-width:630px){\n body.lyra-on .lyra-head :is(.lyra-type,.lyra-label){display:none}\n body.lyra-on .lyra-head{gap:1px}\n body.lyra-on .lyra-head button{padding-inline:5px}\n body.lyra-on.lyra-right .workspace .mod-right-split{position:absolute;right:10px;top:10px;bottom:10px;height:auto;max-width:calc(100% - 85px);z-index:var(--layer-sidedock,10)}\n}\n}\n/* Lyra 2.0 · native notes. Retain the user's daily-note palette and print styles. */\n@media screen {\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  :is(.markdown-source-view.mod-cm6, .markdown-preview-view):not(.daily, .daily *, .markdown-embed *) {\n    --font-text-size: var(--lyra-font, 16px);\n    --font-adaptive-normal: var(--font-text-size);\n    --line-height-normal: 1.83;\n    --text-normal: color-mix(in srgb, var(--lyra-text) 93%, #111113);\n    --text-muted: var(--lyra-muted);\n    --text-faint: #919297;\n    --text-accent: var(--lyra-accent);\n    --text-accent-hover: color-mix(in srgb, var(--lyra-accent) 58%, white);\n    --bold-color: #f6f7fc;\n    --italic-color: #d4d5da;\n    --caret-color: var(--lyra-accent);\n    --text-selection: #70717664;\n    --text-highlight-bg: #9d9ea350;\n    --hr-color: #b1b2b744;\n    --indentation-guide-color: #adaeb32e;\n    --indentation-guide-color-active: #b6b7bc82;\n\n    --h1-color: #f7f8fd;\n    --h2-color: #d2d3d8;\n    --h3-color: #dfe0e5;\n    --h4-color: #d4d5da;\n    --h5-color: #cbccd1;\n    --h6-color: #babbc0;\n    --h1-size: 2.08em;\n    --h2-size: 1.43em;\n    --h3-size: 1.14em;\n    --h4-size: 1.08em;\n    --h5-size: 1em;\n    --h6-size: .97em;\n    --h1-weight: 600;\n    --h2-weight: 600;\n    --h3-weight: 600;\n    --h1-letter-spacing: .01em;\n    --h2-letter-spacing: .02em;\n    --h1-line-height: 1.36;\n    --h2-line-height: 1.55;\n    --h3-line-height: 1.55;\n    --inline-title-size: var(--h1-size);\n    --inline-title-line-height: var(--h1-line-height);\n    --inline-title-weight: var(--h1-weight);\n    --inline-title-color: var(--h1-color);\n    --inline-title-margin-bottom: .45em;\n\n    --link-color: var(--lyra-accent);\n    --link-color-hover: var(--text-accent-hover);\n    --link-external-color: #cccdd2;\n    --link-external-color-hover: #e7e8ed;\n    --link-unresolved-color: #cacbd0;\n    --link-unresolved-opacity: .85;\n    --link-unresolved-decoration-color: #c0c1c699;\n    --tag-color: #d0d1d6;\n    --tag-color-hover: #edeef3;\n    --tag-background: #28292c6e;\n    --tag-background-hover: #3b3c3f96;\n    --tag-border-color: #c4c5ca3b;\n    --tag-border-color-hover: #c4c5ca77;\n    --tag-border-width: 1px;\n    --tag-radius: 6px;\n    --tag-size: .86em;\n    --tag-padding-x: .53em;\n    --tag-padding-y: .13em;\n    --list-marker-color: #bcbdc2;\n    --list-marker-color-hover: var(--lyra-accent);\n    --list-marker-color-collapsed: var(--lyra-accent);\n    --checkbox-color: var(--lyra-accent);\n    --checkbox-color-hover: var(--text-accent-hover);\n    --checkbox-marker-color: #0f0f11;\n    --checkbox-border-color: #86878c;\n    --checkbox-border-color-hover: var(--lyra-accent);\n    --checklist-done-color: var(--lyra-muted);\n\n    --code-normal: #e3e4e9;\n    --code-background: #09090bcf;\n    --code-border-width: 1px;\n    --code-border-color: #b2b3b838;\n    --code-radius: 9px;\n    --code-size: .93em;\n    --code-keyword: #ccc7e6;\n    --code-comment: #9698a1;\n    --code-string: #ced9c4;\n    --code-value: #e4cbae;\n    --code-function: #c4d5e9;\n    --code-property: #c3c4c9;\n    --code-tag: #c6c7cc;\n    --code-important: #c2c3c8;\n    --code-operator: #c8c9ce;\n    --code-punctuation: #d7d8dd;\n    --code-bracket-background: #58595c75;\n\n    --blockquote-border-thickness: 2px;\n    --blockquote-border-color: #c1c2c7;\n    --blockquote-color: #dfe0e5;\n    --blockquote-background-color: #2a2b2e44;\n    --callout-default: 117, 213, 255;\n    --callout-info: 117, 213, 255;\n    --callout-blend-mode: normal;\n    --callout-radius: 9px;\n    --callout-border-opacity: .25;\n    --callout-title-weight: 600;\n    --table-background: #0d0d0f55;\n    --table-border-color: #b6b7bc30;\n    --table-header-border-color: #b6b7bc38;\n    --table-header-background: #63646933;\n    --table-header-background-hover: #63646955;\n    --table-header-color: #d2d3d8;\n    --table-header-weight: 600;\n    --table-text-color: var(--text-normal);\n    --table-text-size: calc(var(--font-text-size) * .93);\n    --table-header-size: var(--table-text-size);\n    --table-line-height: 1.6;\n    --table-row-background-hover: #acadb211;\n    --table-row-alt-background-hover: #acadb216;\n    --table-selection: #9b9ca138;\n    --table-selection-border-color: var(--lyra-accent);\n\n    --metadata-label-text-color: var(--lyra-muted);\n    --metadata-label-text-color-hover: #e2e3e8;\n    --metadata-input-text-color: var(--lyra-text);\n    --metadata-divider-color: #9c9da228;\n    --metadata-divider-color-hover: #9c9da249;\n    --metadata-divider-color-focus: var(--lyra-accent);\n    --metadata-property-background-hover: #83848915;\n    --metadata-property-background-active: #83848921;\n    --metadata-input-background-active: #19191b;\n    --metadata-property-radius: 6px;\n  }\n\n  /* Keep folding affordances, native selections, mixed-language titles and\n     editable line contents intact. The decorative stripe only paints in reading mode. */\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  :is(.inline-title, .markdown-rendered h1, .HyperMD-header-1):not(.daily *) {\n    text-shadow: 0 2px 20px #bebfc421;\n  }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  .markdown-preview-view h2:not(.daily *, .callout *, .el-embed *) {\n    padding-inline-start: .62em;\n    background-image: linear-gradient(var(--lyra-accent),var(--lyra-accent));\n    background-position: left center;\n    background-repeat: no-repeat;\n    background-size: 3px .88em;\n  }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  .markdown-preview-view h2:dir(rtl) { background-position: right center; }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  :is(.markdown-rendered blockquote, .cm-blockquote-border):not(.daily *) {\n    border-radius: 2px 8px 8px 2px;\n  }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  .markdown-rendered blockquote:not(.daily *) {\n    background-image: linear-gradient(100deg, #45464932, transparent);\n  }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  :is(.math-block, .math-inline, .cm-math):not(.daily *) {\n    color: #dedfe4;\n  }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  .markdown-rendered pre:not(.daily *) {\n    line-height: 1.66;\n    box-shadow: 0 4px 15px #06060620;\n  }\n  body.lyra-on .workspace-leaf-content[data-type=\"markdown\"]\n  :is(.markdown-rendered :not(pre) > code, .cm-s-obsidian .cm-line:not(.HyperMD-codeblock) span.cm-inline-code):not(.daily *, .obsidian-search-match-highlight) {\n    --code-background: #8e8f9429;\n    --code-normal: #dedfe4;\n    --code-radius: 4px;\n    --code-border-width: 0px;\n    background-color: var(--code-background);\n    color: var(--code-normal);\n  }\n\n  /* Obsidian's own command palette, quick switcher, completion and search\n     menus retain their handlers, item measurements and keyboard focus. */\n  body.lyra-on :is(.prompt, .suggestion-container) {\n    --prompt-background: #101012;\n    --prompt-border-color: #3d3e41;\n    --prompt-border-width: 1px;\n    --suggestion-background: #101012;\n    --text-normal: var(--lyra-text);\n    --text-muted: var(--lyra-muted);\n    --text-faint: #9fa0a5;\n    --text-accent: var(--lyra-accent);\n    --background-modifier-hover: #222224;\n    --background-modifier-border: #a7a8ad29;\n    --background-secondary: #131315;\n    --background-primary: #101012;\n    --caret-color: var(--lyra-accent);\n    color: var(--lyra-text);\n    border-color: #3d3e41;\n    border-radius: 13px;\n    box-shadow: 0 22px 70px #05050570;\n  }\n  body.lyra-on .prompt input.prompt-input {\n    color: var(--lyra-text);\n    border-color: #a7a8ad37;\n    caret-color: var(--lyra-accent);\n  }\n  body.lyra-on :is(.prompt, .suggestion-container) .suggestion-item {\n    border-radius: 7px;\n  }\n  body.lyra-on :is(.prompt, .suggestion-container:not(.combobox), .combobox.has-input-focus)\n  .suggestion-item.is-selected {\n    background-color: #222224;\n    color: #d8d9de;\n  }\n  body.lyra-on :is(.prompt, .suggestion-container) :is(.suggestion-highlight, .suggestion-hotkey) {\n    color: var(--lyra-accent);\n  }\n  body.lyra-on .prompt .prompt-instructions {\n    color: var(--lyra-muted);\n    border-color: #a7a8ad29;\n  }\n}\n.lyra-context{min-height:0;min-width:0;container-type:size;contain:layout style paint}\nbody.lyra-on .lyra-context[hidden],body.lyra-on .lyra-context .lyc-grid [hidden]{display:none}\n.lyra-context .lyc-grid{\n height:100%;min-width:0;display:grid;gap:12px;grid-template-columns:minmax(0,1fr);\n grid-template-rows:minmax(136px,1.1fr) minmax(223px,1fr) auto;\n color:var(--lyra-text);font:13px/1.45 var(--font-interface);overflow:auto;scrollbar-width:thin\n}\n.lyra-context .lyc-grid *{box-sizing:border-box}\n.lyra-context .lyc-grid button{\n background:transparent;color:inherit;display:flex;align-items:center;justify-content:center;\n font:inherit;min-width:0;border:0;border-radius:6px;gap:6px;padding:0;margin:0;box-shadow:none;\n cursor:var(--cursor-link,pointer);height:auto;letter-spacing:normal;text-transform:none\n}\n.lyra-context .lyc-grid button:enabled:hover{background-color:#afb0b51a;color:var(--lyra-accent)}\n.lyra-context .lyc-grid button:focus-visible{outline:2px solid var(--lyra-accent);outline-offset:-1px}\n.lyra-context .lyc-grid button:disabled{pointer-events:auto;opacity:1;cursor:default}\n.lyra-context .lyc-grid .lyc-icon{display:inline-flex;align-items:center;justify-content:center;flex:none}\n.lyra-context .lyc-grid .lyc-icon svg{height:16px;width:16px;stroke-width:1.8}\n.lyra-context .lyc-grid .lyc-card{\n position:relative;display:flex;flex-flow:column;min-width:0;overflow:hidden;\n border-radius:15px;border:1px solid var(--lyra-line);border-top-color:#d2d3d859;\n background:var(--lyra-panel);box-shadow:inset 0 1px #dcdde208,inset 0 0 22px #8f909508,0 12px 26px #04040426\n}\n.lyra-context .lyc-card::before{content:\"\";position:absolute;top:0;height:1px;width:62%;left:8%;background:linear-gradient(90deg,transparent,#cecfd48a,transparent);pointer-events:none}\n.lyra-context .lyc-grid .lyc-local{contain:layout paint;background:radial-gradient(ellipse at 52% 60%,#2c2d305e,#0a0a0c91 80%),var(--lyra-panel)}\n.lyra-context .lyc-head,.lyra-context .lyc-tabs,.lyra-context .lyc-jump{display:flex;align-items:center;gap:8px;padding:0 12px 0 15px;flex:none;height:42px;font-weight:500}\n.lyra-context .lyc-head>.lyc-icon{color:#cbccd1}\n.lyra-context .lyc-head small{margin-left:auto;font:10px var(--font-monospace);letter-spacing:.09em;color:#a8a9ae}\n.lyra-context .lyc-head button,.lyra-context .lyc-jump button,.lyra-context .lyc-tabs button[data-lyc=expand]{width:25px;height:25px;color:#babbc0}\n.lyra-context .lyc-portal{position:relative;min-height:0;flex:1;container-type:size}\n.lyra-context .lyc-plot{position:absolute;inset:0 0 min(50px,35cqh)}\n.lyra-context .lyc-caption{\n position:absolute;z-index:3;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;\n max-width:calc(100% - 8px);font:500 12px/1.45 var(--font-interface);color:#f3f4f9;\n background:#101012f5;border:1px solid #babbc057;border-radius:6px;padding:3px 7px;box-shadow:0 3px 12px #0a0a0c80\n}\n.lyra-context .lyc-sr{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;opacity:0;pointer-events:none}\n.lyra-context .lyc-land,.lyra-context .lyc-wires{position:absolute;inset:0;width:100%;height:100%}\n.lyra-context .lyc-land{isolation:isolate;container-type:size;user-select:none}\n.lyra-context .lyc-wires{pointer-events:none}\n.lyra-context .lyc-wires path{fill:none;stroke:#b5b6bb6b;stroke-width:.9px}\n.lyra-context .lyc-wires path.lyc-active-edge{stroke:#d0d1d6bf;stroke-width:1.2px}\n.lyra-context .lyc-land .lyc-node{\n position:absolute;top:0;left:0;width:21px;height:21px;border-radius:50%;\n cursor:grab;touch-action:none;transition:none;\n background:radial-gradient(circle,#bfc0c52b,transparent 72%)\n}\n.lyra-context .lyc-land .lyc-node.is-dragging{cursor:grabbing;z-index:3}\n.lyra-context .lyc-land .lyc-node.is-selected{z-index:2}\n.lyra-context .lyc-node::after{content:\"\";width:5px;height:5px;border-radius:50%;background:#f4f5fa;box-shadow:0 0 5px #cacbd0,0 0 11px #909196}\n.lyra-context .lyc-node:nth-child(3n)::after{background:#d5d6db;width:4px;height:4px}\n.lyra-context .lyc-node.lyc-core::after,.lyra-context .lyc-node.is-selected::after,.lyra-context .lyc-node.is-dragging::after,.lyra-context .lyc-node:hover::after{\n width:9px;height:9px;box-shadow:0 0 6px #c9cacf,0 0 15px 3px #88898e,0 0 39px 6px #a2a3a865;background:white\n}\n.lyra-context .lyc-land .lyc-node.is-selected::after{background:var(--lyra-accent)}\n.lyra-context .lyc-state{position:absolute;bottom:5px;left:0;right:0;color:var(--lyra-muted);text-align:center;font-size:11px;pointer-events:none}\n.lyra-context .lyc-grid .lyc-preview{\n position:absolute;bottom:5px;left:5%;width:90%;display:block;text-align:left;z-index:2;\n background:#111113ed;border:1px solid var(--lyra-line);padding:6px 9px;color:var(--lyra-text);font-size:12px\n}\n.lyra-context .lyc-grid .lyc-preview:hover{background:#1c1c1e}\n.lyra-context .lyc-preview strong,.lyra-context .lyc-launch small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.lyra-context .lyc-grid .lyc-preview strong{color:#e6e7ec;font-weight:600}\n.lyra-context .lyc-grid .lyc-preview strong::after{content:\" ↗\"}\n.lyra-context .lyc-grid .lyc-preview{line-height:1.4;max-height:max(45px,35%);overflow-y:auto;scrollbar-width:thin}\n.lyra-context .lyc-preview span{display:block;white-space:normal;overflow-wrap:anywhere;color:var(--lyra-muted);font-size:11px}\n.lyra-context .lyc-grid .lyc-tray{background:linear-gradient(130deg,#13131576,#0f0f1180),var(--lyra-panel)}\n.lyra-context .lyc-tabs{font-size:12px;gap:4px;padding-left:9px;border-bottom:1px solid #b2b3b81c}\n.lyra-context .lyc-tabs button{position:relative;height:100%;color:#b6b7bc;padding:0 9px}\n.lyra-context .lyc-tabs [data-lyc=expand]{margin-left:auto;padding:0}\n.lyra-context .lyc-years{display:flex;align-items:center;gap:1px;margin-left:auto}\n.lyra-context .lyc-years button{width:21px;height:23px;padding:0;font-variant-numeric:tabular-nums}\n.lyra-context .lyc-years [data-lyc=year]{width:39px;color:#e0e1e6}\n.lyra-context .lyc-years:not([hidden]) + [data-lyc=expand]{margin-left:5px}\n.lyra-context .lyc-tabs button[aria-pressed=true]{color:var(--lyra-accent);background:linear-gradient(0deg,#b6b7bc16,transparent 80%);border-radius:0}\n.lyra-context .lyc-tabs button[aria-pressed=true]::after{content:\"\";position:absolute;bottom:0;left:8px;right:8px;height:1px;background:var(--lyra-accent);box-shadow:0 0 7px #b3b4b977}\n.lyra-context .lyc-track,.lyra-context .lyc-cal{display:flex;min-height:0;flex:1;flex-flow:column;padding:0 14px 13px}\n.lyra-context .lyc-pick{display:flex;background:#08080a82;border-radius:7px;padding:3px;margin:10px 0}\n.lyra-context .lyc-pick button{flex:1;font-size:11.5px;color:var(--lyra-muted);height:23px}\n.lyra-context .lyc-pick button[aria-pressed=true]{background:#37383b9c;color:#d8d9de}\n.lyra-context .lyc-map{\n display:grid;grid-template-columns:26px minmax(0,1fr);flex:1;min-height:0;container-type:size;\n color:#c3c4c9;font-size:10.5px;line-height:1;white-space:nowrap;--lyc-bar:10px\n}\n.lyra-context .lyc-axis{display:grid;grid-template-rows:15px repeat(7,minmax(0,1fr));gap:3px;align-items:center;padding-bottom:var(--lyc-bar)}\n.lyra-context .lyc-scroll{\n --lyc-col:clamp(13px,min(6.5cqw,calc((100cqh - 46px)/7)),24px);\n display:grid;position:relative;grid-template-rows:15px minmax(0,1fr);grid-template-columns:max-content;gap:3px;\n overflow-x:scroll;overflow-y:hidden;scrollbar-width:auto;scrollbar-color:auto;overscroll-behavior-x:contain\n}\n.lyra-context .lyc-grid .lyc-scroll::-webkit-scrollbar{height:var(--lyc-bar);display:block;background:transparent}\n.lyra-context .lyc-grid .lyc-scroll::-webkit-scrollbar-track{background:#1f1f21;border-radius:7px;border-top:3px solid transparent;background-clip:padding-box}\n.lyra-context .lyc-grid .lyc-scroll::-webkit-scrollbar-thumb{border-radius:7px;background:#78797e;border:0;border-top:3px solid transparent;background-clip:padding-box}\n.lyra-context .lyc-grid .lyc-scroll::-webkit-scrollbar-thumb:hover{background-color:#c8c9ce}\n.lyra-context .lyc-months,.lyra-context .lyc-heat{\n display:grid;grid-template-columns:repeat(var(--lyc-weeks,53),var(--lyc-col));gap:3px;align-items:center\n}\n.lyra-context .lyc-heat{grid-template-rows:repeat(7,minmax(0,1fr))}\n.lyra-context .lyc-heat button.lyc-cell{display:block;background:var(--lyc-fill,#212123);border-radius:2.5px;width:100%;height:100%}\n.lyra-context .lyc-heat button.lyc-cell[aria-disabled=true]{cursor:default}\n.lyra-context .lyc-heat button.lyc-now{box-shadow:inset 0 0 0 1px #cbccd1ad}\n.lyra-context .lyc-heat button.lyc-cell:enabled:hover{background:var(--lyc-fill,#212123);filter:brightness(1.45)}\n.lyra-context .lyc-key{display:flex;margin-top:5px;align-items:center;font-size:11px;gap:4px;white-space:nowrap;color:#b3b4b9}\n.lyra-context .lyc-key span{margin-right:auto}\n.lyra-context .lyc-key b{font-weight:500;color:var(--lyra-accent)}\n.lyra-context .lyc-key i{height:9px;width:9px;background:#212123;border-radius:2px}\n.lyra-context .lyc-jump{height:36px;gap:4px;padding:0;font-size:12px}\n.lyra-context .lyc-jump button[data-lyc=now]{width:auto;margin-right:auto;color:var(--lyra-text)}\n.lyra-context .lyc-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-auto-rows:1fr;flex:1;min-height:0;align-items:center;justify-items:center;font-size:12px;line-height:1;font-variant-numeric:tabular-nums;color:#d3d4d9}\n.lyra-context .lyc-portal.lyc-inspecting .lyc-state{visibility:hidden}\n.lyra-context .lyc-hint{position:absolute;pointer-events:none;max-width:calc(100% - 12px);font-size:12px;font-weight:500;z-index:5;color:#eff0f5;background:#0e0e10;border:1px solid #6b6c71;border-radius:7px;box-shadow:0 4px 12px #08080a70;padding:6px 9px;line-height:1.4;font-variant-numeric:tabular-nums}\n.lyra-context .lyc-days button>span{pointer-events:none}\n.lyra-context .lyc-days>span{font-size:10px;color:#919297}\n.lyra-context .lyc-days button{width:100%;height:100%;position:relative}\n.lyra-context .lyc-days button:not(.lyc-has-note):not(:hover){color:#909196}\n.lyra-context .lyc-grid .lyc-days button.lyc-today{background:#2b2c2f;color:#d2d3d8;box-shadow:inset 0 0 0 1px #5b5c5f}\n.lyra-context .lyc-grid .lyc-launch{\n display:flex;align-items:stretch;text-align:left;gap:8px;padding:14px 16px;font-size:13px;\n background:linear-gradient(120deg,#171719d9,#1b1b1dcb)\n}\n.lyra-context .lyc-launch span:first-child{display:flex;align-items:center;gap:7px}\n.lyra-context .lyc-launch .lyc-icon:first-child{color:#babbc0;filter:drop-shadow(0 0 6px #838489)}\n.lyra-context .lyc-launch .lyc-icon:last-child{margin-left:auto}\n.lyra-context .lyc-launch small{font-size:12px;color:#bcbdc2;line-height:1.6}\n.lyra-context .lyc-launch:hover{border-color:#c6c7cca8}\n@container(max-width:306px){\n .lyra-context .lyc-tabs{gap:2px;padding:0 6px}\n .lyra-context .lyc-tabs button{padding:0 5px}\n .lyra-context .lyc-tabs button[data-lyc=track] .lyc-icon,.lyra-context .lyc-tabs button[data-lyc=calendar] .lyc-icon{display:none}\n .lyra-context .lyc-years:not([hidden]) + [data-lyc=expand]{margin-left:1px}\n}\n@container(max-height:540px){\n .lyra-context .lyc-grid{gap:8px}\n .lyra-context .lyc-head,.lyra-context .lyc-tabs{height:34px}\n .lyra-context .lyc-grid .lyc-launch{padding:10px 14px}\n .lyra-context .lyc-launch small{display:none}\n .lyra-context .lyc-pick{margin:7px 0}\n}\n\n.lyra-context .lyc-days.with-weeks{grid-template-columns:.78fr repeat(7,minmax(0,1fr))}\n.lyra-context .lyc-days button.lcal-week{font-size:10px;color:#919297}\n.lyra-context .lyc-days button.lcal-open{box-shadow:inset 0 0 0 1px #a3a4aa5c}\n.lyra-context .lyc-days button[data-day]{padding-bottom:3px}\n.lyra-context .lyc-days .lcal-dots{display:flex;align-items:center;justify-content:center;position:absolute;bottom:3%;gap:1px}\n.lyra-context .lcal-dots i{width:3px;height:3px;border-radius:50%;background:var(--lyra-accent)}\n.lyra-context .lcal-dots .lcal-todo{background:none;border:1px solid var(--lyra-accent)}\n/* Native navigation and Bases, including Minimal's labelled navigation.\n   Set the resolved tokens on the actual controls. Minimal also derives\n   several of them at body level, above the workbench's colour scope. */\n@media screen {\n  body.lyra-on .horizontal-main-container :is(.workspace-split.mod-left-split,.workspace-split.mod-right-split),\n  body.lyra-on .workspace .workspace-leaf-content:is([data-type=search],[data-type=backlink],[data-type=outgoing-link],[data-type=file-explorer],[data-type=bookmarks],[data-type=outline],[data-type=tag],[data-type=git-view],[data-type=bases]) {\n    --bg1: #0f0f11;\n    --bg2: #0d0d0f;\n    --bg3: #abacb118;\n    --ui1: #b2b3b82b;\n    --ui2: #bdbec350;\n    --ui3: #c9cacf9c;\n    --tx1: var(--lyra-text);\n    --tx2: #c1c2c7;\n    --tx3: #9e9fa4;\n    --background-primary: var(--bg1);\n    --background-secondary: var(--bg2);\n    --background-primary-alt: #151517;\n    --background-secondary-alt: #111113;\n    --background-modifier-border: var(--ui1);\n    --background-modifier-border-hover: var(--ui2);\n    --background-modifier-border-focus: var(--ui3);\n    --background-modifier-form-field: #0d0d0fed;\n    --background-modifier-form-field-highlighted: #161618;\n    --background-modifier-hover: var(--bg3);\n    --background-modifier-active-hover: #abacb12b;\n    --interactive-normal: #19191b;\n    --interactive-hover: #232325;\n    --interactive-accent: #444548;\n    --interactive-accent-hover: #5a5b5e;\n    --text-normal: var(--lyra-text);\n    --text-muted: var(--tx2);\n    --text-faint: var(--tx3);\n    --text-accent: var(--lyra-accent);\n    --text-on-accent: #f8f9fe;\n    --text-selection: #797a7f66;\n    --icon-color: #c0c1c6;\n    --icon-color-hover: #f0f1f6;\n    --icon-color-active: var(--lyra-accent);\n    --icon-color-focused: var(--lyra-accent);\n    --search-icon-color: #a3a4a9;\n    --scrollbar-bg: transparent;\n    --scrollbar-thumb-bg: #c4c5ca30;\n    --scrollbar-active-thumb-bg: #c4c5ca57;\n    --divider-color: #b5b6bb33;\n    --divider-color-hover: var(--lyra-accent);\n    --nav-item-color: #cbccd1;\n    --nav-item-color-hover: #f4f5fa;\n    --nav-item-color-active: #edeef3;\n    --nav-item-color-selected: #e6e7ec;\n    --nav-item-background-hover: #87888d21;\n    --nav-item-background-active: #4f505354;\n    --nav-item-background-selected: #3a3b3e5e;\n    --nav-collapse-icon-color: #b5b6bb;\n    --nav-collapse-icon-color-collapsed: #94959a;\n    --nav-indentation-guide-color: #9b9ca133;\n    --vault-profile-color: #d9dadf;\n    --vault-profile-color-hover: #f6f7fc;\n    --dropdown-background: #161618;\n    --search-result-background: #0d0d0fc9;\n    --text-highlight-bg: #8d8e9355;\n    --input-shadow: inset 0 0 0 1px var(--ui1);\n    --input-shadow-hover: inset 0 0 0 1px var(--ui2);\n    color: var(--text-normal);\n  }\n\n  body.lyra-on .menu {\n    --menu-background: #101012f7;\n    --menu-border-color: var(--lyra-line);\n    --text-normal: var(--lyra-text);\n    --text-muted: #bcbdc2;\n    --background-modifier-hover: #8a8b9028;\n    --background-modifier-border: #b2b3b82b;\n    color: var(--lyra-text);\n  }\n\n  /* Bases has a separate sticky table header beneath its query toolbar.\n     Rebind both sets of colors in the native view. Keep all sizing, sorting,\n     virtualized rows, property editors and colored tags under native control. */\n  body.lyra-on .workspace .workspace-leaf-content[data-type=bases] {\n    --link-color: var(--lyra-accent);\n    --link-color-hover: #e6e7ec;\n    --table-border-color: #b1b2b72e;\n    --bases-table-border-color: var(--table-border-color);\n    --bases-table-group-background: #101012;\n    --bases-table-row-background-hover: #65666b2e;\n    --bases-table-summary-background: #121214;\n    --bases-table-summary-background-hover: #212123;\n    --bases-table-cell-background-disabled: #16161866;\n    --bases-table-cell-background-active: #19191b;\n    --bases-table-cell-background-selected: #8384892b;\n    --bases-table-cell-shadow-focus: inset 0 0 0 2px var(--lyra-accent);\n    --bases-table-cell-shadow-active: inset 0 0 0 1px var(--lyra-accent);\n    --bases-group-heading-value-color: #dddee3;\n    --bases-table-header-background: #161618;\n    --bases-table-header-background-hover: #262628;\n    --bases-table-header-color: #d8d9de;\n  }\n  body.lyra-on .workspace .workspace-leaf-content[data-type=bases] .bases-header {\n    background-color: #101012;\n    border-color: var(--bases-table-border-color);\n  }\n  body.lyra-on .workspace .workspace-leaf-content[data-type=bases] .bases-thead {\n    background-color: var(--bases-table-header-background);\n  }\n  body.lyra-on .workspace .workspace-leaf-content[data-type=bases] .bases-tbody {\n    background-color: var(--background-primary);\n  }\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) .clickable-icon.is-active {\n    color: var(--lyra-accent);\n    background-color: #82838822;\n    box-shadow: inset 0 0 0 1px #c9cacf39;\n  }\n\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) .workspace-tab-header-container {\n    --tab-container-background: #0e0e10a1;\n    background: var(--tab-container-background);\n    border-color: var(--lyra-line);\n  }\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) .workspace-tabs .workspace-tab-header-container-inner,\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) :is(.nav-header,.nav-buttons-container) {\n    background: transparent;\n    border-color: var(--ui1);\n  }\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) .workspace-tabs .workspace-tab-header {\n    --tab-text-color: var(--tx2);\n    --tab-text-color-focused: #d3d4d9;\n    --tab-text-color-active: var(--lyra-accent);\n    --tab-text-color-focused-active: var(--lyra-accent);\n    --tab-text-color-focused-active-current: var(--lyra-accent);\n    --tab-background-active: transparent;\n    border-radius: 7px;\n  }\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) .workspace-tabs .workspace-tab-header.is-active .workspace-tab-header-inner {\n    background: linear-gradient(100deg,#5c5d6042,#63646915);\n    color: var(--lyra-accent);\n    box-shadow: inset 0 0 0 1px #c3c4c933;\n    border-radius: 7px;\n  }\n  body.lyra-on .workspace :is(.mod-left-split,.mod-right-split) .workspace-tab-header.is-active :is(.workspace-tab-header-inner-icon,.workspace-tab-header-inner-title) {\n    color: var(--lyra-accent);\n  }\n  body.lyra-on .workspace .workspace-split.mod-left-split .workspace-sidedock-vault-profile {\n    background: #0e0e10a1;\n    border-color: var(--ui1);\n  }\n  body.lyra-on .workspace .workspace-leaf-content[data-type=file-explorer] .nav-files-container {\n    --nav-item-background-active: #4f505354;\n    --nav-item-color-active: #f1f2f7;\n    --nav-item-color-selected: #e8e9ee;\n    --nav-item-background-selected: #3a3b3e5e;\n  }\n\n  /* Search, backlinks and outgoing links share a renderer. Leave Obsidian's\n     own search adornments, virtualised list metrics and match handlers intact. */\n  body.lyra-on .workspace .workspace-leaf-content .search-input-container input[type=search],\n  body.lyra-on .workspace .workspace-leaf-content .search-params input[type=text] {\n    color: var(--lyra-text);\n    caret-color: var(--lyra-accent);\n    background: #0d0d0fe0;\n    border-color: #a0a1a647;\n    border-radius: 8px;\n    box-shadow: inset 0 0 0 1px #8f909529;\n  }\n  body.lyra-on .workspace .workspace-leaf-content .search-input-container input[type=search]::placeholder {\n    color: #aaabb0;\n  }\n  body.lyra-on .workspace .workspace-leaf-content .search-input-container:focus-within {\n    --search-icon-color: var(--lyra-accent);\n  }\n  body.lyra-on .workspace .workspace-leaf-content .search-input-container input[type=search]:focus,\n  body.lyra-on .workspace .workspace-leaf-content .search-params input[type=text]:focus {\n    background: #111113;\n    border-color: color-mix(in srgb,var(--lyra-accent) 60%,#2d2e31);\n    box-shadow: 0 0 0 2px #acadb224,inset 0 0 0 1px #c6c7cc47;\n  }\n  body.lyra-on .workspace .search-results-info :is(.dropdown,.search-results-result-count) {\n    color: #bfc0c5;\n    background-color: transparent;\n  }\n  body.lyra-on .workspace .search-results-info .dropdown option {\n    color: var(--lyra-text);\n    background: #141416;\n  }\n  body.lyra-on .workspace .search-result .search-result-file-title {\n    color: #e2e3e8;\n  }\n  body.lyra-on .workspace .search-result .search-result-file-matches {\n    background: #0d0d0fc9;\n    border-radius: 8px;\n    color: #d1d2d7;\n    box-shadow: 0 0 0 1px #acadb233;\n  }\n  body.lyra-on .workspace .search-result-file-matches .search-result-file-match {\n    border-color: #9192972d;\n  }\n  body.lyra-on .workspace .search-result-file-matches .search-result-file-match:is(:hover,.is-selected,.is-active) {\n    color: #f2f3f8;\n    background-color: #3e3f426e;\n  }\n  body.lyra-on .workspace .search-result .search-result-file-matched-text {\n    color: #f4f5fa;\n    background: #5c5d608a;\n    box-shadow: inset 0 -1px 0 #cacbd096;\n    border-radius: 3px;\n  }\n\n  /* Local variables preserve the existing plugins' own rendering and controls. */\n  body.lyra-on .workspace .workspace-leaf-content[data-type=calendar] :is(#calendar-container,.container) {\n    --color-text-title: #ebecf1;\n    --color-text-heading: #b1b2b7;\n    --color-text-day: #d5d6db;\n    --color-text-weeknum: #95969b;\n    --color-text-today: var(--lyra-accent);\n    --color-button: #c1c2c7;\n    --color-arrow: #b9babf;\n    --color-dot: #c2c3c8;\n    --color-background-heading: transparent;\n    --color-background-weeknum: transparent;\n    --color-background-day: transparent;\n    --color-background-weekend: #73747909;\n    --interactive-accent: #3f4043;\n    --interactive-accent-hover: #515255;\n    --text-on-accent: #f5f6fb;\n  }\n  body.lyra-on .workspace .workspace-leaf-content[data-type=copilot-chat-view] {\n    --background-primary: #0e0e10;\n    --background-primary-alt: #121214;\n    --background-secondary: #131315;\n    --background-secondary-alt: #171719;\n    --background-modifier-form-field: #0d0d0f;\n    --background-modifier-border: #b3b4b93b;\n    --background-modifier-border-hover: #b3b4b973;\n    --background-modifier-hover: #8e8f9422;\n    --dropdown-background: #171719;\n    --text-muted: #c3c4c9;\n    --text-faint: #a2a3a8;\n    --text-accent: var(--lyra-accent);\n    --code-background: #09090b;\n    --interactive-normal: #1f1f21;\n    --interactive-hover: #2b2c2f;\n    --interactive-accent: #4b4c4f;\n    --interactive-accent-hover: #5e5f62;\n  }\n  body.lyra-on .workspace .workspace-leaf-content:is([data-type=graph],[data-type=localgraph]) {\n    --graph-line: #6c6d72;\n    --graph-node: #d6d7dc;\n    --graph-node-focused: var(--lyra-accent);\n    --graph-node-tag: #bbbcc1;\n    --graph-node-attachment: #babbc0;\n    --graph-node-unresolved: #a4a5aa;\n    --graph-text: #e7e8ed;\n    --menu-background: #101012f7;\n    --menu-border-color: var(--lyra-line);\n  }\n  body.lyra-on .workspace .workspace-leaf-content:is([data-type=graph],[data-type=localgraph]) .graph-controls.is-close {\n    background-color: #101012c7;\n    border-color: var(--lyra-line);\n  }\n  /* Third-party tracker controls inherit the workbench surface. Keep colored\n     data points, chart legends, thresholds and SVG fills owned by each plugin. */\n  body.lyra-on .workspace-leaf-content[data-type=markdown]\n  :is(.block-language-simple-time-tracker,.simple-time-tracker,.block-language-tracker,.block-language-heatmap-calendar,.heatmap-calendar) {\n    --background-primary: #0e0e10;\n    --background-secondary: #161618;\n    --background-primary-alt: #121214;\n    --background-secondary-alt: #1f1f21;\n    --background-modifier-form-field: #0f0f11;\n    --background-modifier-border: #aaabb03b;\n    --background-modifier-hover: #7f808526;\n    --interactive-normal: #1f1f21;\n    --interactive-hover: #303134;\n    --text-normal: var(--lyra-text);\n    --text-muted: #c1c2c7;\n    --text-faint: #9e9fa4;\n    --icon-color: #cacbd0;\n    --table-header-background: #1e1e20;\n    --table-border-color: #b1b2b736;\n    --table-row-background-hover: #8e8f9422;\n    --heatmap-calendar-default-bg-color: #202022;\n    color: var(--text-normal);\n  }\n  body.lyra-on .workspace-leaf-content[data-type=markdown]\n  :is(.block-language-simple-time-tracker,.simple-time-tracker)\n  :is(input:not([type]),input[type=text],input[type=number],input[type=time],input[type=datetime-local],textarea) {\n    color-scheme: dark;\n    color: var(--lyra-text);\n    caret-color: var(--lyra-accent);\n    background-color: var(--background-modifier-form-field);\n    border-color: var(--background-modifier-border);\n    box-shadow: inset 0 0 0 1px #bebfc41a;\n    border-radius: 6px;\n  }\n  body.lyra-on .workspace-leaf-content[data-type=markdown]\n  :is(.block-language-simple-time-tracker,.simple-time-tracker) :is(input,textarea):focus-visible {\n    border-color: var(--lyra-accent);\n    box-shadow: 0 0 0 2px #acadb224;\n  }\n  body.lyra-on .app-container .status-bar {\n    --status-bar-background: #0c0c0ec9;\n    --status-bar-text-color: #bbbcc1;\n    --background-modifier-hover: #acadb21a;\n    --text-muted: #bbbcc1;\n    --icon-color: #bbbcc1;\n    background: var(--status-bar-background);\n    color: var(--status-bar-text-color);\n    border-color: #a2a3a825;\n  }\n}";
// A vault-scoped, in-memory index. No note text is kept here. The full list
// (including attachments) is lazy, for the global graph or a root-wide journal.
// Opening a journal in a specific folder does not need the global list.
const lyraCatalogs=new WeakMap();
function lyraCatalog(vault){
 return lyraCatalogs.get(vault)||new LyraCatalog(vault);
}
function lyraAttachCatalog(plugin){
 const vault=plugin.app.vault, catalog=new LyraCatalog(vault);
 lyraCatalogs.set(vault,catalog);
 for(const event of ['create','rename','delete','modify']){
   plugin.registerEvent(vault.on(event,(file,oldPath)=>{
     if(event==='modify')catalog.saved(file);
     else catalog.changed(event,file,oldPath);
     if(event!=='create'){
       plugin.calendarCache.delete(file.path);
       plugin.dayCache.delete(file.path);
     }
     if(event==='rename'){
       plugin.calendarCache.delete(oldPath);
       plugin.dayCache.delete(oldPath);
     }
   }));
 }
 plugin.register(()=>{
   if(lyraCatalogs.get(vault)===catalog)lyraCatalogs.delete(vault);
   catalog.reset();
 });
}
const lyraPeriodKey=path=>/(?:^|\/)(\d{4}-(?:\d\d-\d\d|W\d\d))\.md$/i.exec(path)?.[1];
class LyraPeriods{
 constructor(folder){
   this.folder=folder;
   this.paths=new Map();
   this.matches=new Map();
   this.dirty=true;
 }
 change(path,added){
   if(!path?.startsWith(this.folder))return;
   const key=lyraPeriodKey(path);
   if(!key)return;
   let choices=this.matches.get(key);
   if(added){
     if(!choices)this.matches.set(key,choices=new Set());
     choices.add(path);
   }else if(!choices?.delete(path))return;
   if(!choices.size){
     this.matches.delete(key);this.paths.delete(key);return;
   }
   const canonical=this.folder+key+'.md';
   this.paths.set(key,choices.has(canonical)?canonical:choices.values().next().value);
 }
 rebuild(catalog){
   this.paths.clear();this.matches.clear();
   if(!this.folder){
     for(const file of catalog.files().values())this.change(file.path,true);
   }else{
     const root=catalog.vault.getAbstractFileByPath(this.folder.slice(0,-1));
     const stack=root?.children?[root]:[];
     while(stack.length){
       for(const entry of stack.pop().children){
         if(entry.children)stack.push(entry);
         else if(entry.extension?.toLowerCase()==='md')this.change(entry.path,true);
       }
     }
   }
   this.dirty=false;
 }
}
class LyraCatalog{
 constructor(vault){this.vault=vault;this.reset()}
 reset(){
   this.all=null;this.sorted=null;this.head=null;
   this.rank=new WeakMap();this.sequence=0;
   this.periods=new Map();
 }
 // Preserve vault order when multiple edits have the same timestamp.
 add(file){
   this.all.set(file.path,file);
   if(!this.rank.has(file))this.rank.set(file,this.sequence++);
 }
 files(){
   if(!this.all){
     const entries=this.vault.getFiles();
     this.all=new Map();
     for(const file of entries)this.add(file);
   }
   return this.all;
 }
 graph(order){
   if(!this.sorted)this.sorted=Array.from(this.files().values()).sort((a,b)=>order.compare(a.path,b.path));
   return this.sorted;
 }
 dates(folder){
   let group=this.periods.get(folder);
   if(!group)this.periods.set(folder,group=new LyraPeriods(folder));
   if(group.dirty)group.rebuild(this);
   return group.paths;
 }
 recent(){
   if(!this.head)this.head=lyraRecentFiles(this.files().values(),this.rank).map(file=>({file,mtime:file.stat.mtime}));
   return this.head.map(item=>item.file);
 }
 saved(file){
   // Updating one file only touches the ten cached rows. Reconsider the
   // whole ranking on demand if a sync tool moves a winner back in time.
   if(!this.head||file.extension?.toLowerCase()!=='md')return;
   const mtime=file.stat.mtime;
   const old=this.head.find(row=>row.file===file);
   if(old&&old.mtime>mtime){this.head=null;return}
   if(old&&old.mtime===mtime)return;
   if(!old&&this.head.length===10&&mtime<this.head[9].mtime)return;
   if(old)this.head.splice(this.head.indexOf(old),1);
   const i=this.head.findIndex(row=>row.mtime<mtime||
     (row.mtime===mtime&&this.rank.get(row.file)>this.rank.get(file)));
   this.head.splice(i<0?this.head.length:i,0,{file,mtime});
   if(this.head.length>10)this.head.pop();
 }
 changed(event,file,oldPath){
   if(file.children){
     // Obsidian can report a whole folder move as one event. Rebuild only
     // affected scopes, on the next request, keeping readers' Map identities.
     if(event!=='create'){
       this.all=this.sorted=this.head=null;
       this.rank=new WeakMap();this.sequence=0;
     }
     for(const [folder,group] of this.periods){
       if([file.path,oldPath].some(p=>p&&((p+'/').startsWith(folder)||folder.startsWith(p+'/'))))group.dirty=true;
     }
     return;
   }
   const removed=event==='rename'?oldPath:event==='delete'?file.path:null;
   const added=event!=='delete';
   for(const group of this.periods.values()){
     if(group.dirty)continue;
     if(removed)group.change(removed,false);
     if(added)group.change(file.path,true);
   }
   if(!this.all)return;
   this.sorted=null;
   if(removed){
     this.all.delete(removed);
     if(this.head?.some(row=>row.file===file))this.head=null;
   }
   if(added){this.add(file);this.saved(file)}
 }
}
// A leaf may represent another view of the same path, for example a
// backlinks pane. Match a document tab by its full vault path and type.
// Use public view state to inspect deferred tabs without loading each one.
const lyraDocumentViews=new Set(['markdown','canvas','bases','pdf','image','audio','video']);
function lyraFindOpenTab(workspace,file){
 const recent=workspace.getMostRecentLeaf?.(),active=workspace.activeLeaf;
 const main=workspace.containerEl?.ownerDocument;
 let found=null,best=-1;
 workspace.iterateAllLeaves(leaf=>{
   if(best===5)return;
   const node=leaf.containerEl;
   if(node?.closest?.('.mod-left-split,.mod-right-split,.hover-popover,.popover'))return;
   const root=leaf.getRoot?.();
   if(root&&(root===workspace.leftSplit||root===workspace.rightSplit))return;
   try{
     const view=leaf.view;
     const state=leaf.isDeferred||!view?.file||!view?.getViewType?leaf.getViewState?.():null;
     if((state?.state?.file??view?.file?.path)!==file.path)return;
     const type=state?.type??view?.getViewType?.();
     if(file.extension.toLowerCase()==='md'?type!=='markdown':
       !lyraDocumentViews.has(type)&&!view?.canAcceptExtension?.(file.extension))return;
   }catch{
     // A third-party view restoring its own state must not block navigation.
     return;
   }
   const score=leaf===active?5:leaf===recent?4:
     leaf.parent&&leaf.parent===active?.parent?3:
     node?.ownerDocument!==main?0:node?.closest?.('.lyra-shelf')?1:2;
   if(score>best){found=leaf;best=score}
 });
 return found;
}

async function lyraOpenFile(plugin,file){
 const path=file?.path;
 if(!path||plugin.dead)return;
 const pending=plugin.pendingFiles??=new Map();
 if(pending.has(path))return pending.get(path);
 // Publish the pending operation before any synchronous workspace events.
 const task=Promise.resolve().then(async()=>{
   const {workspace,vault}=plugin.app;
   if(plugin.dead||vault.getAbstractFileByPath(path)!==file)return;
   const tab=lyraFindOpenTab(workspace,file);
   if(!tab){
     const leaf=workspace.getLeaf('tab');
     await leaf.openFile(file,{active:true});
     return leaf;
   }
   // Do not reopen existing views or replace their cursor, scroll or pin state.
   await workspace.revealLeaf(tab);
   if(plugin.dead||tab.containerEl?.isConnected===false)return;
   const doc=tab.containerEl?.ownerDocument;
   if(doc&&doc!==workspace.containerEl?.ownerDocument)doc.defaultView?.focus();
   workspace.setActiveLeaf(tab,{focus:true});
   return tab;
 });
 pending.set(path,task);
 try{return await task}finally{pending.delete(path)}
}
// The directory lives entirely in a rendered Markdown block. Only paths and
// TFile references are indexed. A note save never rebuilds the folder tree.
function lyraDirectoryIndex(files,sourcePath){
 const folders=new Map(),notes=[];
 function folder(path,name){
   const f={path,name,count:0,folders:[],notes:[]};
   folders.set(path,f);
   return f;
 }
 const root=folder('','全部笔记');
 for(const file of files){
   if(file.path===sourcePath||file.extension?.toLowerCase()!=='md')continue;
   const parts=file.path.split('/');
   parts.pop();
   let parent=root;
   root.count++;
   for(const name of parts){
     const path=parent.path?parent.path+'/'+name:name;
     let f=folders.get(path);
     if(!f){
       f=folder(path,name);
       parent.folders.push(f);
     }
     f.count++;
     parent=f;
   }
   parent.notes.push(file);
   notes.push({file,name:file.basename.toLowerCase(),path:file.path.toLowerCase()});
 }
 return {root,folders,notes};
}
function lyraDirectorySearch(notes,query){
 const term=query.trim().toLowerCase();
 const ranked=[[],[],[],[]];
 for(const item of notes){
   const rank=item.name===term?0:item.name.startsWith(term)?1:
     item.name.includes(term)?2:item.path.includes(term)?3:-1;
   if(rank>=0)ranked[rank].push(item.file);
 }
 return ranked.flat();
}
function lyraRegisterDirectory(plugin){
 const {MarkdownRenderChild}=require('obsidian');
 const vault=plugin.app.vault,catalog=lyraCatalog(vault),mounted=new Set();
 const order=new Intl.Collator('zh-CN',{numeric:true});
 // Block disposal and plugin unload can occur in either order.
 plugin.register(()=>{for(const stop of mounted)stop()});
 plugin.registerMarkdownCodeBlockProcessor('lyra-home',(_source,el,ctx)=>{
   const owner=vault.getAbstractFileByPath(ctx.sourcePath);
   const block=new MarkdownRenderChild(el);
   ctx.addChild(block);
   const doc=el.ownerDocument,win=doc.defaultView,events=new win.AbortController();
   function add(parent,tag,cls,text){
     const node=doc.createElement(tag);
     node.className=cls;
     if(text!==undefined)node.textContent=text;
     parent.append(node);
     return node;
   }
   function button(parent,cls){
     const b=add(parent,'button',cls);
     b.type='button';
     return b;
   }
   function icon(parent,name){
     const span=add(parent,'span','lyd-icon');
     span.setAttribute('aria-hidden','true');
     setIcon(span,name);
   }
   const root=add(el,'section','lyra-directory');
   root.setAttribute('aria-label','笔记目录');
   add(root,'style','',LYRA_DIRECTORY_STYLE);
   const header=add(root,'div','lyd-row');
   icon(header,'library');
   add(header,'span','lyd-title','笔记目录');
   const summary=add(header,'span','lyd-stat');
   const field=add(root,'label','lyd-field');
   icon(field,'search');
   const input=add(field,'input','lyd-input');
   input.type='search';
   input.placeholder='搜索全部笔记或路径';
   input.setAttribute('aria-label',input.placeholder);
   input.autocomplete='off';
   input.spellcheck=false;
   const recent=add(root,'div','lyd-recent');
   const trail=add(root,'div','lyd-row lyd-trail');
   trail.setAttribute('aria-live','polite');
   const list=add(root,'div','lyd-list');
   const pager=add(root,'div','lyd-row lyd-pager');
   const limit=16,targets=new WeakMap();
   let index,current='',term='',hits=[],page=0,live=true;
   let visible=true,rebuild=true,refresh=true,timer,searchTimer;
   const sourcePath=()=>owner?.path||ctx.sourcePath;
   function fileRow(parent,file){
     const row=button(parent,'lyd-file');
     row.dataset.path=file.path;
     targets.set(row,file);
     const path=file.path.slice(0,file.path.lastIndexOf('/')+1);
     const folder=path?path.slice(0,-1):'根目录';
     row.setAttribute('aria-label',file.path);
     if(parent===list)icon(row,'file-text');
     const name=add(row,'span','lyd-name');
     add(name,'span','lyd-cut',file.basename);
     if(term||parent!==list)add(name,'span','lyd-cut lyd-sub',folder);
     icon(row,'arrow-up-right');
   }
   function showRecent(){
     recent.replaceChildren();
     const files=catalog.recent().filter(f=>f.path!==sourcePath()).slice(0,3);
     if(!files.length)return;
     add(recent,'div','lyd-section','最近编辑');
     const grid=add(recent,'div','lyd-cards');
     for(const file of files)fileRow(grid,file);
   }
   function draw(){
     const group=index.folders.get(current)||index.root;
     current=group.path;
     const folders=term?[]:group.folders,files=term?hits:group.notes;
     const total=files.length+folders.length,pages=Math.ceil(total/limit);
     page=Math.max(0,Math.min(page,pages-1));
     recent.hidden=!!term||!!current;
     trail.replaceChildren();list.replaceChildren();pager.replaceChildren();
     if(term||current){
       const back=button(trail,'lyd-back');
       back.dataset.folder=term?current:current.split('/').slice(0,-1).join('/');
       back.setAttribute('aria-label',term?'退出搜索':'返回上级目录');
       icon(back,'arrow-left');
     }
     add(trail,'span','lyd-cut',term?'搜索结果':current||'全部笔记');
     if(term||current)add(trail,'span','lyd-stat',(term?files.length:group.count)+' 篇');
     if(!total)add(list,'div','lyd-empty',term?'未找到匹配的笔记':'暂无其他笔记');
     for(let i=page*limit;i<Math.min(total,(page+1)*limit);i++){
       if(i>=folders.length){fileRow(list,files[i-folders.length]);continue}
       const dir=folders[i],row=button(list,'lyd-folder');
       row.dataset.folder=dir.path;
       icon(row,'folder');
       add(row,'span','lyd-cut',dir.name);
       add(row,'span','lyd-stat',String(dir.count));
       icon(row,'chevron-right');
     }
     pager.hidden=pages<2;
     if(pages>1){
       const control=(label,offset)=>{
         const b=button(pager,'lyd-turn');
         b.textContent=label;b.dataset.step=String(offset);
         b.disabled=page+offset<0||page+offset>=pages;
       };
       control('上一页',-1);
       add(pager,'span','lyd-page',(page+1)+' / '+pages);
       control('下一页',1);
     }
   }
   function update(){
     if(!live||!visible)return;
     if(rebuild){
       index=lyraDirectoryIndex(catalog.graph(order),sourcePath());
       summary.textContent=index.root.count+' 篇笔记';
       if(term)hits=lyraDirectorySearch(index.notes,term);
       draw();
     }
     if(refresh||rebuild)showRecent();
     rebuild=refresh=false;
   }
   function schedule(structural){
     if(!live)return;
     rebuild||=structural;
     refresh=true;
     win.clearTimeout(timer);
     if(visible)timer=win.setTimeout(update,240);
   }
   function search(){
     win.clearTimeout(searchTimer);
     if(!live)return;
     const next=input.value.trim();
     if(next===term)return;
     term=next;page=0;
     hits=term?lyraDirectorySearch(index.notes,term):[];
     draw();
   }
   async function open(file){
     // A renamed row can follow the same file. Never open a replacement
     // created at the old path while an update is waiting to run.
     if(!file||vault.getAbstractFileByPath(file.path)!==file||
        file.extension?.toLowerCase()!=='md'||file.path===sourcePath()){
       schedule(true);return;
     }
     try{await lyraOpenFile(plugin,file)}
     catch{if(live)new Notice('暂时无法打开这篇笔记。')}
   }
   const opts={signal:events.signal};
   input.addEventListener('input',e=>{
     win.clearTimeout(searchTimer);
     if(!e.isComposing)searchTimer=win.setTimeout(search,80);
   },opts);
   input.addEventListener('compositionend',search,opts);
   input.addEventListener('keydown',e=>{
     if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
     if(e.key!=='Escape'&&e.key!=='Enter')return;
     e.preventDefault();e.stopPropagation();
     if(e.key==='Escape'){input.value='';search();return}
     search();
     if(!e.repeat&&hits[page*limit])void open(hits[page*limit]);
   },opts);
   root.addEventListener('click',e=>{
     const b=e.target.closest('button');
     if(!b||b.disabled)return;
     const {path,folder,step}=b.dataset;
     if(path){void open(targets.get(b));return}
     if(folder!==undefined){
       input.value=term='';hits=[];current=folder;page=0;
     }else if(step)page+=Number(step);
     else return;
     draw();
     const first=list.querySelector('button')||input;
     first.focus({preventScroll:true});
     first.scrollIntoView({block:'nearest'});
   },opts);
   const refs=['create','delete','rename','modify'].map(event=>vault.on(event,(file,old)=>{
     if(event==='modify'&&file===owner)return;
     if(file.children||file.extension?.toLowerCase()==='md'||/\.md$/i.test(old))schedule(event!=='modify');
   }));
   update();
   const observer=win.IntersectionObserver&&new win.IntersectionObserver(entries=>{
     visible=entries[entries.length-1].isIntersecting;
     if(visible&&(rebuild||refresh))update();
   });
   observer?.observe(root);
   function stop(){
     if(!live)return;
     live=false;
     win.clearTimeout(timer);win.clearTimeout(searchTimer);
     events.abort();observer?.disconnect();
     for(const ref of refs)vault.offref(ref);
     mounted.delete(stop);
     root.remove();
     hits=[];index=null;
   }
   mounted.add(stop);
   block.register(stop);
 });
}
// Configuration is read at the time of the click. Neither template nor
// plugin settings are copied to Lyra storage. Paths must remain in the vault.
function lyraRelative(raw) {
  const path=String(raw||'').trim().replace(/\\/g,'/').replace(/\/+$/,'');
  if(!path)return '';
  if(/^\/|[:\x00-\x1f]|(?:^|\/)\.(?:\.?(?:$|\/)|[^/])/.test(path))return null;
  return normalizePath(path);
}
function lyraDaily(app) {
  const daily=app.plugins?.getPlugin?.('periodic-notes')?.settings?.daily;
  const core=app.internalPlugins?.plugins?.['daily-notes'];
  const legacy='Calendar/Journal/Daily';
  const configured=daily?.enabled?daily:core?.enabled?core.instance?.options:null;
  const fallback=app.vault.getAbstractFileByPath(legacy)?.children?legacy:'';
  const path=lyraRelative(configured?.folder??fallback);
  const template=lyraRelative(configured?.template);
  const format=String(configured?.format||'YYYY-MM-DD').trim();
  return {folder:path?path+'/':'',template,format,valid:path!==null&&template!==null};
}
function lyraFindDay(vault,folder,day) {
  const direct=vault.getAbstractFileByPath(folder+day+'.md');
  if(direct)return direct;
  const path=lyraCatalog(vault).dates(folder).get(day);
  return path?vault.getAbstractFileByPath(path):null;
}
async function lyraDailyText(app,config,day) {
  if(!config.template)return '';
  const name=/\.md$/i.test(config.template)?config.template:config.template+'.md';
  const file=app.vault.getAbstractFileByPath(name);
  if(file?.extension!=='md')throw Error('找不到日记模板，请核对模板路径。');
  const text=await app.vault.cachedRead(file);
  // Templater processes its own syntax on the create event, exactly once.
  // Lyra never interprets scripts or modifies a note after creating it.
  if(text.includes('<%')&&!app.plugins?.getPlugin?.('templater-obsidian')?.settings?.trigger_on_file_creation)
    throw Error('请先启用 Templater 的新建文件触发选项，再使用此日记模板。');
  const selected=moment(day,'YYYY-MM-DD',true);
  return text.replace(/\{\{\s*(title|time|date|yesterday|tomorrow)\s*(?::([^}]+))?\}\}/gi,(_,token,format)=>{
    const key=token.toLowerCase();
    if(key==='title')return config.key||day;
    if(key==='time')return moment().format(format?.trim()||'HH:mm');
    const offset=key==='yesterday'?-1:key==='tomorrow'?1:0;
    return selected.clone().add(offset,'days').format(format?.trim()||'YYYY-MM-DD');
  });
}
async function lyraOpenDay(plugin,day,openFile,week=null,alive=()=>!!plugin.desk&&!plugin.dead) {
  if(plugin.dead||!/^\d{4}-\d\d-\d\d$/.test(day)||!moment(day,'YYYY-MM-DD',true).isValid())return;
  const app=plugin.app,vault=app.vault,config=week||lyraDaily(app);
  if(!week&&!config.valid){new Notice('日记或模板路径无效，请检查日记设置。');return}
  const {folder}=config;
  const key=week?.key||day, target=folder+key+'.md';
  const pending=plugin.pendingDays??=new Map();
  if(pending.has(target))return pending.get(target);
  const visit=async()=>{
    let file=lyraFindDay(vault,folder,key);
    if(!file){
      if(!week&&config.format!=='YYYY-MM-DD')throw Error('Lyra 暂时只支持 YYYY-MM-DD 日记格式，未创建文件。');
      if(folder&&!vault.getAbstractFileByPath(folder.slice(0,-1))?.children)
        throw Error(week?'找不到周记文件夹，请核对周记设置。':'找不到日记文件夹，请核对日记设置。');
      if((week||plugin.options?.confirmDay)&&!await lyraConfirmNote(plugin,target,!!week))return;
      if(!alive())return;
      const text=await lyraDailyText(app,config,day);
      if(!alive())return;
      file=lyraFindDay(vault,folder,key);
      if(!file){
        try{file=await vault.create(target,text)}
        catch(error){
          file=lyraFindDay(vault,folder,key);
          if(!file)throw Error('日记创建失败，请检查目录和写入权限。',{cause:error});
        }
      }
    }
    if(file.extension!=='md')throw Error('日记路径已被其他文件占用。');
    if(alive())await openFile(file);
  };
  const job=Promise.resolve().then(visit).catch(error=>{
    if(!plugin.dead)new Notice(error.message||'日记打开失败。')
  }).finally(()=>pending.delete(target));
  pending.set(target,job);
  return job;
}
// Month arithmetic uses civil dates at UTC midnight. The local clock only
// chooses "today", using the same zone as the dashboard.
const LYRA_DAY=86400000;
const lyraDayTime=day=>Date.parse(day+'T00:00:00Z');
const lyraDayKey=time=>new Date(time).toISOString().slice(0,10);
function lyraShiftMonth(day,offset) {
 const d=new Date(lyraDayTime(day));
 const first=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset,1);
 const y=new Date(first).getUTCFullYear();
 if(y<1000||y>9999)return day;
 const end=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset+1,0);
 return lyraDayKey(Math.min(end,first+(d.getUTCDate()-1)*LYRA_DAY));
}
function lyraWeek(day) {
 const ms=lyraDayTime(day);
 const monday=ms-((new Date(ms).getUTCDay()+6)%7)*LYRA_DAY;
 const thu=new Date(monday+3*LYRA_DAY),y=thu.getUTCFullYear();
 const number=1+Math.floor((+thu-Date.UTC(y,0,1))/(7*LYRA_DAY));
 return {start:lyraDayKey(monday),number,key:y+'-W'+String(number).padStart(2,'0')};
}
function lyraMonth(month) {
 const first=lyraDayTime(month+'-01'), d=new Date(first);
 const last=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0);
 const weeks=[];
 for(let monday=lyraDayTime(lyraWeek(month+'-01').start);monday<=last;monday+=7*LYRA_DAY){
   const week=lyraWeek(lyraDayKey(monday));
   week.dates=Array.from({length:7},(_,i)=>lyraDayKey(monday+i*LYRA_DAY));
   weeks.push(week);
 }
 return weeks;
}
function lyraMoveDate(day,key) {
 if(key==='PageUp'||key==='PageDown')return lyraShiftMonth(day,key==='PageUp'?-1:1);
 if(key==='Home')return day.slice(0,8)+'01';
 if(key==='End')return lyraDayKey(Date.UTC(+day.slice(0,4),+day.slice(5,7),0));
 const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[key];
 if(!Number.isInteger(delta))return null;
 const ms=lyraDayTime(day)+delta*LYRA_DAY,y=new Date(ms).getUTCFullYear();
 return y<1000||y>9999?day:lyraDayKey(ms);
}
function lyraMonthMarkup(month,days,today,selected,active,showWeeks=true) {
 let html=(showWeeks?'<span class="lcal-label">周</span>':'')+Array.from('一二三四五六日',d=>'<span>'+d+'</span>').join('');
 for(const w of lyraMonth(month)){
   if(showWeeks)html+='<button type="button" class="lcal-week" data-week="'+w.start+'"><span class="lyc-sr">'+w.key+' · 查看这一周</span><span aria-hidden="true">'+w.number+'</span></button>';
   for(const day of w.dates){
     if(!day.startsWith(month)){html+='<span></span>';continue}
     const exists=days.has(day), current=day===today;
     const classes=[current?'lyc-today':'',exists?'lyc-has-note':'',active&&days.get(day)===active?'lcal-open':''].filter(Boolean);
     html+='<button type="button" data-day="'+day+'" tabindex="'+(day===selected?'0':'-1')+'" class="'+classes.join(' ')+'"'+(current?' aria-current="date"':'')+'><span class="lyc-sr">'+day+' · '+(exists?'打开日记':'创建日记')+'</span><span aria-hidden="true">'+Number(day.slice(-2))+'</span><span class="lcal-dots" aria-hidden="true">'+(exists?'<i></i>':'')+'</span></button>';
   }
 }
 return html;
}
function lyraDaySummary(source) {
 const text=source.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,'')
   .replace(/^[ \t]*(?:\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*(?:\x60{3,}|~{3,})[ \t]*\r?$/gm,'')
   .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->/g,'');
 const tasks=text.match(/^\s*(?:>\s*)*[-+*]\s+\[[ xX]\]/gm)||[];
 const pending=tasks.filter(t=>t.endsWith('[ ]')).length;
 const words=(text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]+/gu)||[]).length;
 const excerpt=text.replace(/^\s*[-+*]\s+\[[ xX]\]\s+/gm,' · ').replace(/\[[^\]\n]*::[^\]\n]*\]/g,'').replace(/[#*_>|=\[\]]+/g,' ').replace(/\s+/g,' ').trim().slice(0,120);
 return {words,pending,total:tasks.length,excerpt};
}
// Cache only small summaries, never full note bodies. Read just the displayed
// month, in small batches. Never scan the vault on hover or month changes.
async function lyraMonthDetails(plugin,grid,days,alive,update=()=>{}) {
 const cache=plugin.calendarCache??=new Map(),vault=plugin.app.vault;
 const buttons=[...grid.querySelectorAll('button[data-day].lyc-has-note')];
 let fresh=0;
 for(let i=0;i<buttons.length;i++){
   if(!alive())return;
   const b=buttons[i],day=b.dataset.day,file=vault.getAbstractFileByPath(days.get(day));
   if(!file?.stat)continue;
   const {mtime,size}=file.stat;
   let entry=cache.get(file.path);
   if(!entry||entry.file!==file||entry.mtime!==mtime||entry.size!==size){
     if(size>1048576)continue;
     let text;
     try{text=await vault.cachedRead(file)}catch{continue}
     if(!alive())return;
     if(mtime!==file.stat.mtime||size!==file.stat.size)continue;
     entry={file,mtime,size,...lyraDaySummary(text)};
     if(cache.size>=100)cache.delete(cache.keys().next().value);
     cache.set(file.path,entry);
     fresh++;
   }
   if(!alive()||!b.isConnected)return;
   const interval=plugin.options.wordsPerDot;
   const n=interval?Math.max(1,Math.min(5,Math.floor(entry.words/interval))):1;
   const dots=b.querySelector('.lcal-dots');
   if(n!==1||entry.pending||dots.childElementCount!==1||dots.firstElementChild?.className)dots.innerHTML='<i></i>'.repeat(n)+(entry.pending?'<i class="lcal-todo"></i>':'');
   b.querySelector('.lyc-sr').textContent=day+' · '+entry.words+' 字'+(entry.pending?' · '+entry.pending+' 项待办':'')+' · 打开日记';
   update(day,entry);
   // Cached summaries fit in one paint. Yield only between batches of new reads.
   if(fresh===5&&i+1<buttons.length){
     fresh=0;
     await new Promise(resolve=>setTimeout(resolve,0));
   }
 }
}
function lyraIndexDays(vault,folder){return lyraCatalog(vault).dates(folder)}
function lyraDayMenu(app,event,path,onOpen) {
 const file=path&&app.vault.getAbstractFileByPath(path);
 if(!file)return;
 event.preventDefault();event.stopPropagation();
 const menu=new LyraMenu();
 menu.addItem(item=>item.setTitle('打开日记').setIcon('file-text').onClick(onOpen));
 app.workspace.trigger('file-menu',menu,file,'lyra-calendar');
 menu.showAtMouseEvent(event);
}

function lyraWeekTarget(app,start) {
 const options=app.plugins?.getPlugin?.('periodic-notes')?.settings?.weekly;
 const configured=options?.enabled?options:null;
 const folder=lyraRelative(configured?.folder),template=lyraRelative(configured?.template);
 const format=String(configured?.format||'GGGG-[W]WW').trim();
 // Weekly filenames are ISO week years. Never silently create a fallback
 // when another naming convention or an unsafe path is configured.
 if(folder===null||template===null||!['GGGG-[W]WW','gggg-[W]ww'].includes(format))return null;
 const key=lyraWeek(start).key;
 return {key,folder:folder?folder+'/':'',template,format,weekly:true};
}
class LyraCreateConfirm extends Modal {
 constructor(plugin,target,weekly,resolve){
   super(plugin.app);this.owner=plugin;this.target=target;this.weekly=weekly;this.answer=resolve;
 }
 onOpen(){
   this.setTitle(this.weekly?'创建周记？':'创建日记？');
   this.contentEl.createEl('p',{text:'保存位置 · '+this.target});
   new Setting(this.contentEl).addButton(b=>b.setButtonText('取消').onClick(()=>this.close()))
     .addButton(b=>b.setButtonText('确认创建').setCta().onClick(()=>{this.ok=true;this.close()}));
 }
 onClose(){
   if(this.owner.calendarConfirm===this)this.owner.calendarConfirm=null;
   this.answer(!!this.ok);this.contentEl.empty();
 }
}
function lyraConfirmNote(plugin,target,weekly) {
 if(plugin.calendarConfirm)return Promise.resolve(false);
 return new Promise(resolve=>{
   plugin.calendarConfirm=new LyraCreateConfirm(plugin,target,weekly,resolve);
   plugin.calendarConfirm.open();
 });
}
class LyraCalendar extends Modal {
 constructor(plugin,day,week){
   super(plugin.app);this.owner=plugin;
   const today=dayInShanghai();
   const active=plugin.app.workspace.getActiveFile();
   this.folder=lyraDaily(plugin.app).folder;
   this.active=active?.path;
   const current=active?.path?.startsWith(this.folder)&&active.extension==='md'&&/^[1-9]\d{3}-\d\d-\d\d$/.test(active.basename)&&moment(active.basename,'YYYY-MM-DD',true).isValid()?active.basename:today;
   this.day=day||current;this.week=week;this.today=today;
   this.rev=0;this.refs=[];
 }
 onOpen(){
   const el=this.contentEl,doc=el.ownerDocument;
   this.live=true;
   this.graph=this.owner.session;
   if(this.graph){this.graph.calendarOpen=true;this.graph.syncVisibility?.()}
   this.modalEl.classList.add('lyra-calendar-modal');
   this.setTitle('日历');
   this.modalEl.createEl('style',{text:LYRA_CALENDAR_STYLE});
   this.abort=new doc.defaultView.AbortController();
   const signal=this.abort.signal;
   this.days=lyraIndexDays(this.app.vault,this.folder);
   const listen=(type,fn)=>el.addEventListener(type,fn,{signal});
   listen('click',e=>this.click(e));
   listen('keydown',e=>this.key(e));
   listen('contextmenu',e=>{
     const day=e.target.closest('button[data-day]')?.dataset.day;
     if(day)lyraDayMenu(this.app,e,this.days.get(day),()=>this.visit(day));
   });
   const inspect=e=>{
     const b=e.target.closest('button[data-day]');
     if(!b||b.contains(e.relatedTarget))return;
     this.preview(b.dataset.day);
   };
   listen('pointerover',inspect);listen('focusin',inspect);
   const changed=(file,old)=>{
     const relevant=path=>{
       if(typeof path!=='string')return false;
       if(file.children)return this.week||(path+'/').startsWith(this.folder)||this.folder.startsWith(path+'/');
       const day=lyraPeriodKey(path);
       if(!day)return false;
       if(this.week&&day.includes('W'))return day===lyraWeek(this.week).key;
       if(!path.startsWith(this.folder))return false;
       return this.week?lyraWeek(day).start===this.week:day.startsWith(this.day.slice(0,7));
     };
     if(!this.live||(!relevant(file.path)&&!relevant(old)))return;
     clearTimeout(this.timer);
     this.timer=setTimeout(()=>{
       if(!this.live)return;
       this.days=lyraIndexDays(this.app.vault,this.folder);
       this.render(false);
     },160);
   };
   for(const event of ['modify','create','delete','rename'])this.refs.push(this.app.vault.on(event,changed));
   this.render(true);
 }
 scheduleFocus(selector){
   const rev=this.rev;
   this.contentEl.ownerDocument.defaultView.requestAnimationFrame(()=>{
     if(this.live&&rev===this.rev)this.contentEl.querySelector(selector)?.focus({preventScroll:true});
   });
 }
 render(focus){
   this.rev++;
   const el=this.contentEl;
   const old=el.ownerDocument.activeElement;
   const restore=!focus&&el.contains(old)?old?.dataset?.day:null;
   const month=this.day.slice(0,7),year=Number(month.slice(0,4));
   const btn=(action,label,icon)=>'<button type="button" data-cal="'+action+'" aria-label="'+label+'">'+(icon?'<span data-symbol="'+icon+'"></span>':label)+'</button>';
   const info=this.week?lyraWeek(this.week):null;
   let content;
   const dates=!info&&el.querySelector('.lcal-dates');
   const weeks=this.owner.options.showWeekNumbers;
   const title=year+' 年 '+Number(month.slice(5))+' 月';
   if(dates&&dates.classList.contains('with-weeks')===!!weeks){
     // Preserve controls, icons and delegated events when paging across months.
     el.querySelector('.lcal-head strong').textContent=title;
     dates.innerHTML=lyraMonthMarkup(month,this.days,this.today,this.day,this.active,weeks);
   }else if(info){
     const rows=Array.from({length:7},(_,i)=>{
       const day=lyraDayKey(lyraDayTime(info.start)+i*LYRA_DAY);
       const exists=this.days.has(day);
       return '<button type="button" data-day="'+day+'" class="'+(exists?'lyc-has-note':'')+'"><span class="lyc-sr">'+day+'</span><span>周'+'一二三四五六日'[i]+'</span><strong>'+day+'</strong><span class="lcal-dots" aria-hidden="true"></span><small>'+(exists?'打开日记':'新建日记')+'</small></button>';
     }).join('');
     const cfg=lyraWeekTarget(this.app,info.start);
     const has=cfg&&lyraFindDay(this.app.vault,cfg.folder,cfg.key);
     content='<div class="lcal-head">'+btn('back','返回月历','arrow-left')+'<strong>'+info.key+'</strong>'+btn('weekly',has?'打开周记':'创建周记')+'</div><div class="lcal-week-list">'+rows+'</div>';
   }else{
     content='<div class="lcal-head"><strong>'+title+'</strong>'+
       btn('today','今天')+btn('prev-year','上一年','chevrons-left')+btn('prev','上个月','chevron-left')+
       btn('next','下个月','chevron-right')+btn('next-year','下一年','chevrons-right')+'</div>'+
       '<div class="lcal-dates'+(weeks?' with-weeks':'')+'">'+lyraMonthMarkup(month,this.days,this.today,this.day,this.active,weeks)+'</div>';
   }
   if(content){
     el.innerHTML=content+'<div class="lcal-legend"><span><i></i>日记</span><span><i class="lcal-todo"></i>待办</span><small></small></div>'+
       '<div class="lcal-detail"><strong></strong><div></div></div>';
     for(const b of el.querySelectorAll('[data-symbol]'))setIcon(b,b.dataset.symbol);
   }
   const total=el.querySelectorAll('button.lyc-has-note').length;
   el.querySelector('.lcal-legend small').textContent=(info?'本周':'本月')+'已记录 '+total+' 天';
   const target=restore||(info?info.start:this.day);
   this.preview(target);
   const rev=this.rev;
   void lyraMonthDetails(this.owner,el,this.days,()=>this.live&&rev===this.rev,
     day=>{if(day===this.peek)this.preview(day)});
   if(focus||restore)this.scheduleFocus('button[data-day="'+target+'"]');
 }
 preview(day){
   const path=this.days.get(day);
   const entry=path&&this.owner.calendarCache?.get(path);
   const data=entry&&entry.file.stat.mtime===entry.mtime&&entry.file.stat.size===entry.size?entry:null;
   const detail=this.contentEl.querySelector('.lcal-detail');
   this.peek=day;
   detail.querySelector('strong').textContent=day+(data?'  ·  '+data.words+' 字'+(data.total?'  ·  任务 '+(data.total-data.pending)+' / '+data.total:''):path?'  ·  已有日记':'  ·  暂无日记');
   detail.querySelector('div').textContent=data?.excerpt||path||(this.owner.options.confirmDay?'选择此日期后确认创建日记':'选择此日期将新建日记');
 }
 key(e){
   if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;
   const day=e.target.closest('button[data-day]')?.dataset.day;
   if(!day)return;
   if(e.key==='Enter'){
     e.preventDefault();e.stopPropagation();
     if(!e.repeat)this.visit(day);
     return;
   }
   const next=lyraMoveDate(day,e.key);
   if(!next||next<"1000-01-01"||next>"9999-12-31")return;
   e.preventDefault();e.stopPropagation();
   this.day=next;
   if(this.week)this.week=lyraWeek(next).start;
   const button=this.contentEl.querySelector('button[data-day="'+next+'"]');
   if(!button)this.render(true);
   else{e.target.tabIndex=-1;button.tabIndex=0;button.focus()}
 }
 click(e){
   const button=e.target.closest('button');
   if(!button||!this.live)return;
   const {cal,day,week}=button.dataset;
   if(day){this.visit(day);return}
   if(week){this.week=week;this.render(true);return}
   if(cal==='weekly'){
     const cfg=lyraWeekTarget(this.app,this.week);
     if(!cfg){new Notice('请检查周记目录和模板，周记格式需为 GGGG-[W]WW。');return}
     this.visit(this.week,cfg);return;
   }
   if(cal==='back')this.week=null;
   else if(cal==='today')this.day=dayInShanghai();
   else{
     const offset={prev:-1,next:1,'prev-year':-12,'next-year':12}[cal];
     if(!offset)return;
     this.day=lyraShiftMonth(this.day,offset);
   }
   this.render(true);
 }
 visit(day,weekly){
   if(!this.live||this.opening)return;
   this.opening=true;
   const plugin=this.owner;
   lyraOpenDay(plugin,day,async file=>{
     if(!this.live)return;
     this.close();
     if(plugin.session)return plugin.open(file,plugin.session);
     if(plugin.desk)return plugin.desk.openFile(file);
     await lyraOpenFile(plugin,file);
   },weekly,()=>this.live&&!plugin.dead).finally(()=>{this.opening=false});
 }
 onClose(){
   this.live=false;this.rev++;
   if(this.graph){this.graph.calendarOpen=false;this.graph.syncVisibility?.();this.graph=null}
   this.abort?.abort();clearTimeout(this.timer);
   for(const ref of this.refs)this.app.vault.offref(ref);
   this.refs=[];this.contentEl.empty();
   // Let the closing key event finish before handing Escape back to the graph.
   queueMicrotask(()=>{if(this.owner.calendarModal===this)this.owner.calendarModal=null});
 }
}
// Keep the exact snapshot out of the data rendered in the dashboard.
const lyraTaskSources = new WeakMap();
const lyraTaskWrites = new WeakSet();

function lyraTimestamp(value) {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) {
    // Older versions of the tracker used Unix timestamps in seconds.
    return Number(value) * (Number(value) < 1e11 ? 1000 : 1);
  }
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function lyraReadTimer(lines, result) {
  let tracker;
  try { tracker = JSON.parse(lines.join('\n')); } catch { return; }
  if (!Array.isArray(tracker?.entries)) return;
  const todo = tracker.entries.slice();
  while (todo.length) {
    const entry = todo.pop();
    if (!entry || typeof entry !== 'object') continue;
    if (Array.isArray(entry.subEntries) && entry.subEntries.length) {
      // After pause/resume the parent is just a container for the active intervals.
      for (const part of entry.subEntries) todo.push(part);
      continue;
    }
    const start = lyraTimestamp(entry.startTime);
    if (!Number.isFinite(start)) continue;
    if (entry.endTime == null || entry.endTime === '') {
      result.running = true;
      result.starts.push(start);
    } else {
      const end = lyraTimestamp(entry.endTime);
      if (Number.isFinite(end) && end >= start) result.elapsed = (result.elapsed ?? 0) + end - start;
    }
  }
}

function lyraStudySeconds(parsed, now = Date.now()) {
  let elapsed = parsed?.elapsed ?? null;
  for (const start of parsed?.starts ?? []) {
    if (now >= start) elapsed = (elapsed ?? 0) + (now - start);
  }
  return elapsed == null ? null : Math.floor(elapsed / 1000);
}

const lyraBoxLine = /^([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[)([ xX])\](?=[ \t]|$)/;
function lyraMarkdownSource(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function lyraParseToday(source, file) {
  const snapshot = {source: lyraMarkdownSource(source), file, path: file?.path};
  const result = {tasks: [], running: false, starts: [], elapsed: null};
  const lines = snapshot.source.split('\n');
  let yaml = /^---[ \t]*$/.test(lines[0]);
  let fence = null, comment = null, section = '未分组', sectionLine = -1;
  const indents = [0];

  function visible(content) {
    // Ignore multiline Obsidian and HTML comments. Inline code may itself
    // contain literal comment markers.
    let out = '', pos = 0;
    while (pos < content.length) {
      if (comment) {
        const end = content.indexOf(comment, pos);
        if (end < 0) break;
        pos = end + comment.length;
        comment = null;
        out += ' ';
      } else {
        const token = /\\.|(\x60+).*?\1|%%|<!--/g;
        token.lastIndex = pos;
        const hit = token.exec(content);
        if (!hit) return out + content.slice(pos);
        out += content.slice(pos, hit.index);
        pos = token.lastIndex;
        if (hit[0] === '<!--') comment = '-->';
        else if (hit[0] === '%%') comment = '%%';
        else out += hit[0];
      }
    }
    return out;
  }

  for (let line = 0; line < lines.length; line++) {
    const raw = lines[line];
    if (yaml) {
      if (line > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(raw)) yaml = false;
      continue;
    }
    const prefix = /^(?: {0,3}>[ \t]?)+/.exec(raw)?.[0] ?? '';
    const content = raw.slice(prefix.length);
    if (fence) {
      const close = /^[ \t]*(\x60{3,}|~{3,})[ \t]*$/.exec(content);
      if (close && close[1].startsWith(fence.marker)) {
        if (fence.timer) lyraReadTimer(fence.timer, result);
        fence = null;
      } else if (fence.timer) fence.timer.push(content);
      continue;
    }
    if (!content.trim()) continue;
    const indent = /^[ \t]*/.exec(content)[0].replace(/\t/g, '    ').length;
    while (indent < indents[indents.length - 1]) indents.pop();
    if (!comment && indent >= indents[indents.length - 1] + 4) continue;
    const open = !comment && /^[ \t]*(\x60{3,}|~{3,})(.*)$/.exec(content);
    if (open) {
      fence = {marker: open[1], timer: open[2].trim() === 'simple-time-tracker' ? [] : null};
      continue;
    }
    const text = visible(content);
    const heading = /^[ \t]*#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
    if (heading) {
      section = heading[1].replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, name, alias) => alias || name);
      sectionLine = line;
      continue;
    }
    const list = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/.exec(text);
    if (!list) continue;
    indents.push(list[0].replace(/\t/g, '    ').length);
    const box = lyraBoxLine.exec(text);
    if (!box || !content.startsWith(box[0])) continue;
    const label = text.slice(box[0].length).trim();
    if (!label) continue;
    const task = {text: label, done: box[2] !== ' ', section, sectionLine, line};
    lyraTaskSources.set(task, {snapshot, prefix, content, line, done: task.done});
    result.tasks.push(task);
  }
  return result;
}

function lyraTodayEditor(app, file) {
  let editor = null;
  for (const leaf of app.workspace?.getLeavesOfType?.('markdown') ?? []) {
    const view = leaf.view;
    if (view?.file !== file || !view.editor || view.getMode?.() === 'preview') continue;
    if (editor && editor.getValue() !== view.editor.getValue()) {
      throw Error('日记在多个编辑窗口中的内容不一致，请先确认日记。');
    }
    editor = view.editor;
  }
  return editor;
}

async function lyraNextTaskLine(app, path, content, done) {
  const box = lyraBoxLine.exec(content);
  const column = box[1].length;
  const simple = content.slice(0, column) + (done ? ' ' : 'x') + content.slice(column + 1);
  const api = app.plugins?.getPlugin?.('obsidian-tasks-plugin')?.apiV1;
  if (typeof api?.executeToggleTaskDoneCommand !== 'function') return simple;
  const next = await api.executeToggleTaskDoneCommand(content, path);
  const check = typeof next === 'string' && lyraBoxLine.exec(next);
  // A recurrence can emit a second task. Other custom states can remove a line.
  // Keep those operations in the native editor, where the user sees the result.
  if (!check || /[\r\n]/.test(next) || (check[2] !== ' ') === done) {
    throw Error('此任务包含重复规则或特殊状态，请直接在日记中操作。');
  }
  // Accept the completion date from Tasks, retaining the original list marker.
  const body = content.slice(box[0].length);
  const replacement = next.slice(check[0].length);
  const plain = s => s.replace(/✅\s*\d{4}-\d\d-\d\d|\[completion::\s*\d{4}-\d\d-\d\d\]/gi, '').trim().replace(/[ \t]+/g, ' ');
  if (plain(body) !== plain(replacement)) throw Error('此操作还会更改其他任务信息，请直接在日记中操作。');
  if (body.trim() === replacement.trim()) return simple;
  return simple.slice(0, box[0].length) + replacement;
}

async function lyraToggleTask(app, file, task) {
  const info = lyraTaskSources.get(task);
  const vault = app.vault;
  const conflict = () => Error('日记已更改，请刷新今日任务后再试。');
  if (!info || file?.extension !== 'md' || lyraTaskWrites.has(file)) throw conflict();
  const {snapshot, prefix, content, line, done} = info;
  const path = file.path;
  if (snapshot.file && (snapshot.file !== file || snapshot.path !== path)) throw conflict();
  function verifyFile() {
    if (file.path !== path || vault.getAbstractFileByPath(path) !== file) throw conflict();
  }
  function checkSource(source) {
    verifyFile();
    if (lyraMarkdownSource(source) !== snapshot.source) throw conflict();
  }

  lyraTaskWrites.add(file);
  try {
    verifyFile();
    const next = prefix + await lyraNextTaskLine(app, path, content, done);
    const editor = lyraTodayEditor(app, file);
    if (editor) {
      // Edit through CodeMirror so pending changes and native undo survive.
      const source = editor.getValue();
      checkSource(source);
      const bom = !line && source.startsWith('\uFEFF') ? 1 : 0;
      editor.replaceRange(next, {line, ch: bom}, {line, ch: bom + prefix.length + content.length});
      return lyraParseToday(editor.getValue(), file);
    }
    let updated;
    await vault.process(file, source => {
      checkSource(source);
      if (lyraTodayEditor(app, file)) throw conflict();
      // Preserve mixed CRLF/LF and any BOM byte for byte outside the target line.
      const parts = source.split(/(\r\n?|\n)/);
      parts[2 * line] = (!line && source.startsWith('\uFEFF') ? '\uFEFF' : '') + next;
      updated = parts.join('');
      return updated;
    });
    return lyraParseToday(updated, file);
  } finally {
    lyraTaskWrites.delete(file);
  }
}
// Tracker is a view of the diary fields. No DataviewJS from the vault is evaluated.
function lyraDuration(seconds) {
 const n=Math.max(0,Math.round(seconds)),two=v=>String(v).padStart(2,'0');
 return Math.floor(n/3600)+':'+two(Math.floor(n/60)%60)+':'+two(n%60);
}
function lyraDayDetail(data,k,i) {
 const seconds=data.seconds[k]?.[i], kg=data.weights[i];
 let label=data.series[k][i]?'已打卡':'无打卡记录';
 if(seconds!=null)label+=' · '+lyraDuration(seconds);
 if(k===3&&kg!=null)label+=' · '+kg+' kg';
 return label;
}
function lyraCellColor(data,k,i,tone) {
 if(!data.series[k][i])return '#18181a';
 const minutes=data.durations[k]?.[i];
 return tone+(minutes==null?'d9':Math.round(115+140*Math.min(minutes/120,1)).toString(16));
}
function lyraActivityGrid(data,k,today,selected,tone) {
 const offset=(new Date(data.dates[0]+'T00:00:00Z').getUTCDay()+6)%7;
 let months='',cells='';
 for(const [i,date] of data.dates.entries()){
   const slot=i+offset,col=1+Math.floor(slot/7),row=1+(slot%7);
   if(date.endsWith('-01'))months+='<span style="grid-column:'+col+'/span 3;grid-row:1">'+Number(date.slice(5,7))+' 月</span>';
   const active=selected===date;
   cells+='<button type="button" class="'+(date===today?'today ':'')+(active?'sel':'')+'" data-day="'+i+'" aria-label="'+date+' · '+lyraDayDetail(data,k,i)+'" tabindex="'+(active?0:-1)+'" style="grid-column:'+col+';grid-row:'+row+';--cell:'+lyraCellColor(data,k,i,tone)+'"></button>';
 }
 return '<div class="atlas-calendar"><div class="atlas-weekdays" aria-hidden="true">一<br>二<br>三<br>四<br>五<br>六<br>日</div><div class="atlas-scroll" style="--weeks:'+Math.ceil((data.dates.length+offset)/7)+'"><div class="atlas-months">'+months+'</div><div class="heat">'+cells+'</div></div></div>';
}
// Same recorded points and least-squares line as Tracker. Preserve the
// differences between a duration of zero, a missed day and a missing value.
function lyraTrend(values) {
 const n=values.length;
 if(n<2)return null;
 const mid=(n-1)/2,mean=values.reduce((s,v)=>s+v,0)/n;
 const slope=values.reduce((s,v,i)=>s+(i-mid)*(v-mean),0)/(n*(n*n-1)/12);
 return [mean-mid*slope,mean+mid*slope];
}
function lyraActivityChart(data,k,prefs,large=false) {
 if(k===2)return '';
 const weight=k===3,entries=[];
 data.dates.forEach((day,i)=>{
   const raw=weight?data.weights[i]:data.seconds[k][i];
   if(Number.isFinite(raw))entries.push({i,day,v:weight?raw:raw/3600});
 });
 const title=weight?'体重 · kg':data.categories[k]+' 时长 · 小时';
 const tone=weight?prefs.weightLine:k===0?prefs.javaBar:prefs.algoBar;
 const heading='<div class="section split"><b>'+title+'</b><span class="dim">'+(weight?'<i class="atlas-trend" style="color:'+prefs.trendLine+'"></i>趋势线　':'')+entries.length+' 条记录</span></div>';
 if(!entries.length)return heading+'<p>所选年份暂无'+(weight?'体重':'时长')+'记录</p>';
 const values=entries.map(e=>e.v), trend=weight&&lyraTrend(values);
 const extent=trend?[...values,...trend]:values;
 const low=weight?Math.max(0,Math.floor(Math.min(...extent)-.25)):0;
 const high=Math.max(low+1,Math.ceil(Math.max(...extent)+(weight?.25:0)));
 const n=entries.length,width=Math.max(430,n*(large?20:14)+20),span=width-20,step=span/n;
 const y=v=>113-99*(v-low)/(high-low), x=i=>10+(i+.5)*step;
 let labels='',axes='',marks='',line='',targets='',last=-100;
 for(let i=0;i<=4;i++){
   const value=low+(high-low)*i/4,top=y(value);
   labels+='<text x="32" y="'+(top+3)+'" text-anchor="end">'+Number(value.toFixed(2))+'</text>';
   axes+='<path d="M0 '+top+'H'+width+'" stroke="#b6b7bc25"/>';
 }
 entries.forEach(({day,v,i},j)=>{
   const a=x(j), b=y(v),w=Math.min(large?18:13,step*.68);
   if(a-last>64&&(j===n-1||x(n-1)-a>57)||j===n-1){
     axes+='<text x="'+Math.max(20,Math.min(width-20,a))+'" y="132" text-anchor="middle">'+day.slice(5)+'</text>';last=a;
   }
   if(weight){
     line+=(j?'L':'M')+a+' '+b;
     marks+='<circle cx="'+a+'" cy="'+b+'" r="3.4"/>';
   }else{
     marks+='<rect x="'+(a-w/2)+'" y="'+Math.min(112,b)+'" width="'+w+'" height="'+Math.max(1,113-b)+'" rx="2"/>';
   }
   targets+='<rect data-sample="'+i+'" x="'+(a-step/2)+'" y="6" width="'+step+'" height="112" fill="transparent"><title>'+day+' · '+(weight?v+' kg':lyraDuration(v*3600))+'</title></rect>';
 });
 const path=weight?'<path d="'+line+'" stroke="'+tone+'" stroke-width="2" fill="none"/>':'';
 const trendPath=trend?'<path d="M'+x(0)+' '+y(trend[0])+' L'+x(n-1)+' '+y(trend[1])+'" stroke="'+prefs.trendLine+'" stroke-width="2" fill="none"/>':'';
 const scale=large?1.42:1;
 return heading+'<div class="atlas-plot" style="--scale:'+scale+'"><svg class="atlas-scale" viewBox="0 0 38 140" aria-hidden="true">'+labels+'</svg><div class="atlas-chart"><svg viewBox="0 0 '+width+' 140" role="img" aria-label="'+title+'" preserveAspectRatio="none" style="width:'+Math.ceil(width*scale)+'px;min-width:100%">'+axes+path+trendPath+'<g fill="'+tone+'">'+marks+'</g>'+targets+'</svg></div></div>';
}
// Draw once per viewport size. The camera transforms nodes, never this surface.
function lyraSky(ctx,w,h){
 ctx.fillStyle='#06070a';ctx.fillRect(0,0,w,h);
 function wash(x,y,r,tint){
   const color=ctx.createRadialGradient(x,y,0,x,y,r);
   color.addColorStop(0,tint);color.addColorStop(1,tint.slice(0,7)+'00');
   ctx.fillStyle=color;ctx.fillRect(0,0,w,h);
 }
 wash(w*.49,h*.46,Math.max(w*.47,h*.75),'#1c1e26aa');
 wash(w*.14,-h*.14,Math.max(w*.54,h*.84),'#2426337a');
 wash(w*.96,h*.94,Math.max(w*.35,h*.43),'#1a1c2542');
 let seed=92027;
 const next=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
 const count=Math.min(180,Math.round(w*h/8700));
 for(let i=0;i<count;i++){
   const x=next()*w,y=next()*h,r=.45+next()*.74;
   ctx.fillStyle=i%13?'#ced3e451':'#e4e6f391';
   ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
 }
}
// Cache the reverse edges of Obsidian's resolved link table for this sidebar.
// Event handlers record source names only. The sidebar calls the lookup after
// the editor is idle and only when a visible note needs its neighbours.
function lyraNeighbors(cache,vault,listen,queueGraph){
 const outgoing=new Map(),incoming=new Map(),dirty=new Set();
 let table=null,queued=false,hasDetails=false;
 function schedule(){
   if(queued)return;
   queued=true;
   queueGraph();
 }
 function invalidate(){
   table=null;
   dirty.clear();
   schedule();
 }
 listen(cache,'resolve',file=>{
   const path=file?.path;
   if(typeof path!=='string'||!path){invalidate();return}
   hasDetails=true;
   if(table)dirty.add(path);
   schedule();
 });
 listen(cache,'resolved',()=>{
   // A completion without source events can follow an index reset.
   if(!hasDetails)invalidate();
   else schedule();
   hasDetails=false;
 });
 // A folder move, deletion or previously unresolved target can change
 // several source rows, even on hosts that emit only one file event.
 for(const event of ['create','delete','rename'])listen(vault,event,invalidate);
 function refresh(source){
   const row=table[source];
   const next=row?Object.keys(row).filter(to=>to!==source&&row[to]):[];
   const previous=outgoing.get(source);
   if(previous){
     if(previous.length===next.length&&previous.every((to,i)=>to===next[i]))return;
     for(const to of previous){
       const back=incoming.get(to);
       back.delete(source);
       if(!back.size)incoming.delete(to);
     }
   }
   if(!next.length){outgoing.delete(source);return}
   outgoing.set(source,next);
   for(const to of next){
     let back=incoming.get(to);
     if(!back)incoming.set(to,back=new Set());
     back.add(source);
   }
 }
 return (target,links)=>{
   queued=false;
   if(!target)return [];
   if(table!==links){
     table=links;
     outgoing.clear();incoming.clear();
     for(const source of Object.keys(table))refresh(source);
   }else for(const source of dirty)refresh(source);
   dirty.clear();
   return incoming.get(target)||[];
 };
}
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
// Keep each native leaf and ribbon action in its own container. Obsidian owns
// the visibility menu, drag gestures and third-party callbacks.
const {Menu:LyraMenu}=require('obsidian');
const lyraRibbonItems=new WeakMap();
const lyraTools=[
 ['files','文件列表','folder-closed'],['search','搜索笔记','search'],
 ['local','局部图谱','waypoints'],['track','活动追踪','chart-no-axes-combined'],
 ['calendar','日历','calendar-days'],['chat','Copilot','bot'],
 ['preferences','外观与动效','sliders-horizontal'],['more','其他标签页与工具','ellipsis']
];
class LyraDesk {
 constructor(plugin){
   this.plugin=plugin;this.o=plugin.options;this.app=plugin.app;this.ws=this.app.workspace;
   this.doc=this.ws.containerEl?.ownerDocument||document;this.win=this.doc.defaultView;
   this.body=this.doc.body;this.abort=new this.win.AbortController();this.signal=this.abort.signal;
   this.nodes=[];this.events=[];this.buttons={};this.parked=new Set();this.single=new Set();
   this.left='';this.right=false;this.focus=false;this.pane='track';this.expanded=false;this.folded=!this.o.sidePanel;
 }
 add(parent,tag,cls,before=null){
   const el=this.doc.createElement(tag);el.className=cls;
   parent.insertBefore(el,before);this.nodes.push(el);return el
 }
 button(bar,key,label,icon,title=''){
   const b=this.doc.createElement('button');b.type='button';b.dataset.lyra=key;
   b.setAttribute('aria-label',label);bar.append(b);
   if(icon){const slot=this.doc.createElement('span');slot.className='lyra-glyph';setIcon(slot,icon);b.append(slot)}
   if(title){const t=this.doc.createElement('span');t.textContent=title;t.className='lyra-label';b.append(t)}
   (this.buttons[key]??=[]).push(b);
   b.addEventListener('mousedown',e=>{if(e.button===0)e.preventDefault()},{signal:this.signal});
   b.addEventListener('click',()=>this.action(key),{signal:this.signal});return b
 }
 // A trusted vault may restore its ribbon after the workbench mounts.
 // Register the actions with Obsidian even while the ribbon is detached.
 // Reuse the native column and its original callbacks.
 installTools(){
   const {plugin}=this;
   let tools=lyraRibbonItems.get(plugin);
   if(!tools)lyraRibbonItems.set(plugin,tools=new Map());
   this.tools=tools;
   for(const [key,title,icon] of lyraTools){
     let element=tools.get(key);
     if(!element){
       element=plugin.addRibbonIcon(icon,'Lyra · '+title,()=>plugin.desk?.action(key));
       element.dataset.lyra=key;
       tools.set(key,element);
     }
     if(element.hasAttribute('data-lyra-off')){
       element.hidden=false;
       element.removeAttribute('data-lyra-off');
     }
     this.buttons[key]=[element];
   }
   this.railObserver=new this.win.MutationObserver(()=>this.bindRail());
   this.bindRail();
 }
 bindRail(){
   if(this.signal.aborted)return;
   const {main,railObserver:observer}=this;
   const workspace=main.querySelector('.workspace');
   const owner=this.buttons.files[0].closest('.workspace-ribbon');
   const rail=owner&&main.contains(owner)?owner:main.querySelector('.workspace-ribbon.mod-left');
   if(rail!==this.rail){
     this.releaseRail();
     this.rail=rail;
   }
   // Only observe container changes and ribbon items, never the editor tree.
   observer.disconnect();
   for(const el of [main,workspace,rail])if(el)observer.observe(el,{childList:true});
   if(!rail)return;
   rail.classList.add('lyra-rail');
   const actions=rail.querySelector('.side-dock-actions');
   if(actions!==this.ribbonOrder?.group){
     this.ribbonOrder?.destroy();
     this.ribbonOrder=actions?new LyraRibbonOrder(this.plugin,actions,this.win,()=>this.bindRail()):null;
   }
   this.ribbonOrder?.restore();
   // A native visibility toggle can change only the button's inline display.
   if(actions)for(const item of actions.children){
     observer.observe(item,{attributes:true,attributeFilter:['style','hidden']});
   }
   for(const group of rail.querySelectorAll('.side-dock-actions,.side-dock-settings')){
     observer.observe(group,{childList:true});
   }
   const count=rail.querySelectorAll('.side-dock-ribbon-action:not([hidden])').length;
   rail.style.setProperty('--lyra-action-count',String(Math.max(1,count)));
 }
 releaseRail(){
   this.ribbonOrder?.destroy();this.ribbonOrder=null;
   this.rail?.classList.remove('lyra-rail');
   this.rail?.style.removeProperty('--lyra-action-count');
   this.rail=null;
 }
 mount(startHome=false){
   const {doc,win,ws,signal,body}=this;
   const main=doc.querySelector('.horizontal-main-container'),container=main?.parentElement;
   if(!main||!container||!main.querySelector('.workspace'))throw Error('Native workspace missing');
   this.main=main;
   this.showingGraph=startHome||!!this.plugin.session;
   body.classList.toggle('lyra-graph',this.showingGraph);
   this.style=this.add(doc.head,'style','lyra-css');this.style.textContent=LYRA_CSS;
   this.sky=this.add(main,'div','lyra-sky',main.firstChild);this.sky.setAttribute('aria-hidden','true');
   const head=this.head=this.add(container,'header','lyra-head',main);
   const logo=this.button(head,'brand','Lyra · 知识图谱');logo.innerHTML=LYRA_MARK;
   this.button(head,'desk','工作台','panels-top-left','工作台');
   const spacer=doc.createElement('div');spacer.className='lyra-space';head.append(spacer);
   const cmd=this.button(head,'command','打开命令面板','terminal','命令面板');
   let key;try{key=this.app.hotkeyManager?.printHotkeyForCommand?.('command-palette:open')}catch{}
   if(key&&key.length<23){const kbd=doc.createElement('kbd');kbd.textContent=key;cmd.append(kbd)}
   this.button(head,'inspector','切换信息栏','panel-right');
   this.button(head,'focus','切换专注模式','scan','专注');
   const clock=this.clock=doc.createElement('time');head.append(clock);
   const time=new Intl.DateTimeFormat('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});
   const now=()=>{clock.textContent=time.format(new Date())};
   const wide=win.matchMedia('(min-width:1041px)');
   const tick=()=>{
     win.clearInterval(this.clockTimer);
     if(wide.matches&&!doc.hidden){now();this.clockTimer=win.setInterval(now,1000)}
   };
   wide.addEventListener('change',tick,{signal});
   doc.addEventListener('visibilitychange',tick,{signal});tick();
   this.installTools();
   const aside=this.aside=this.add(main,'aside','lyra-context');aside.setAttribute('aria-label','关联与学习追踪');
   this.apply();
   const on=(event,callback)=>this.events.push(ws.on(event,callback));
   on('active-leaf-change',leaf=>this.active(leaf));
   on('file-open',file=>{
     if(this.plugin.session&&!this.plugin.session.busy&&file&&this.lastFile!==file)this.plugin.hide();
     this.lastFile=file;this.update()
   });
   this.lastFile=ws.getActiveFile();this.recent=ws.getMostRecentLeaf?.(ws.rootSplit);
   this.collapsed=[ws.leftSplit?.collapsed,ws.rightSplit?.collapsed];
   on('layout-change',()=>{
     if(!this.rail?.isConnected||!this.rail.classList.contains('lyra-rail'))this.bindRail();
     const c=[ws.leftSplit?.collapsed,ws.rightSplit?.collapsed];
     if(this.collapsed[0]!==c[0])this.left=c[0]?'':(this.left||'native');
     if(this.collapsed[1]!==c[1])this.right=!c[1];
     this.collapsed=c;this.update()
   });
   const capture={capture:true,passive:true,signal};
   const editor=e=>e.target.closest?.('.mod-root .cm-editor,.mod-root .inline-title');
   const typing=e=>{if(editor(e))this.activity(true)};
   for(const type of ['beforeinput','input','compositionupdate'])doc.addEventListener(type,typing,capture);
   doc.addEventListener('compositionstart',e=>{
     if(editor(e)){this.composing=true;this.activity(true)}
   },capture);
   const finish=()=>{if(this.composing){this.composing=false;this.activity(true)}};
   doc.addEventListener('compositionend',finish,capture);
   doc.addEventListener('focusout',finish,capture);
   win.addEventListener('blur',finish,{signal});
   // CodeMirror can handle strokes directly without an input event.
   doc.addEventListener('keydown',e=>{
     if(!e.altKey&&!e.ctrlKey&&!e.metaKey&&(e.key.length===1||['Backspace','Delete','Enter','Process'].includes(e.key)))typing(e)
   },capture);
   const scroll=e=>{
     if(e.target.closest?.('.workspace'))this.activity(false)
   };
   main.addEventListener('wheel',scroll,capture);
   main.addEventListener('scroll',scroll,capture);
   doc.addEventListener('focusin',e=>{
     if(e.target.closest?.('.mod-left-split')&&!this.left)this.nativeSide('left');
     if(e.target.closest?.('.mod-right-split')&&!this.right)this.nativeSide('right')
   },{signal});
   doc.addEventListener('pointerdown',e=>{
     if(this.left&&e.target.closest?.('.mod-root')&&!body.classList.contains('is-grabbing')){this.left='';this.update()}
   },{signal});
   win.addEventListener('resize',()=>this.update(),{signal});
   this.sync()
 }
 // Keep native edits synchronous. Only pause our own decorative work.
 setBusy(busy){
   if(this.busy===busy)return;
   this.busy=busy;
   this.context?.setBusy(busy||this.showingGraph||this.aside.hidden);
   this.plugin.trackerNote?.setBusy(busy||this.showingGraph);
 }
 activity(typing){
   if(this.showingGraph||this.signal.aborted)return;
   this.setBusy(true);
   // One deadline for key repeats, inertial scrolling and IME composition.
   this.resumeAt=Math.max(this.resumeAt||0,this.win.performance.now()+(typing?1450:650));
   if(this.pause)return;
   const resume=()=>{
     this.pause=0;
     if(this.signal.aborted)return;
     const left=this.resumeAt-this.win.performance.now();
     if(left>0){this.pause=this.win.setTimeout(resume,Math.ceil(left));return}
     if(this.composing)return;
     this.setBusy(false);
   };
   this.pause=this.win.setTimeout(resume,typing?1450:650);
 }
 active(leaf){
   if(!leaf||this.signal.aborted)return;
   const node=leaf.containerEl;if(node?.ownerDocument!==this.doc)return;
   if(node.closest('.mod-left-split'))this.nativeSide('left',leaf.view?.getViewType?.());
   else if(node.closest('.mod-right-split'))this.nativeSide('right');
   else if(node.closest('.mod-root')){
     this.recent=leaf;
     this.left='';
     if(node.closest('.lyra-shelf'))this.selectGroup(node.closest('.workspace-split.mod-root'),node);
     this.update()
   }
 }
 nativeSide(side,type){
   if(this.plugin.session&&!this.plugin.session.busy)this.plugin.hide();
   this.focus=false;
   if(side==='left'){this.left=type||this.left||'native'}
   else{this.right=true}
   this.update()
 }
 update(){
   if(this.scheduled||this.signal.aborted)return;
   this.scheduled=this.win.requestAnimationFrame(()=>{this.scheduled=0;this.sync()})
 }
 apply(){
   const o=this.o;
   this.body.classList.add('lyra-on');this.body.classList.toggle('lyra-motion',o.motion);
   this.vars={'--lyra-accent':o.accent,'--lyra-font':o.size+'px','--lyra-opacity':o.intensity/100,'--lyra-glass':1-o.trans/100};
   for(const [k,v] of Object.entries(this.vars))this.body.style.setProperty(k,String(v));
   this.sync()
 }
 scene(on){
   this.showingGraph=on;
   this.body.classList.toggle('lyra-graph',on);
   if(this.plugin.dead)return;
   this.plugin.trackerNote?.setBusy(!!this.busy||on);
   this.sync()
 }
 // Show only the active tab group, even inside a nested horizontal/vertical
 // split. Keep each native group attached so implicit switching and plugin
 // unloading restore all pinned tabs, handles and original proportions.
 selectGroup(root,active){
   if(!root)return;
   const next=new Set(),parents=new Set();
   let split=root;
   while(split.matches('.workspace-split')){
     const branches=[...split.children].filter(n=>n.matches('.workspace-tabs,.workspace-split'));
     if(!branches.length)break;
     if(branches.length>1)parents.add(split);
     const chosen=branches.find(n=>active&&n.contains(active))||branches[0];
     for(const item of branches)if(item!==chosen)next.add(item);
     split=chosen;
   }
   for(const node of this.parked)if(!next.has(node))node.classList.remove('lyra-shelf');
   for(const node of next)node.classList.add('lyra-shelf');
   this.parked=next;
   for(const node of this.single)if(!parents.has(node))node.classList.remove('lyra-single');
   for(const node of parents)if(!this.single.has(node))node.classList.add('lyra-single');
   this.single=parents;
 }
 more(){
   const menu=new LyraMenu(),button=this.buttons.more[0];
   this.menu?.hide();this.menu=menu;
   menu.onHide(()=>{if(this.menu===menu)this.menu=null});
   const add=(name,icon,fn)=>menu.addItem(item=>item.setTitle(name).setIcon(icon).onClick(fn));
   add('Obsidian 设置','settings',()=>this.command('app:open-settings'));
   const tabs=[];
   this.ws.iterateAllLeaves(leaf=>{
     const node=leaf.containerEl;
     if(node?.ownerDocument===this.doc&&node.closest('.lyra-shelf'))tabs.push(leaf);
   });
   if(tabs.length)menu.addSeparator();
   for(const leaf of tabs)add(leaf.getDisplayText()||'未命名标签页','file',()=>{
     if(!leaf.containerEl?.isConnected)return;
     this.left='';this.right=false;
     this.selectGroup(leaf.containerEl.closest('.workspace-split.mod-root'),leaf.containerEl);
     this.ws.setActiveLeaf(leaf,{focus:true});this.update()
   });
   const box=button.getBoundingClientRect();
   menu.showAtPosition({x:box.right+8,y:box.top});
 }
 sync(){
   if(this.signal.aborted)return;
   const {ws,doc,body,win}=this,graph=this.showingGraph;
   const root=doc.querySelector('.workspace-split.mod-root');
   const active=ws.activeLeaf?.containerEl;
   this.selectGroup(root,active&&root?.contains(active)?active:this.recent?.containerEl);
   const left=!this.focus&&!!this.left,right=!this.focus&&this.right;
   const narrow=win.innerWidth<990;
   const hasAside=!this.focus&&!right&&(narrow?this.expanded:!this.folded);
   for(const [k,v] of Object.entries({'left':left,'right':right,'focus':this.focus,'overlay':narrow&&hasAside})){
     body.classList.toggle('lyra-'+k,!!v)
   }
   const hidden=!hasAside||graph;
   if(this.aside.hidden!==hidden)this.aside.hidden=hidden;
   this.context?.setBusy(hidden||!!this.busy);
   for(const [k,on] of Object.entries({brand:graph,desk:!graph,inspector:hasAside&&!graph,focus:!graph&&this.focus,files:left&&this.left==='file-explorer',search:left&&this.left==='search',chat:right,local:hasAside&&this.pane==='local',track:hasAside&&this.pane==='track',calendar:hasAside&&this.pane==='calendar'})){
     for(const b of this.buttons[k])if(b.getAttribute('aria-pressed')!==String(!!on))b.setAttribute('aria-pressed',String(!!on))
   }
   const label=this.buttons.focus[0].querySelector('.lyra-label'),text=this.focus&&!graph?'退出专注':'专注';
   if(label.textContent!==text)label.textContent=text;
   if(graph)return;
   if(this.aside.hidden)return;
   if(this.context)this.context.refresh(ws.getActiveFile());
   else this.context=mountLyraContext({app:this.app,doc,el:this.aside,plugin:this.plugin,signal:this.signal,
     openFile:file=>this.openFile(file),openDay:day=>this.plugin.openDay(day,file=>this.openFile(file)),
     openGraph:file=>this.plugin.show(false,file),
     openNative:type=>this.openNative(type),settings:this.o,setIcon});
   if(this.busy)this.context.setBusy(true);
 }
 async openFile(file){
   if(!file||this.app.vault.getAbstractFileByPath(file.path)!==file)return;
   try{if(this.win.innerWidth<810)this.expanded=false;
     await lyraOpenFile(this.plugin,file);this.update()
   }catch{new Notice('无法打开这篇笔记。')}
 }
 async openNative(type){
   const leaf=this.ws.getLeavesOfType(type)[0];
   if(!leaf){new Notice('请先在 Obsidian 中打开'+({'copilot-chat-view':' Copilot ','search':'搜索','file-explorer':'文件列表'}[type]||'对应')+'窗格。');return}
   const left=leaf.containerEl.closest('.mod-left-split'),right=leaf.containerEl.closest('.mod-right-split');
   this.focus=false;this.expanded=false;
   if(left)this.left=type;
   if(right)this.right=true;
   this.sync();
   try{
     await this.ws.revealLeaf(leaf);
     if(this.signal.aborted)return;
     if(type==='search')this.command('global-search:open');
     this.update()
   }catch{new Notice('暂时无法打开此面板，请检查对应插件是否已启用。')}
 }
 returnToNote(){
   const leaf=this.recent?.containerEl?.isConnected?this.recent:this.ws.getMostRecentLeaf?.(this.ws.rootSplit);
   if(!leaf?.containerEl?.closest('.mod-root')||leaf.containerEl.closest('.lyra-shelf'))return;
   this.ws.setActiveLeaf(leaf,{focus:true});
   if(leaf.view?.getMode?.()==='source')leaf.view.editor?.focus();
 }
 command(id){
   try{if(this.app.commands.executeCommandById(id)!==false)return}catch{}
   new Notice('请先在 Obsidian 中启用对应的核心插件。')
 }
 action(key){
   if(key==='graph'||key==='brand'){
     if(this.plugin.session)this.plugin.session.home?.();
     else this.plugin.show(false);
     return
   }
   this.plugin.hide();
   switch(key){
    case 'desk':this.focus=false;break;
    case 'preferences':this.plugin.preferences();return;
    case 'command':this.command('command-palette:open');return;
    case 'inspector':{
      const show=this.aside.hidden||this.focus||this.right;
      this.focus=false;this.right=false;
      if(this.win.innerWidth<990)this.expanded=show;
      else this.folded=!show;
      break;
    }
    case 'focus':
      if(!this.focus&&this.doc.activeElement?.closest?.('.mod-left-split,.mod-right-split'))this.returnToNote();
      this.focus=!this.focus;break;
    case 'more':this.more();return;
    case 'search':case 'files':{
      const type=key==='search'?'search':'file-explorer';
      if(this.left===type){this.left='';this.returnToNote();break}
      return this.openNative(type)
    }
    case 'chat':if(this.right){this.right=false;this.returnToNote();break}return this.openNative('copilot-chat-view');
    case 'track':case 'calendar':case 'local':
      if(this.left||this.right)this.returnToNote();
      this.folded=false;this.expanded=!(this.expanded&&this.pane===key);this.pane=key;
      this.right=false;this.left='';this.focus=false;
      this.sync();this.context?.select(key);return;
   }
   this.sync()
 }
 destroy(){
   if(this.signal.aborted)return;
   this.plugin.trackerNote?.setBusy(false);
   this.abort.abort();this.win.clearInterval(this.clockTimer);this.win.clearTimeout(this.pause);this.win.cancelAnimationFrame(this.scheduled);
   for(const ref of this.events)this.ws.offref(ref);
   try{this.context?.destroy()}catch(e){console.warn('[Lyra]',e)}
   this.menu?.hide();
   this.railObserver?.disconnect();
   this.releaseRail();
   if(this.tools)for(const button of this.tools.values()){
     button.removeAttribute('aria-pressed');
     if(!button.hidden){button.setAttribute('data-lyra-off','');button.hidden=true}
   }
   for(const node of this.parked)node.classList.remove('lyra-shelf');
   this.parked.clear();
   for(const node of this.single)node.classList.remove('lyra-single');
   this.single.clear();
   for(const n of this.nodes)n.remove();
   for(const k of Object.keys(this.vars||{}))this.body.style.removeProperty(k);
   for(const k of ['on','motion','focus','left','right','overlay','graph','writing'])this.body.classList.remove('lyra-'+k)
 }
}
// Only plugin preferences are persisted, and only after an explicit user change.
const lyraColors={javaHeat:'#e8ebf4',algoHeat:'#b5c0d6',wordsHeat:'#c7c8d0',workoutHeat:'#ddcfc2',javaBar:'#d5dbe8',algoBar:'#acb6c9',weightLine:'#eaebf1',trendLine:'#bda78e'};
const lyraHeat=o=>[o.javaHeat,o.algoHeat,o.wordsHeat,o.workoutHeat];
const LYRA_DEFAULTS=()=>({...lyraColors,enabled:true,home:true,intensity:72,trans:22,alwaysLocal:false,sidePanel:true,showWeekNumbers:true,confirmDay:false,wordsPerDot:250,motion:!matchMedia('(prefers-reduced-motion: reduce)').matches,speed:.6,accent:'#e2e6f1',size:16});
function lyraPrefs(data){
 const o=LYRA_DEFAULTS();
 for(const k of Object.keys(o))if(typeof o[k]==='boolean'&&typeof data?.[k]==='boolean')o[k]=data[k];
 for(const [key,min,max] of [['wordsPerDot',0,1000],['intensity',0,100],['trans',0,85],['speed',.3,2],['size',12,26]]){
   if(Number.isFinite(data?.[key]))o[key]=Math.max(min,Math.min(max,data[key]));
 }
 for(const key of ['accent',...Object.keys(lyraColors)])if(/^#[a-fA-F0-9]{6}$/.test(data?.[key]))o[key]=data[key];
 return o;
}
function lyraPreferences(plugin,container){
 const values=plugin.options;
 container.empty();
 container.createEl('h2',{text:'Lyra · 工作台'});
 const toggle=(key,title,desc)=>new Setting(container).setName(title).setDesc(desc).addToggle(c=>c.setValue(values[key]).onChange(v=>plugin.change(key,v)));
 const slide=(key,title,min,max,step,suffix='')=>{
   const row=new Setting(container).setName(title);
   const show=()=>row.setDesc(values[key]+suffix);show();
   row.addSlider(c=>c.setLimits(min,max,step).setValue(values[key]).setDynamicTooltip().onChange(v=>{plugin.change(key,v);show()}))
 };
 toggle('enabled','工作台美化','关闭后保留三维图谱和 Obsidian 原有工作台。');
 toggle('home','启动时显示知识图谱','关闭后直接进入笔记。');
 slide('intensity','背景亮度',0,100,1,'%');
 slide('trans','面板透明度',0,85,1,'%');
 slide('size','笔记字号',12,26,1,' px');
 new Setting(container).setName('强调色').addColorPicker(c=>c.setValue(values.accent).onChange(v=>plugin.change('accent',v)));
 toggle('motion','动态效果','控制主图谱开场、节点与镜头运动。工作台与图谱背景始终静止。');
 slide('speed','动效速度',.3,2,.1,' ×');
 toggle('alwaysLocal','局部图谱持续运动','关闭后只在鼠标进入或拖动图谱时运动。可随时拖动节点。');
 toggle('sidePanel','默认展开信息栏','也可在顶栏临时收起或展开，保留原生编辑器与工具栏。');
 container.createEl('h3',{text:'日历'});
 toggle('showWeekNumbers','显示周号','选择周号可浏览整周日记，创建周记前会确认保存位置。');
 toggle('confirmDay','新建日记前确认','关闭时点击空日期直接创建日记。浏览和预览不会写入。');
 slide('wordsPerDot','每个实心点代表的字数（0 仅标记是否有日记）',0,1000,50,' 字');
 container.createEl('h3',{text:'活动追踪配色'});
 const colorNames=['Java 热力图','算法热力图','英语热力图','健身热力图','Java 时长柱状图','算法时长柱状图','体重折线','体重趋势线'];
 Object.keys(lyraColors).forEach((key,i)=>new Setting(container).setName(colorNames[i]).addColorPicker(c=>c.setValue(values[key]).onChange(v=>plugin.change(key,v))));
 new Setting(container).setName('恢复 Lyra 默认外观').addButton(c=>c.setButtonText('恢复默认').onClick(()=>{plugin.change(null);lyraPreferences(plugin,container)}));
}
class LyraTab extends PluginSettingTab{
 constructor(app,plugin){super(app,plugin);this.owner=plugin}
 display(){lyraPreferences(this.owner,this.containerEl)}
}
class LyraModal extends Modal{
 constructor(plugin){super(plugin.app);this.owner=plugin}
 onOpen(){this.modalEl.classList.add('lyra-settings');lyraPreferences(this.owner,this.contentEl)}
 onClose(){this.contentEl.empty();this.owner.quick=null}
}
class Lyra extends NexusHome{
 async onload(){
   this.dead=false;
   let raw=null;this.readFailed=false;
   try{raw=await this.loadData()}catch{this.readFailed=true;new Notice('Lyra 设置未能读取，暂用默认值。')}
   if(this.dead)return;
   this.savedPrefs=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
   this.options=lyraPrefs(raw);this.writes=Promise.resolve();this.desk=null;
   this.addSettingTab(new LyraTab(this.app,this));
   this.addCommand({id:'preferences',name:'外观与动效设置',callback:()=>this.preferences()});
   this.addCommand({id:'inspector',name:'切换工作台信息栏',callback:()=>this.tool('inspector')});
   this.addCommand({id:'focus',name:'切换专注模式',callback:()=>this.tool('focus')});
   this.addCommand({id:'locate',name:'在三维图谱中定位当前笔记',callback:()=>this.show(false,this.app.workspace.getActiveFile())});
   this.dayCache=new Map();
   this.calendarCache=new Map();
   lyraAttachCatalog(this);
   lyraRegisterDirectory(this);
   this.addCommand({id:'calendar',name:'打开日历',callback:()=>this.showCalendar()});
   this.addCommand({id:'calendar-today',name:'在日历中定位今天',callback:()=>this.showCalendar(dayInShanghai())});
   this.addCommand({id:'calendar-week',name:'查看本周日记和周记',callback:()=>this.showCalendar(dayInShanghai(),true)});
   super.onload()
 }
 ready(){
   this.layoutReady=true;
   this.app.workspace.containerEl.ownerDocument.body.classList.add('lyra-ready');
   if(!this.trackerNote)this.trackerNote=lyraTrackerNote(this);
   const startHome=this.options.home&&!this.everShown;
   if(this.options.enabled)this.mount(startHome);
   // This animates the graph itself. Returning from the editor stays immediate.
   if(startHome)void this.show(this.options.motion)
 }
 mount(startHome=false){
   if(this.dead||!this.layoutReady||this.desk)return;
   const desk=new LyraDesk(this);
   try{desk.mount(startHome);this.desk=desk}
   catch(err){desk.destroy();console.error('[Lyra] Workbench',err);new Notice('Lyra 工作台未能加载，已保留原有界面。')}
 }
 showCalendar(day,week=false){
   if(this.dead||this.calendarModal)return;
   this.calendarModal=new LyraCalendar(this,day,week?lyraWeek(day).start:null);
   this.calendarModal.open();
 }
 openDay(day,openFile){return lyraOpenDay(this,day,openFile)}
 tool(action){
   this.hide();
   if(!this.desk){new Notice('请在 Lyra 设置中启用工作台美化。');return}
   this.desk.action(action)
 }
 preferences(){
   this.hide();
   if(!this.quick){this.quick=new LyraModal(this);this.quick.open()}
 }
 change(key,value){
   if(key===null)Object.assign(this.options,LYRA_DEFAULTS());
   else Object.assign(this.options,lyraPrefs({...this.options,[key]:value}));
   if(!this.options.enabled){
     if(this.desk){this.hide();this.desk.destroy();this.desk=null}
   }else{
     if(!this.desk){this.hide();this.mount()}
     if(this.desk&&(!key||key==='sidePanel'))this.desk.folded=!this.options.sidePanel;
     this.desk?.apply();if(!key||lyraColors[key])this.desk?.context?.repaint?.()
   }
   if(!key||['showWeekNumbers','wordsPerDot','confirmDay'].includes(key))this.desk?.context?.repaintCalendar?.();
   if(!key||lyraColors[key])this.trackerNote?.refresh();
   this.persist(this.options)
 }
 // Reordering never reapplies appearance settings. Both writers use the same
 // queue and keep fields from older versions that Lyra does not edit.
 persist(fields){
   if(this.readFailed){new Notice('Lyra 未能读取原设置，本次修改暂不保存。');return}
   const saved=this.savedPrefs={...this.savedPrefs,...fields};
   this.writes=this.writes.then(()=>this.saveData(saved)).catch(()=>new Notice('Lyra 设置未能保存。'))
 }
 onunload(){
   this.app.workspace.containerEl.ownerDocument.body.classList.remove('lyra-ready');
   this.calendarConfirm?.close();this.calendarModal?.close();this.calendarCache?.clear();
   this.trackerNote?.destroy();this.dayCache?.clear();this.quick?.close();super.onunload();this.desk?.destroy();this.desk=null;this.layoutReady=false
 }
}
module.exports=Lyra;
