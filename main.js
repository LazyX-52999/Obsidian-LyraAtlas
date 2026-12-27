'use strict';
const {Plugin,Notice,setIcon}=require('obsidian');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dayInShanghai=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());

class NexusHome extends Plugin {
 onload(){
   this.dead=false;
   this.session=null;
   this.everShown=false;
   this.addRibbonIcon('waypoints','NEXUS · 知识图谱',()=>this.toggle());
   this.addCommand({id:'toggle',name:'显示或关闭知识图谱首页',callback:()=>this.toggle()});
   this.addCommand({id:'refresh',name:'刷新图谱与学习记录',callback:()=>this.show(false)});
   this.addCommand({id:'replay',name:'重播首页开场',callback:()=>this.show(true)});
   this.registerEvent(this.app.metadataCache.on('resolved',()=>this.session?.updateLinks?.()));
   this.registerEvent(this.app.metadataCache.on('resolve',()=>this.session?.updateLinks?.(false)));
   this.app.workspace.onLayoutReady(()=>{if(!this.dead&&!this.everShown)this.show(true)});
 }
 onunload(){this.dead=true;this.hide()}
 toggle(){if(this.session)this.hide();else this.show(false)}
 hide(){
   const old=this.session;
   if(!old)return;
   this.session=null;
   for(const fn of old.cleanups.reverse()){try{fn()}catch(err){console.warn('[NEXUS] Cleanup failed',err)}}
   old.host.remove();
   if(old.previous?.isConnected&&old.previous.focus)old.previous.focus({preventScroll:true});
 }
 async show(animate){
   if(this.dead)return;
   this.hide();this.everShown=true;
   const app=this.app,doc=app.workspace.containerEl?.ownerDocument||document;
   const host=doc.createElement('div');
   host.id='lazyx-nexus-host';
   const s={host,previous:doc.activeElement,cleanups:[],dispose:fn=>s.cleanups.push(fn),alive:()=>this.session===s&&!this.dead};
   this.session=s;
   try{
     const shadow=host.attachShadow({mode:'open'});
     host.style.cssText='position:fixed;inset:0;display:block;z-index:var(--layer-popover,30);background:#071426;isolation:isolate;-webkit-app-region:no-drag;';
     // Leave the window controls and native tab strip available.
     const inset=()=>{
        const bar=doc.querySelector('.workspace-split.mod-root .workspace-tab-header-container');
        const rect=bar?.getBoundingClientRect();
        const top=rect&&rect.bottom>0&&rect.bottom<=78?rect.bottom:doc.body.classList.contains('is-fullscreen')?0:36;
        host.style.top=Math.round(top)+'px'
     };
     inset();doc.defaultView.addEventListener('resize',inset);
     s.dispose(()=>doc.defaultView.removeEventListener('resize',inset));
     shadow.innerHTML=NEXUS_TEMPLATE;
     const root=shadow.querySelector('#lazyx-nexus');
     root.tabIndex=-1;root.querySelector('.vault').textContent=app.vault.getName();
     doc.body.appendChild(host);root.focus({preventScroll:true});
     const outside=e=>{if(s.alive()&&!e.composedPath().includes(host)&&e.target.closest?.('.workspace-tab-header'))this.hide()};
     doc.addEventListener('pointerdown',outside,true);s.dispose(()=>doc.removeEventListener('pointerdown',outside,true));
     const today=dayInShanghai();
     const stats=await nexusStats(app,today);
     if(!s.alive())return;
     mountNexus(this,s,root,stats,animate,today);
   }catch(e){
      if(!s.alive())return;
      this.hide();console.error('[NEXUS] Home initialization failed',e);
      new Notice('NEXUS 暂时无法打开。你的 Obsidian 工作区仍可正常使用。');
   }
 }
 async open(file,s){
   if(!s.alive())return;
   if(!file||this.app.vault.getAbstractFileByPath(file.path)!==file){
     new Notice('文件已移动或删除，请刷新 NEXUS。');return
   }
   if(s.busy)return;
   s.busy=true;
   try{
     const leaf=this.app.workspace.getLeaf('tab');
     await leaf.openFile(file,{active:true});
     if(s.alive())this.hide()
   }catch(e){
     new Notice('Obsidian 无法在新标签中打开这个文件。');
     console.warn('[NEXUS] openFile failed',e)
   }finally{s.busy=false}
 }
 async reveal(type,s){
   if(!s.alive())return;
   const leaf=this.app.workspace.getLeavesOfType(type)[0];
   if(!leaf){new Notice(type==='file-explorer'?'请先启用 Obsidian 文件列表。':'没有找到 Copilot 对话窗格，请在原工作区先打开 Copilot。');return}
   try{
     this.hide();
     await this.app.workspace.revealLeaf(leaf)
   }catch{new Notice('无法显示该窗格，请从原工作区打开。')}
 }
}
module.exports=NexusHome;


// Read the daily notes that drive Calendar/Tracker.md, without evaluating
// its DataviewJS or storing a second copy of the data.
async function nexusStats(app, today) {
  const vault = app.vault;
  const folder = 'Calendar/Journal/Daily/';
  const keys = ['java', 'algorithm', 'words', 'workout'];
  const fields = new Set([...keys, 'weight', 'javatime', 'algorithmtime']);
  const end = Date.parse(today + 'T00:00:00Z');
  if (!Number.isFinite(end)) throw new TypeError('Expected a YYYY-MM-DD date');
  const dates = Array.from({length: 84}, (_, i) =>
    new Date(end - (83 - i) * 86400000).toISOString().slice(0, 10));
  const find = path => vault.getAbstractFileByPath(path);
  const tracker = find('Calendar/Tracker.md');
  const result = {
    categories: ['Java', '算法', '英语', '健身'],
    units: ['次', '次', '次', '次'],
    series: keys.map(() => dates.map(() => 0)),
    durations: [dates.map(() => null), dates.map(() => null)],
    weights: dates.map(() => null),
    dates, minutes: null, tasks: [], dailyPath: null,
    trackerPath: tracker?.extension === 'md' ? tracker.path : null
  };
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
  function parse(file, source, isToday) {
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
      if (isToday) {
        const task = /^\s*(?:[-+*]|\d+[.)])\s*\[([ xX])\]\s*(.*)$/.exec(content);
        if (task && task[2].trim()) result.tasks.push({text: task[2].trim(), done: task[1] !== ' '});
      }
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
  const files = dates.map(day => find(folder + day + '.md'));
  if (files.some(f => !f) && typeof vault.getMarkdownFiles === 'function') {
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
    const isToday = i === dates.length - 1;
    if (isToday) result.dailyPath = file.path;
    let source;
    try { source = await vault.cachedRead(file); }
    catch { return; } // A note may disappear while the index is refreshing.
    const data = parse(file, source, isToday);
    keys.forEach((key,j) => { result.series[j][i] = marked(data[key]) ? 1 : 0; });
    const weight = Number(data.weight);
    if (Number.isFinite(weight) && weight > 0) result.weights[i] = weight;
    let total = null;
    for (let j=0; j<2; j++) {
      if (!result.series[j][i]) continue;
      const sec = seconds(data[keys[j] + 'time']);
      if (sec === null) continue;
      result.durations[j][i] = Math.round(sec / 60);
      total = (total ?? 0) + sec;
    }
    if (isToday && total !== null) result.minutes = Math.round(total / 60);
  }
  let cursor = 0;
  await Promise.all(Array.from({length: 6}, async () => {
    while (cursor < files.length) await read(cursor++);
  }));
  return result;
}

const NEXUS_TEMPLATE="<div id=\"lazyx-nexus\" lang=\"zh-CN\" aria-label=\"NEXUS 知识图谱\">\n<style>\n#lazyx-nexus{\n  --ice:#64e4ff;--lit:#e9f4ff;--pale:#96abc9;--violet:#a897ff;--edge:#7db7ff24;--glaze:#0b1428f5;\n  position:relative;isolation:isolate;overflow:hidden;container-type:inline-size;color-scheme:dark;\n  font:14px/1.5 \"Segoe UI\",\"Microsoft YaHei UI\",\"PingFang SC\",sans-serif;color:var(--lit);background:#030617;\n  -webkit-font-smoothing:antialiased;text-align:left;letter-spacing:normal\n}\n#lazyx-nexus *{box-sizing:border-box}\n#lazyx-nexus [hidden]{display:none!important}\n#lazyx-nexus :is(h1,h2,h3,p){margin:0;color:inherit}\n#lazyx-nexus button,#lazyx-nexus input{font:inherit;letter-spacing:inherit;line-height:1.4;color:inherit;border:0;box-shadow:none;min-width:0;margin:0;background:transparent}\n#lazyx-nexus button{display:inline-flex;align-items:center;justify-content:center;gap:7px;text-align:left;cursor:pointer;transition:background-color .18s,color .18s;user-select:none;padding:0;white-space:normal;border-radius:7px}\n#lazyx-nexus button:hover{color:var(--ice);background:#65bcff16}\n#lazyx-nexus button:focus-visible,#lazyx-nexus input:focus-visible{outline:2px solid var(--ice);outline-offset:1px}\n#lazyx-nexus svg.lucide{width:17px;height:17px;stroke-width:1.65;flex:none}\n#lazyx-nexus .ico{display:inline-grid;place-items:center;width:19px;height:19px;flex:none}\n#lazyx-nexus .ico i:before{content:attr(data-alt);font:17px/1 \"Segoe UI Symbol\",sans-serif}\n#lazyx-nexus .ico i{display:inline-grid;place-items:center}\n#lazyx-nexus .digits{font-variant-numeric:tabular-nums}\n#lazyx-nexus .mono{font-family:Consolas,\"SFMono-Regular\",monospace;letter-spacing:.06em}\n#lazyx-nexus .flex{display:flex;align-items:center;gap:8px}\n#lazyx-nexus .split{display:flex;align-items:center;justify-content:space-between;gap:8px}\n#lazyx-nexus .dim{color:var(--pale);font-size:12px}\n#lazyx-nexus .cyan{color:var(--ice)}\n#lazyx-nexus .cut{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n#lazyx-nexus .shell{position:relative;display:flex;flex-direction:column;height:clamp(665px,68cqw,1020px);background:#030613;overflow:hidden}\n#lazyx-nexus:fullscreen .shell{height:100dvh}\n#lazyx-nexus .top{position:relative;z-index:9;display:grid;align-items:center;grid-template-columns:1fr minmax(225px,34%) 1fr;gap:15px;padding:0 24px;height:72px;flex:none;background:linear-gradient(#080e21eb,#060c1fbf);border-bottom:1px solid var(--edge)}\n#lazyx-nexus .brand{justify-self:start;gap:10px;text-align:left}\n#lazyx-nexus .brand:hover{background:transparent}\n#lazyx-nexus .brand-mark{width:39px;height:39px;background:radial-gradient(circle,#54dfff25,transparent 73%);display:grid;place-items:center;color:var(--ice);filter:drop-shadow(0 0 7px #3baeff8a)}\n#lazyx-nexus .brand-mark svg.lucide{height:34px;width:34px;stroke-width:1.35}\n#lazyx-nexus .brand-mark i:before{font-size:32px}\n#lazyx-nexus .word{display:block;font:650 20px/1.2 \"Segoe UI\",Arial,sans-serif;letter-spacing:.21em;color:#f5fbff}\n#lazyx-nexus .vault{display:block;font:11px/1.55 Consolas,monospace;color:#97adcf;letter-spacing:.075em}\n#lazyx-nexus .lookup{position:relative}\n#lazyx-nexus .inputWrap{height:38px;border-radius:9px;background:#0d1830c4;display:flex;gap:10px;align-items:center;padding:0 12px;border:1px solid #8ac8ff38;color:#88a6cd}\n#lazyx-nexus .inputWrap:focus-within{border-color:#69d8f7aa;box-shadow:0 0 14px #269bf926}\n#lazyx-nexus .inputWrap input{padding:0;width:100%;height:100%;color:var(--lit);outline:none;font-size:13px}\n#lazyx-nexus .inputWrap input::placeholder{color:#91a4c0}\n#lazyx-nexus .key{padding:0 5px;min-width:18px;border-radius:4px;border:1px solid #93baff42;background:#8dbaff0d;text-align:center;color:#90abcf;font:12px/18px Consolas,monospace}\n#lazyx-nexus .topright{display:flex;align-items:center;justify-self:end;gap:19px}\n#lazyx-nexus .clock{text-align:right;display:grid;gap:1px}\n#lazyx-nexus #nxTime{font:500 20px/1.15 Consolas,monospace;letter-spacing:.06em;color:#f0f8ff}\n#lazyx-nexus #nxDate{font:11px/1.5 \"Segoe UI\",sans-serif;color:#9bb1d4;white-space:nowrap;letter-spacing:.03em}\n#lazyx-nexus .demoTag{font:11px/1.55 Consolas,monospace;display:flex;align-items:center;gap:6px;letter-spacing:.085em;color:#adbcda}\n#lazyx-nexus .demoTag:before{content:\"\";width:5px;height:5px;border-radius:50%;background:#5cf5db;box-shadow:0 0 8px #5cf5db}\n#lazyx-nexus .map{flex:1;position:relative;isolation:isolate;min-height:0;background:radial-gradient(ellipse at 45% 50%,#0a1c45,transparent 74%),#030716}\n#lazyx-nexus canvas{display:block;position:absolute;width:100%;height:100%;inset:0;touch-action:none;user-select:none}\n#lazyx-nexus #nxSpace{cursor:grab}\n#lazyx-nexus .labels{position:absolute;inset:0;pointer-events:none;overflow:hidden}\n#lazyx-nexus .world-label{position:absolute;left:0;top:0;will-change:transform;pointer-events:auto;white-space:nowrap;gap:5px;padding:3px 7px;text-shadow:0 1px 4px #030717,0 1px 10px #030717,0 0 15px var(--accent);font-size:14px;font-weight:500;letter-spacing:.025em;color:#f0f6ff;background:radial-gradient(ellipse,#040a1ecc,transparent 76%)}\n#lazyx-nexus .world-label:hover{color:var(--accent);background:#071025da}\n#lazyx-nexus .world-label .pip{width:5px;height:5px;box-shadow:0 0 7px var(--accent);background:var(--accent);transform:rotate(45deg);flex:none}\n#lazyx-nexus .world-label .num{color:var(--accent);font:11px/1.2 Consolas,monospace;letter-spacing:0}\n#lazyx-nexus .world-label.today{font-size:12px;color:#b9f5ff;background:#08304ab3;border:1px solid #48dfff55;border-radius:20px;padding:3px 9px}\n#lazyx-nexus .meta{position:absolute;left:23px;top:17px;display:flex;align-items:center;gap:14px;pointer-events:none;color:#b0c3df;font-size:12px}\n#lazyx-nexus .meta div{display:flex;align-items:center;gap:6px}\n#lazyx-nexus .meta .ico{color:#86b4e6}\n#lazyx-nexus .meta b{font:500 15px/1.4 Consolas,monospace;color:#ecf5ff}\n#lazyx-nexus .meta .sep{width:1px;height:12px;background:#759ac755}\n#lazyx-nexus .navback{position:absolute;top:12px;left:20px;background:#0b1a32ed;color:#cceaff;border:1px solid #5491c84a;padding:6px 10px;font-size:13px}\n#lazyx-nexus .rail{position:absolute;top:50%;transform:translateY(-50%);background:linear-gradient(140deg,#121f3994,#071027a8);border:1px solid #a0caff28;backdrop-filter:blur(14px);border-radius:13px;display:flex;flex-direction:column;align-items:center;padding:4px;color:#a6bedf;gap:3px}\n#lazyx-nexus .rail.left{left:17px}\n#lazyx-nexus .rail.right{right:17px}\n#lazyx-nexus .rail .divider{width:18px;height:1px;background:var(--edge);margin:2px auto}\n#lazyx-nexus .round{width:34px;height:34px;flex:none;color:#adbfde}\n#lazyx-nexus .round.active{color:var(--ice);background:#43afff24}\n#lazyx-nexus .rail .round:is(:hover,.active){color:var(--ice);background:#55cfff1f}\n#lazyx-nexus .corner{position:absolute;right:20px;top:10px;display:flex;align-items:center;gap:5px}\n#lazyx-nexus .corner button{font-size:12px;color:#a7bcdd}\n#lazyx-nexus .corner .reset-net{border:1px solid #75b4ed38;padding:5px 9px;background:#08132cbd;gap:5px}\n#lazyx-nexus .reset-net .lucide{width:14px;height:14px}\n#lazyx-nexus .labels .world-label{pointer-events:none;color:#d2deef;font-weight:400;letter-spacing:.02em;font-size:13px;\n background:none;text-shadow:0 1px 4px #021326,0 0 8px #051329,0 0 12px #041022;padding:2px 6px;gap:0}\n#lazyx-nexus .labels .world-label .pip,#lazyx-nexus .labels .world-label .num{display:none}\n#lazyx-nexus .labels .world-label.today{color:#d0ebff;border:none;background:none;font-size:12px}\n#lazyx-nexus .labels .world-label.picked{color:#fff;background:#06162ad6}\n#lazyx-nexus .corner .label-switch{display:inline-flex;align-items:center;gap:5px;padding:5px 7px;color:#afc2d9}\n#lazyx-nexus .corner .label-switch[aria-pressed=\"false\"]{color:#879cb7}\n#lazyx-nexus .corner .label-switch .ico,#lazyx-nexus .corner .label-switch .lucide{width:15px;height:15px}\n@container (max-width:565px){\n #lazyx-nexus .corner .label-switch span:last-child{display:none}\n #lazyx-nexus .labels .world-label{font-size:12px}\n}\n#lazyx-nexus .labels .world-label.picked{color:var(--accent);background:#08142ccc}\n@container (max-width:440px){\n #lazyx-nexus .corner .reset-net{padding:5px 6px}\n #lazyx-nexus .corner .reset-net .ico{display:none}\n #lazyx-nexus .navback:not([hidden])~.corner .reset-net{display:none}\n}\n#lazyx-nexus .world-label{background:radial-gradient(ellipse,#04091de6 11%,#04091d80 58%,transparent 79%);text-shadow:0 2px 3px #030615,0 0 7px #04091d,0 0 14px var(--accent)}\n@container (max-width:520px){\n #lazyx-nexus .corner{gap:0;right:5px}\n #lazyx-nexus .meta .ico{display:none}\n}\n#lazyx-nexus .hint{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);color:#8298ba;display:flex;align-items:center;gap:15px;white-space:nowrap;font-size:11px;pointer-events:none;text-shadow:0 1px 4px #030617}\n#lazyx-nexus .hint span{display:flex;align-items:center;gap:4px}\n#lazyx-nexus .hint .lucide{width:14px;height:14px}\n#lazyx-nexus .skip{position:absolute;bottom:10px;right:16px;font-size:12px;color:var(--ice);padding:6px 10px;background:#0e1e36}\n#lazyx-nexus .dock{position:relative;display:grid;grid-template-columns:.9fr 1.14fr 1fr;gap:0;background:linear-gradient(108deg,#0b1429,#091126 50%,#0d1229);border-top:1px solid #7dbbfa35;padding:16px 0 17px;flex:none;box-shadow:0 -5px 35px #03061533}\n#lazyx-nexus .dock:before{content:\"\";position:absolute;top:-1px;height:1px;background:linear-gradient(90deg,transparent,#5cccff88,#9176ff88,transparent);left:14%;right:14%}\n#lazyx-nexus .unit{padding:0 clamp(14px,2.4cqw,36px);min-width:0}\n#lazyx-nexus .unit+.unit{border-left:1px solid #91baff20}\n#lazyx-nexus .unit-title{width:100%;justify-content:space-between;font-weight:500;color:#dceaff;font-size:13px;margin-bottom:10px}\n#lazyx-nexus .unit-title .en{color:#889fc4;font:11px/1.3 Consolas,monospace;letter-spacing:.1em}\n#lazyx-nexus .unit-title .ico{color:#7897bf}\n#lazyx-nexus .unit-title svg.lucide{width:15px;height:15px}\n#lazyx-nexus .summary{display:flex;align-items:center;gap:clamp(10px,2cqw,30px);height:80px}\n#lazyx-nexus .donut{display:grid;place-items:center;position:relative;height:66px;aspect-ratio:1;flex:none}\n#lazyx-nexus .donut svg{position:absolute;inset:0;display:block;width:100%;height:100%}\n#lazyx-nexus .donut span{font:500 16px Consolas,monospace;color:#dffbff}\n#lazyx-nexus .twoStats{display:grid;grid-template-columns:auto auto;align-items:center;gap:8px clamp(8px,1.4cqw,23px);font-size:12px;color:var(--pale)}\n#lazyx-nexus .twoStats b{font:500 17px/1.4 Consolas,monospace;letter-spacing:-.04em;color:#eff6ff;white-space:nowrap}\n#lazyx-nexus .twoStats small{font:12px \"Segoe UI\",sans-serif;color:#b4cae5}\n#lazyx-nexus .micro{display:grid;width:100%;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;align-items:center;font-size:11px;color:#aabbda;cursor:pointer}\n#lazyx-nexus .strip{display:grid;gap:3px}\n#lazyx-nexus .cell{display:block;background:var(--cell);border-radius:2px;height:11px;min-width:0}\n#lazyx-nexus .recent{display:grid;gap:2px}\n#lazyx-nexus .recent button{font-size:12px;gap:7px;padding:3px 0;justify-content:flex-start;color:#c2d2ec;max-width:100%;min-width:0}\n#lazyx-nexus .recent .ico{width:15px;height:15px;color:#839ed0}\n#lazyx-nexus .recent svg.lucide{width:14px;height:14px}\n#lazyx-nexus .recent time{color:#8ea3c6;margin-left:auto;flex:none;font-size:11px}\n</style>\n<style>\n#lazyx-nexus .floater{position:absolute;box-shadow:0 16px 50px #01041091,0 0 32px #1f63f51c;background:linear-gradient(150deg,#101f3bf9,#0a1128fc);border:1px solid #77bbff4a;border-radius:14px;z-index:6;padding:16px;backdrop-filter:blur(22px);font-size:13px;overflow:auto;scrollbar-width:thin;scrollbar-color:#426399 transparent;overscroll-behavior:contain}\n#lazyx-nexus .panel{left:70px;width:min(310px,calc(100% - 85px));top:50%;transform:translateY(-50%);max-height:calc(100% - 30px)}\n#lazyx-nexus .panel.rhs{left:auto;right:18px}\n#lazyx-nexus .panel.wide{width:min(414px,calc(100% - 80px));left:50%;transform:translate(-50%,-50%)}\n#lazyx-nexus .panel.preview{top:auto;bottom:18px;transform:none;right:18px;left:auto;width:min(280px,calc(100% - 40px))}\n#lazyx-nexus .panel h2{font-size:16px;font-weight:500;overflow-wrap:anywhere}\n#lazyx-nexus .panel p{font-size:13px;line-height:1.8;color:#bfd0e9;margin:10px 0 14px;overflow-wrap:anywhere}\n#lazyx-nexus .cap{font:11px/1.5 Consolas,monospace;letter-spacing:.14em;color:var(--ice);text-transform:uppercase}\n#lazyx-nexus .panel-head{margin-bottom:10px}\n#lazyx-nexus .panel-head button{width:27px;height:27px}\n#lazyx-nexus .panel-head .dim{overflow-wrap:anywhere}\n#lazyx-nexus .rowBtn{display:flex;justify-content:flex-start;padding:9px 7px;gap:9px;width:100%;font-size:13px;min-width:0}\n#lazyx-nexus .rowBtn .ico{color:#99b2d8}\n#lazyx-nexus .rowBtn .trail{margin-left:auto;font-size:11px;flex:none;color:#91aace}\n#lazyx-nexus .rowBtn.active{background:#53aeff24;color:#a7eeff}\n#lazyx-nexus .rowBtn .dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 9px var(--accent);margin-right:4px;flex:none}\n#lazyx-nexus .cta{display:flex;width:100%;background:linear-gradient(100deg,#1184ad4d,#3267c742);color:#9eeaff;padding:9px;border:1px solid #6ad1ff40}\n#lazyx-nexus .section{margin:13px 0 5px;border-top:1px solid #8cbfff23;padding-top:11px}\n#lazyx-nexus .chip{padding:5px 10px;font-size:12px;background:#709bda18;line-height:1.5}\n#lazyx-nexus .chip.sel{color:#93eeff;background:#1399ea33}\n#lazyx-nexus .chips{display:flex;flex-wrap:wrap;gap:5px;margin:10px 0}\n#lazyx-nexus .task{display:flex;align-items:center;gap:10px;padding:8px 0;cursor:pointer}\n#lazyx-nexus .task input{appearance:auto;accent-color:var(--ice);height:15px;width:15px;flex:none}\n#lazyx-nexus .task input:checked+span{text-decoration:line-through;color:var(--pale)}\n#lazyx-nexus .results{width:max(100%,310px);top:45px;left:50%;transform:translateX(-50%);padding:7px;max-height:360px}\n#lazyx-nexus .results .empty{padding:18px}\n#lazyx-nexus .heat{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,1fr);gap:4px;margin:12px 0 8px}\n#lazyx-nexus .heat button{width:100%;height:17px;background:var(--cell);border-radius:3px}\n#lazyx-nexus .heat button.sel{box-shadow:0 0 0 1px #d7fcff}\n#lazyx-nexus .trend{width:100%;height:62px;display:block;margin:5px 0 2px}\n#lazyx-nexus .panel.wide{padding:12px 16px}\n#lazyx-nexus .panel.wide .panel-head{margin-bottom:6px}\n#lazyx-nexus .panel.wide .chips{margin:6px 0}\n#lazyx-nexus .panel.wide .section{margin:7px 0 4px;padding-top:7px}\n#lazyx-nexus .panel.wide .heat{margin:7px 0;gap:3px}\n#lazyx-nexus .panel.wide .heat button{height:15px}\n#lazyx-nexus .bubble{position:absolute;pointer-events:none;max-width:calc(100% - 24px);white-space:nowrap;background:#09152eed;color:#f4faff;border:1px solid #74dcff57;border-radius:7px;padding:6px 9px;font-size:12px;z-index:4}\n#lazyx-nexus .focus .dock,#lazyx-nexus .focus .left,#lazyx-nexus .focus .hint{display:none}\n#lazyx-nexus .screenReader{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}\n@container (max-width:855px){\n  #lazyx-nexus .unit-title .en{display:none}\n  #lazyx-nexus .twoStats{display:flex;flex-direction:column;align-items:flex-start;gap:0}\n  #lazyx-nexus .twoStats b{font-size:15px}\n  #lazyx-nexus .unit{padding:0 14px}\n  #lazyx-nexus .dock{grid-template-columns:.83fr 1.14fr 1fr}\n  #lazyx-nexus .topright{gap:10px}\n  #lazyx-nexus .demoTag{font-size:10px}\n  #lazyx-nexus .rail.left{left:10px}#lazyx-nexus .rail.right{right:10px}\n  #lazyx-nexus .world-label{font-size:13px}\n}\n@container (max-width:675px){\n  #lazyx-nexus .top{height:96px;grid-template-columns:1fr auto;gap:4px 10px;padding:6px 14px 8px}\n  #lazyx-nexus .lookup{grid-column:1/-1;order:3}#lazyx-nexus .inputWrap{height:33px}\n  #lazyx-nexus .word{font-size:17px}#lazyx-nexus .brand-mark{width:28px}#lazyx-nexus .brand-mark .lucide{width:28px}\n  #lazyx-nexus #nxTime{font-size:16px}\n  #lazyx-nexus .shell{height:789px}\n  #lazyx-nexus .dock{grid-template-columns:.82fr 1.15fr;row-gap:11px;padding:13px 0 10px}\n  #lazyx-nexus .unit:last-child{grid-column:1/-1;border:0;display:flex;gap:6px;align-items:center;border-top:1px solid var(--edge);padding-top:8px}\n  #lazyx-nexus .unit:last-child .unit-title{width:auto;flex:none;gap:3px;margin:0}\n  #lazyx-nexus .recent{grid-template-columns:1fr 1fr;min-width:0;flex:1}\n  #lazyx-nexus .recent button:nth-child(3),#lazyx-nexus .recent time{display:none}\n  #lazyx-nexus .unit-title{font-size:12px;margin-bottom:6px}\n  #lazyx-nexus .micro{gap:3px 6px}\n  #lazyx-nexus .strip{gap:2px}\n  #lazyx-nexus .donut{height:53px}#lazyx-nexus .donut span{font-size:13px}\n  #lazyx-nexus .rail{transform:none;top:auto;bottom:12px;flex-direction:row;gap:0;padding:2px}\n  #lazyx-nexus .rail .divider{display:none}\n  #lazyx-nexus .hint{display:none}\n  #lazyx-nexus .meta{top:15px;left:13px;gap:9px}\n  #lazyx-nexus .corner{right:10px;top:8px}\n  #lazyx-nexus .skip{bottom:60px}\n  #lazyx-nexus .world-label{font-size:12px;padding:5px}\n  #lazyx-nexus .world-label .num{display:none}\n  #lazyx-nexus .panel,#lazyx-nexus .panel.wide,#lazyx-nexus .panel.rhs,#lazyx-nexus .panel.preview{width:calc(100% - 24px);left:12px;right:auto;bottom:62px;top:auto;transform:none;max-height:calc(100% - 82px)}\n  #lazyx-nexus .panel.preview p{margin:4px 0 10px}\n  #lazyx-nexus .files{display:none}\n  #lazyx-nexus .results{width:100%}\n}\n@container (max-width:410px){\n  #lazyx-nexus .topright .demoTag{display:none}\n  #lazyx-nexus .recent{grid-template-columns:1fr}#lazyx-nexus .recent button:nth-child(2){display:none}\n  #lazyx-nexus .unit{padding:0 9px}\n  #lazyx-nexus .summary{gap:6px}\n  #lazyx-nexus .donut{height:43px}\n  #lazyx-nexus .twoStats b{font-size:13px}\n  #lazyx-nexus .twoStats{font-size:11px}\n  #lazyx-nexus .rail .round{width:33px;height:38px}\n  #lazyx-nexus .rail.left{left:5px}#lazyx-nexus .rail.right{right:5px}\n}\n</style>\n<style>\n#lazyx-nexus .shell{\n --entry-head:0;--entry-dock:0;--entry-tools:0;--entry-stats:0;--entry-hint:0;\n --ride-x:0px;--ride-y:0px;\n}\n#lazyx-nexus .top{opacity:var(--entry-head);transform:translateY(calc((var(--entry-head) - 1)*36px));background:linear-gradient(#080e21eb,#070f20bd)}\n#lazyx-nexus .dock{opacity:var(--entry-dock);transform:translateY(calc((1 - var(--entry-dock))*46px));z-index:2;background:linear-gradient(115deg,#091328ef,#081428df,#0c142bf0)}\n#lazyx-nexus .dock .unit{opacity:var(--entry-unit,1);translate:0 calc((1 - var(--entry-unit,1))*14px)}\n#lazyx-nexus .left,#lazyx-nexus .right{opacity:var(--entry-tools)}\n#lazyx-nexus .rail.left{translate:calc((var(--entry-tools) - 1)*30px + var(--ride-x)) var(--ride-y)}\n#lazyx-nexus .rail.right{translate:calc((1 - var(--entry-tools))*30px + var(--ride-x)) var(--ride-y)}\n#lazyx-nexus .meta,#lazyx-nexus .corner{opacity:var(--entry-stats)}\n#lazyx-nexus .hint{opacity:var(--entry-hint)}\n#lazyx-nexus .shell.entering :is(.top,.dock,.rail,.corner,.meta,.hint,.labels){pointer-events:none}\n#lazyx-nexus .shell.entering .labels button{pointer-events:none}\n#lazyx-nexus .map{overflow:visible}\n#lazyx-nexus .skip{z-index:14;bottom:18px;right:22px;letter-spacing:.04em;display:flex;align-items:center;gap:9px;font-size:12px;background:#0714289c;color:#cbdff8;padding:8px 13px;border:1px solid #a9cbff3b;border-radius:24px;backdrop-filter:blur(8px)}\n#lazyx-nexus .skip svg{width:16px;height:16px;transform:rotate(-90deg)}\n#lazyx-nexus .skip circle:last-child{stroke-dasharray:44;stroke-dashoffset:var(--progress,44)}\n#lazyx-nexus .shell .top,#lazyx-nexus .shell .dock{will-change:transform,opacity}\n#lazyx-nexus .shell.opening .top{transform-origin:50% 0;transform:perspective(840px) translateY(calc((var(--entry-head) - 1)*35px)) rotateX(calc((var(--entry-head) - 1)*18deg))}\n#lazyx-nexus .shell.opening .dock{transform-origin:50% 100%;transform:perspective(840px) translateY(calc((1 - var(--entry-dock))*46px)) rotateX(calc((1 - var(--entry-dock))*21deg))}\n#lazyx-nexus .shell .map .labels .world-label{transition:none;will-change:auto;color:#e0ebff;text-shadow:0 1px 3px #021326,0 0 5px #051329,0 0 12px #041022}\n#lazyx-nexus .shell .map .labels .world-label.today{color:#c8e9ff}\n#lazyx-nexus .shell .map .labels .world-label.picked{color:#fff}\n#lazyx-nexus .shell .recent button.locating{color:#c5f2ff;background:linear-gradient(90deg,#5395f827,transparent)}\n#lazyx-nexus .shell .recent button.locating .ico{color:#88eaff}\n#lazyx-nexus .shell .navback{max-width:calc(100% - 288px);min-width:0}\n#lazyx-nexus .shell .navback .cut{white-space:nowrap}\n#lazyx-nexus .navback .destination{color:#a0eafa}\n#lazyx-nexus .map .panel.preview{pointer-events:auto}\n#lazyx-nexus .map .panel.preview,#lazyx-nexus .lazyx-landing{animation:nx-arrival .54s cubic-bezier(.22,.58,.28,1) both}\n@keyframes nx-arrival{from{opacity:0;translate:0 13px}to{opacity:1;translate:0 0}}\n@container (max-width:565px){\n #lazyx-nexus .shell .navback{left:10px;padding:6px 7px;gap:4px;max-width:calc(100% - 175px);font-size:12px}\n}\n@container (max-width:440px){\n #lazyx-nexus .shell .navback{max-width:calc(100% - 116px)}\n}\n@media(prefers-reduced-motion:reduce){\n #lazyx-nexus .map .panel.preview,#lazyx-nexus .lazyx-landing{animation:none}\n}\n#lazyx-nexus .shell .top::after,#lazyx-nexus .shell .dock::after{content:\"\";position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 48% 135% at var(--tide,20%) 10%,#69b7ff10,transparent 86%)}\n#lazyx-nexus .shell .top::after{background:radial-gradient(ellipse 33% 135% at calc(100% - var(--tide,20%)) 95%,#7cc7ff13,transparent 80%)}\n#lazyx-nexus .shell .rail .round[data-do=\"motion\"]{color:#bceaff}\n#lazyx-nexus .shell.opening .skip{opacity:var(--skip-lit,1)}\n#lazyx-nexus .shell:not(.opening) .skip{display:none}\n#lazyx-nexus .skip:hover{color:#fff;background:#142844}\n@container (max-width:675px){\n #lazyx-nexus .rail.left,#lazyx-nexus .rail.right{translate:0 calc((1 - var(--entry-tools))*18px)}\n #lazyx-nexus .shell>.skip{right:14px;bottom:14px}\n}\n:host{color-scheme:dark;display:block;overflow:hidden;user-select:none}\n#lazyx-nexus,#lazyx-nexus .shell{height:100%;width:100%;outline:none}\n#lazyx-nexus .shell .topright{gap:18px}\n#lazyx-nexus .shell .return{color:#bcd1ed;font-size:12px;display:flex;align-items:center;padding:6px 9px;gap:6px;border:1px solid #87acd841}\n#lazyx-nexus .shell .return svg{width:15px;height:15px}\n#lazyx-nexus .excerpt{user-select:text;max-height:10em;overflow:auto}\n#lazyx-nexus .excerpt img{display:block;width:100%;height:100px;object-fit:contain;margin-top:5px}\n#lazyx-nexus .panel .task{overflow-wrap:anywhere}\n#lazyx-nexus .panel .task .ico{flex-shrink:0;color:#75dffd}\n#lazyx-nexus .panel .task span{min-width:0}\n#lazyx-nexus .results{max-height:min(52vh,410px)}\n#lazyx-nexus .map .panel.preview{bottom:36px}\n#lazyx-nexus .vault{max-width:23vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n#lazyx-nexus .shell .word,#lazyx-nexus .shell .vault{display:block}\n#lazyx-nexus .ico i:has(svg)::before{display:none;content:none}\n#lazyx-nexus .return i{display:inline-flex;align-items:center}\n#lazyx-nexus .shell #nxQuery{user-select:text;outline:none}\n#lazyx-nexus .shell .rowBtn .trail{max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n#lazyx-nexus .world-label{max-width:230px;overflow:hidden;text-overflow:ellipsis}\n@container(max-width:855px){#lazyx-nexus .shell .topright{gap:4px}#lazyx-nexus .shell .return span{display:none}#lazyx-nexus .shell .return{padding:6px}}\n@container(max-width:675px){#lazyx-nexus .map .panel.preview{bottom:61px;max-height:calc(100% - 103px)}}\n@media(max-height:610px){#lazyx-nexus .dock{display:none}#lazyx-nexus .top{height:54px}#lazyx-nexus .hint{display:none}}\n@media(max-height:610px) and (max-width:675px){#lazyx-nexus .top{height:91px}}\n</style>\n<div class=\"shell opening\">\n  <header class=\"top\">\n    <button class=\"brand\" data-do=\"home\" aria-label=\"返回知识图谱\">\n      <span class=\"brand-mark ico\"><i data-lucide=\"waypoints\" data-alt=\"∴\" aria-hidden=\"true\"></i></span>\n      <span><span class=\"word\">NEXUS</span><span class=\"vault\"></span></span>\n    </button>\n    <div class=\"lookup\">\n      <label class=\"inputWrap\">\n        <span class=\"ico\"><i data-lucide=\"search\" data-alt=\"⌕\" aria-hidden=\"true\"></i></span>\n        <input id=\"nxQuery\" autocomplete=\"off\" spellcheck=\"false\" aria-label=\"搜索笔记或领域\" placeholder=\"搜索笔记、领域或日期…\" aria-controls=\"nxResults\" aria-expanded=\"false\">\n        <span class=\"key\">/</span>\n      </label>\n      <div id=\"nxResults\" class=\"floater results\" hidden></div>\n    </div>\n    <div class=\"topright\">\n<button class=\"return\" data-do=\"exit\" title=\"返回原工作区 (Esc)\" aria-label=\"返回原工作区\"><i data-lucide=\"panels-top-left\" data-alt=\"↩\"></i><span>工作区</span></button>\n      <div class=\"clock digits\"><time id=\"nxTime\">--:--:--</time><div id=\"nxDate\"></div></div>\n    </div>\n  </header>\n  <main class=\"map\" aria-label=\"三维图谱\">\n    <canvas id=\"nxSpace\" role=\"img\" aria-label=\"用蓝白色圆点和细线组成的三维知识图谱。可用搜索或文件栏访问所有笔记。\"></canvas>\n    <div class=\"labels\"></div>\n    <div class=\"meta\"><div><span class=\"ico\"><i data-lucide=\"files\" data-alt=\"▤\"></i></span>笔记 <b>—</b></div><span class=\"sep\"></span><div><span class=\"ico\"><i data-lucide=\"waypoints\" data-alt=\"◇\"></i></span>关联 <b>—</b></div></div>\n    <button class=\"navback\" data-do=\"back\" hidden></button>\n    <nav class=\"rail left\" aria-label=\"常用功能\"></nav>\n    <nav class=\"rail right\" aria-label=\"镜头控制\"></nav>\n    <div class=\"corner\"></div>\n    <div class=\"hint\"><span><i data-lucide=\"move\"></i> 拖动节点</span><span><i data-lucide=\"move-3d\"></i> 拖空白处旋转</span><span><i data-lucide=\"mouse\"></i> 滚轮缩放</span><span><i data-lucide=\"mouse-pointer-2\"></i> 单击预览 · 双击打开</span></div>\n    <div class=\"bubble cut\" hidden></div>\n    <aside class=\"floater panel\" hidden></aside>\n  </main>\n  <footer class=\"dock\">\n    <section class=\"unit\">\n      <button class=\"unit-title\" data-do=\"tasks\"><span class=\"flex\">今日概览 <span class=\"en\">TODAY</span></span><span class=\"ico\"><i data-lucide=\"arrow-up-right\" data-alt=\"↗\"></i></span></button>\n      <div class=\"summary\"></div>\n    </section>\n    <section class=\"unit\">\n      <button class=\"unit-title\" data-do=\"tracker\"><span class=\"flex\">活动追踪 <span class=\"en\">TRACKER</span></span><span class=\"ico\"><i data-lucide=\"arrow-up-right\" data-alt=\"↗\"></i></span></button>\n      <button class=\"micro\" data-do=\"tracker\" aria-label=\"展开打卡记录和趋势图\"></button>\n    </section>\n    <section class=\"unit\">\n      <button class=\"unit-title\" data-do=\"recent\"><span class=\"flex\">最近编辑 <span class=\"en\">RECENT</span></span><span class=\"ico\"><i data-lucide=\"arrow-up-right\" data-alt=\"↗\"></i></span></button>\n      <div class=\"recent\"></div>\n    </section>\n  </footer>\n  <button class=\"skip\" data-do=\"skip\"><svg viewBox=\"0 0 18 18\" aria-hidden=\"true\"><circle cx=\"9\" cy=\"9\" r=\"7\" stroke=\"#93b9e344\" stroke-width=\"1.4\" fill=\"none\"/><circle cx=\"9\" cy=\"9\" r=\"7\" stroke=\"#b8e1ff\" stroke-linecap=\"round\" stroke-width=\"1.5\" fill=\"none\"/></svg>跳过开场</button>\n  <div class=\"screenReader\" aria-live=\"polite\"></div>\n</div>\n</div>";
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
 $('#nxTime').textContent=time;$('#nxDate').textContent=date.replaceAll('-','.')+'  星期'+'日一二三四五六'[new Date(date).getUTCDay()];
}
clock();const timer=setInterval(()=>{if(!root.isConnected){clearInterval(timer);return}clock()},1000);
session.dispose(()=>clearInterval(timer));
const icon=(name,alt='◇')=>'<span class="ico"><i aria-hidden="true" data-lucide="'+name+'" data-alt="'+alt+'"></i></span>';
const tool=(id,label,name,alt)=>'<button data-do="'+id+'" class="round" title="'+label+'" aria-label="'+label+'">'+icon(name,alt)+'</button>';
function uiIcons(){for(const node of all('i[data-lucide]')){const name=node.dataset.lucide;node.removeAttribute('data-lucide');try{setIcon(node,name)}catch{}const svg=node.querySelector('svg');if(svg){svg.classList.add('lucide');node.removeAttribute('data-alt')}else if(!node.closest('.ico'))node.textContent=node.dataset.alt||'◇'}for(const b of all('[data-tooltip]'))b.title=b.dataset.tooltip}
const notify=text=>$('.screenReader').textContent=text;
// The seven spatial anchors match the approved design. All records below
// point to indexed Obsidian files; background dots are never counted as links.
const groups=[['Java','Java'],['计算机基础','ComputerBasics'],['AI','AI'],['大学课程','University'],['Calendar','Calendar'],['运动','Workout'],['个人项目','Project']]
 .map(([name,dir],i)=>({i,name,dir,notes:[],type:'group'}));
const cal=groups[4],notes=[],links=[],files=[],byPath=new Map(),byId=new Map();
const region=f=>{
 const key=f.path.split('/')[0].toLowerCase();
 return groups[({java:0,computerbasics:1,ai:2,copilot:2,university:3,calendar:4,workout:5})[key]]||groups[6]
};
const indexed=app.vault.getFiles().slice().sort((a,b)=>a.path.localeCompare(b.path,'zh-CN',{numeric:true}));
const markdown=indexed.filter(f=>f.extension.toLowerCase()==='md');
const compareDaily=(a,b)=>(a.file.path===stats.trackerPath?-1:b.file.path===stats.trackerPath?1:0)
  ||Number(!!a.day)-Number(!!b.day)||b.name.localeCompare(a.name);
function createRecord(f,g,isNote){
 const id=byId.size,rawName=isNote?f.basename:f.name;
 const n={id,type:isNote?'note':'file',file:f,path:f.path,g,name:rawName,adj:[],phase:rnd()*tau,size:1.2+rnd()*1.35,
          day:isNote&&g===cal&&/^\d{4}-\d{2}-\d{2}$/.test(rawName)?rawName:null};
 byPath.set(f.path,n);byId.set(id,n);
 if(isNote){g.notes.push(n);notes.push(n)}else files.push(n);
 return n
}
for(const f of markdown)createRecord(f,region(f),true);
cal.notes.sort(compareDaily);
const tracker=byPath.get(stats.trackerPath),nowNote=byPath.get(stats.dailyPath);
const months=[...new Set(cal.notes.filter(n=>n.day).map(n=>n.day.slice(0,7)))];
let spare=0;
for(const g of groups)g.notes.forEach((n,j)=>{
 n.j=j;
 const a=j*2.39996+g.i*.82,r=.43+.59*sqrt(j/g.notes.length),w=.13+.085*rnd(),h=.20+.13*rnd();
 n.dx=cos(a)*r*w;n.dy=sin(a)*r*h;n.dz=(rnd()-.5)*.34;
 if(g!==cal)return;
 if(n.day){
   const d=new Date(n.day+'T00:00:00Z');
   n.ring=months.indexOf(n.day.slice(0,7));
   n.angle=(d.getUTCDate()-1)*tau/new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()-pi/2
 }else{
   n.inner=spare++;n.angle=n.inner*2.4;n.ring=-1
 }
});
for(const f of indexed)if(!byPath.has(f.path)){
 const n=createRecord(f,region(f),false);n.j=files.length-1;n.color='#b2d6fa';
 const a=n.j*2.39996,r=.054+.148*sqrt((n.j%73)/73);
 n.fx=cos(a)*r;n.fy=sin(a)*r*1.49;n.fz=.05*cos(2*a)
}
function reindex(){
 links.length=0;
 for(const n of byId.values())n.adj.length=0;
 const pairs=new Set();
 for(const [path,targets] of Object.entries(app.metadataCache.resolvedLinks||{})){
   const a=byPath.get(path);if(!a)continue;
   for(const dest of Object.keys(targets||{})){
     const b=byPath.get(dest);if(!b||a===b)continue;
     const key=a.id<b.id?a.id+':'+b.id:b.id+':'+a.id;if(pairs.has(key))continue;
     pairs.add(key);a.adj.push(b);b.adj.push(a);links.push({a,b})
   }
 }
 for(const n of files){
   const parent=n.adj.find(o=>o.type==='note'&&o.g!==cal)||n.adj.find(o=>o.type==='note');
   n.g=parent?.g||region(n.file);
   n.parent=parent&&parent.g!==cal?parent:n.g
 }
 const counts=all('.meta b');
 counts[0].textContent=String(notes.length);counts[1].textContent=String(links.length);
 counts[1].parentElement.title='已解析的文件关联，每对文件仅计一次，含附件。背景细网仅用于导航。'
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
const recent=notes.slice().sort((a,b)=>b.file.stat.mtime-a.file.stat.mtime).slice(0,12);
const times=recent.map(n=>age(n.file));
const {categories,series,durations,weights,tasks}=stats;
const tones=['#48c9ff','#9d84ff','#5eebcf','#ee9ce7'];
const dateFor=i=>stats.dates[i];
const heatColor=(k,v,i)=>{
 if(!v)return '#1a2944';
 const duration=durations[k]?.[i];
 return tones[k]+(duration==null?'d9':Math.round(115+140*Math.min(duration/120,1)).toString(16))
};
const detailFor=(k,i)=>{
 let t=series[k][i]?'已打卡':'无打卡记录';
 const minutes=durations[k]?.[i];
 if(minutes!=null)t+=' · '+minutes+' 分钟';
 if(k===3&&weights[i]!=null)t+=' · '+weights[i]+' kg';
 return t
};
let trackType=0,trackDay=83;
function updateSummary(){
 const count=tasks.filter(t=>t.done).length,p=tasks.length?count/tasks.length:0,t=stats.minutes;
 const duration=t==null?'—':Math.floor(t/60)+'<small> h </small>'+t%60+'<small> m</small>';
 $('.summary').innerHTML='<button class="donut" data-do="tasks" aria-label="今日任务已完成 '+count+' 项"><svg viewBox="0 0 72 72" aria-hidden="true"><defs><linearGradient id="nx-meter"><stop stop-color="#9376ff"/><stop offset="1" stop-color="#45ddff"/></linearGradient></defs><circle cx="36" cy="36" r="30" stroke="#1d2d4e" fill="none" stroke-width="5"/><circle cx="36" cy="36" r="30" stroke="url(#nx-meter)" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="'+(60*pi*p)+' 200" transform="rotate(-90 36 36)"/></svg><span>'+(tasks.length?Math.round(100*p)+'%':'—')+'</span></button><div class="twoStats"><span>学习时长</span><b title="日记里的 Java 与算法用时">'+duration+'</b><span>任务完成</span><b>'+count+'<small> / '+tasks.length+'</small></b></div>';
}
function dock(){
 const len=root.clientWidth<430?10:root.clientWidth<800?14:18;
 $('.micro').innerHTML=series.map((s,k)=>'<span>'+categories[k]+'</span><span class="strip" style="grid-template-columns:repeat('+len+',1fr)">'+s.slice(-len).map((v,i)=>'<span class="cell" data-category="'+k+'" title="'+dateFor(84-len+i)+' · '+categories[k]+' '+detailFor(k,84-len+i)+'" style="--cell:'+heatColor(k,v,84-len+i)+'"></span>').join('')+'</span>').join('');
 $('.recent').innerHTML=recent.slice(0,3).map((n,i)=>'<button data-note="'+n.id+'" title="'+esc(n.path)+'">'+icon('file-text','▤')+'<span class="cut">'+esc(n.name)+'</span><time>'+times[i]+'</time></button>').join('')||'<span class="dim">尚无笔记</span>';
 updateSummary();uiIcons();
}

const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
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
const tuning={glow:1,density:1,motion:1,showDock:true,locate:2.8};
const globalView=()=>({zone:null,note:null,detail:0,focus:0,spread:0});
let view=globalView(),journey=null,settling=null;
const ease=(a,b,t)=>.5-.5*cos(pi*clamp((t-a)/(b-a),0,1));
let labelsOn=true;
const shade=(color,a)=>color+Math.round(255*clamp(a,0,1)).toString(16).padStart(2,'0');
const coreObj={name:'NEXUS · 单击返回全局',type:'home',i:7,color:'#dfedff',x:0,y:0,z:.105};
const systems=[coreObj,...groups];
const colors=['#a8ceff','#b1c5ff','#d0ceff','#b6d0ff','#bed6ff','#c0e5ff','#caccff'];
const poles=[[-.726,-.071,.066],[-.374,-.51,-.17],[.249,-.539,-.22],[.733,-.24,-.085],[.704,.351,.146],[.026,.552,.174],[-.522,.386,.161]];
for(const g of groups){
 [g.x,g.y,g.z]=poles[g.i];g.color=colors[g.i];for(const n of g.notes)n.color=g.color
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
     const nearest=systems.map(g=>({g,d:hypot(x-g.x,(y-g.y)*.69,z-g.z)})).sort((a,b)=>a.d-b.d);
     const parent=nearest[0].g,groupOwner=parent===coreObj?nearest[1].g:parent;
     const n={x,y,z,i:mesh.length,k,t,owner:parent,second:nearest[1].g,w:nearest[1].d/(nearest[0].d+nearest[1].d),g:groupOwner,
       name:groupOwner.name+' · 背景网点',type:'mesh',color:'#b1caff',adj:[],size:.42+pow(rnd(),3)*.97,seed:rnd(),phase:rnd()*tau};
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
  g.born=[.357,.448,.246,.403,.533,.318,.283][g.i];
  g.notes.forEach((n,j)=>n.born=g.born-.053+.197*((j*.618+g.i*.29)%1))
}
for(const n of files)n.born=n.parent.born+.05;
if(nowNote)nowNote.born=.619;
for(const g of groups){
 const band=mesh.filter(m=>m.owner===g&&hypot(m.x-g.x,.69*(m.y-g.y))<.235);
 g.notes.forEach((n,j)=>{
   const m=band[Math.floor(((j*.61803398+.091)%1)*band.length)];
   if(!m||g===cal)return;
   n.dx=n.dx*.64+.59*(m.x-g.x);n.dy=n.dy*.69+.64*(m.y-g.y);n.dz=n.dz*.49+.54*(m.z-g.z)
 })
 if(g===cal)continue;
 const origin={dx:0,dy:0},local=[origin,...g.notes];
 for(let i=0;i<(local.length>180?4:32);i++)for(let a=1;a<local.length;a++)for(let b=Math.max(0,a-120);b<a;b++){
   const one=local[a],two=local[b],x=one.dx-two.dx,y=(one.dy-two.dy)*.54;
   const r=hypot(x,y)||.001,cut=two===origin?.058:.046;
   if(r>=cut)continue;
   const w=(cut-r)/r*(two===origin?.82:.49);
   one.dx+=x*w;one.dy+=y*w/.54;
   if(two!==origin){two.dx-=x*w;two.dy-=y*w/.54}
 }
}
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
 bg=surface(Math.round(W*dpr),Math.round(H*dpr));const b=bg.getContext('2d');
 b.scale(dpr,dpr);b.fillStyle='#061c2d';b.fillRect(0,0,W,H);
 const haze=(x,y,w,h,c)=>{
   b.save();b.translate(W*x,H*y);b.scale(w*W,h*H);
   const grad=b.createRadialGradient(0,0,0,0,0,1);
   grad.addColorStop(0,c);grad.addColorStop(.53,shade(c.slice(0,7),parseInt(c.slice(-2),16)/740));
   grad.addColorStop(1,c.slice(0,7)+'00');b.fillStyle=grad;b.fillRect(-1,-1,2,2);b.restore()
 };
 haze(.5,.49,.72,.93,'#253347f7');
 haze(.41,.4,.49,.54,'#141b30c9');
 haze(.66,.59,.44,.64,'#31364459');
 haze(.2,.47,.27,.72,'#07182d8a');
 haze(.56,.51,.2,.34,'#54607a22');
 const edge=b.createLinearGradient(0,0,0,H);
 edge.addColorStop(0,'#030c1d53');edge.addColorStop(.24,'#030c1d00');edge.addColorStop(.68,'#030c1d00');edge.addColorStop(1,'#030c1d69');
 b.fillStyle=edge;b.fillRect(0,0,W,H)
}
function resize(){
 const r=map.getBoundingClientRect();if(!r.width||!r.height)return;
 W=r.width;H=r.height;mobile=W<=675;dpr=Math.min(window.devicePixelRatio||1,2,Math.max(1,Math.sqrt(2600000/(W*shell.clientHeight))));
 padTop=map.offsetTop;padBottom=Math.max(0,shell.clientHeight-padTop-H);
 const full=H+padTop+padBottom;
 canvas.style.top=-padTop+'px';canvas.style.height=full+'px';canvas.style.bottom='auto';
 canvas.width=Math.round(W*dpr);canvas.height=Math.round(full*dpr);
 ctx.setTransform(dpr,0,0,dpr,0,dpr*padTop);base={x:W/2,y:H*.49,sx:mobile?W*.527:(W-110)*.476,sy:mobile?(H-55)*.525:H*.484};
 if(mobile){base.y=H*.46;base.sx=W*.466}
 topShade=ctx.createLinearGradient(0,0,0,61);
 topShade.addColorStop(0,'#091629ee');topShade.addColorStop(.56,mobile?'#0b1b30de':'#0b1b30a0');topShade.addColorStop(1,'#0b1b3000');
 bottomShade=ctx.createLinearGradient(0,H,0,H-(mobile?85:49));
 bottomShade.addColorStop(0,'#08162ad6');bottomShade.addColorStop(.49,'#08162a95');bottomShade.addColorStop(1,'#08162a00');
 for(const g of anchors)g.measure=null;
 background();dock();dirty=true;
}
const anchors=[...groups,nowNote].filter(Boolean);
for(const g of anchors){
 const el=document.createElement('button');el.className='world-label'+(g===nowNote?' today':'');el.style.setProperty('--accent',g===nowNote?'#8ff8ff':g.color);
 el.innerHTML='<span class="pip"></span>'+(g===nowNote?'今日日记':g.name+' <span class="num">'+g.notes.length+'</span>');
 if(g===nowNote)el.dataset.note=g.id;else el.dataset.group=g.i;
 labels.appendChild(el);g.el=el;el.hidden=true;
}
let points=[],hubs=[],centre,coreR,pose,textHits=[];
// A virtual viewfinder keeps the main subjects in the shot. Its guides do
// not follow the pointer, so dragging one point never moves the camera.
const guides=[...groups,{x:cal.x-.154,y:cal.y+.206,z:cal.z+.03}];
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
 const fit=low(low(v.k,(W-edge*2)/(x1-x0),.045),(H-top-foot)/(y1-y0),.045);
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
function project(x,y,z){
 const {ca,sa,cp,sp,cr,sr}=pose;
 let dx=x-cam.x,dy=y-cam.y,dz=z-cam.z,X=ca*dx+sa*dz,Z=ca*dz-sa*dx,Y=dy*cp-Z*sp;
 Z=Z*cp+dy*sp;const d=3.75/Math.max(.4,3.75-Z),sz=cam.scale*shot.k*d;
 return {x:base.x+cam.panX+shot.dx+(X*cr-Y*sr)*base.sx*sz,y:base.y+cam.panY+shot.dy+(Y*cr+X*sr)*base.sy*sz,z:Z,sz}
}
function calendarPosition(n,q,u){
 const a=n.angle||0,radius=.114+.033*Math.min(13,n.ring||0),inner=n.inner??0;
 const dx=n.day?radius*cos(a):inner<3?(inner-1)*.09:.08*cos(a),dy=n.day?radius*sin(a)*1.48:inner<3?.026:.09*sin(a);
 return {x:q.x+mix(n===nowNote?-.154:0,dx,u),y:q.y+mix(n===nowNote?.206:0,dy,u),
         z:q.z+mix(n===nowNote?.03:0,!n.day?0:.065*cos(a*2),u)}
}
const vec=()=>({x:0,y:0,z:0}),axes=['x','y','z'];
const bodies=[...systems,...notes,...files,...mesh];
for(const o of bodies){
 o.shift=vec();o.bend=vec();o.velocity=vec();o.force=0;o.fixedPhase=null;
}
function restoreLayout(){
 for(const o of bodies){
    if(o.pos&&!reduce)for(const k of axes)o.bend[k]+=o.shift[k];
    o.velocity=vec();o.shift=vec();o.force=0;o.fixedPhase=null;
 }
 drag=null;pointers.clear();previousTap=null;resetView();pauseUntil=performance.now()+900;notify('已还原图谱布局')
}
function layout(){
 shot=flight(intro,travel);
 const a=cam.yaw+shot.yaw,b=cam.pitch+shot.pitch,r=cam.roll+shot.roll;
 pose={ca:cos(a),sa:sin(a),cp:cos(b),sp:sin(b),cr:cos(r),sr:sin(r)};
 const packet=(o,x,y,z)=>{
   const v=o.shift,s=o.bend;
   o.pos={x:x+v.x+s.x,y:y+v.y+s.y,z:z+v.z+s.z};
   const p=o.pos,q=o.p=project(p.x,p.y,p.z);
   q.reveal=intro>=1?1:ramp(o.born,o.born+.174,intro);
   return q
 };
 const t=phase;
 centre=packet(coreObj,.029*sin(t*.39)+.011*sin(t*.82+1),.041*sin(t*.54+.34),.105+.046*sin(.32*t));
 coreR=mobile?13:10;
 points=[];hubs=[];const spread=view.spread;
 for(let g of groups){
   const wave=phase*.31+g.i*2.17;
   packet(g,g.x+.011*sin(wave),g.y+.019*cos(wave),g.z+.017*sin(wave*.85));hubs.push(g);
   const q=g.pos;
   for(let n of g.notes){
     if(g===cal){
       if(spread<=0&&n!==nowNote&&n!==journey?.note&&n!==view.note)continue;
       const v=calendarPosition(n,q,spread);
       const p=packet(n,v.x,v.y,v.z);
       if(n!==nowNote)p.reveal*=ease(n===journey?.note ? .015 : .15+(n.j%9)*.028,.99,spread)
     }else{
       const angle=.126*sin(.155*(n.fixedPhase??phase)+.51*g.i),c=cos(angle),s=sin(angle);
       packet(n,q.x+n.dx*c+n.dz*s,q.y+n.dy,q.z+n.dz*c-n.dx*s)
     }
     points.push(n)
   }
 }
 if(attachments||view.note?.type==='file'||journey?.note?.type==='file')for(let n of files){
   if(!attachments&&n!==view.note&&n!==journey?.note)continue;
   const p=packet(n,n.parent.pos.x+n.fx,n.parent.pos.y+n.fy,n.parent.pos.z+n.fz);
   if(!attachments)p.reveal*=n===view.note?ease(0,.42,view.focus):0;
   points.push(n)
 }
 const drift=phase*.55;
 for(const n of mesh){
   const {owner:o,second:b,w}=n,u=1-w,v=n.t*11+n.k*2.43+drift;
   packet(n,n.x+(o.pos.x-o.x)*w+(b.pos.x-b.x)*u+.007*cos(v),
     n.y+(o.pos.y-o.y)*w+(b.pos.y-b.y)*u+.019*sin(v)+.008*cos(n.phase+drift),
     n.z+(o.pos.z-o.z)*w+(b.pos.z-b.z)*u+.023*sin(v*.72))
 }
}
function writeLabels(){
 textHits=[];
 const {zone:sector,note:selected,detail,focus}=view;
 const boxes=[],isNear=detail>.72,edge=mobile?5:55;
 for(const g of anchors){
   const start=g===nowNote?.845:.699+.018*((g.i+4)%7);
   const here=g===sector||(g===nowNote&&sector===cal);
   const strength=here?1-ease(.05,.68,focus):1-ease(.015,.7,detail);
   const el=g.el,p=g.p,vis=labelsOn&&intro>start&&p.x>=0&&p.x<=W&&p.y>=0&&p.y<=H&&strength>.005;
   if(!vis){el.hidden=true;continue}
   el.hidden=false;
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
   if(!spot){el.hidden=true;continue}
   const [x,y]=spot;
   const fade=ramp(start,start+.145,intro)*ramp(0,23,Math.min(p.x,W-p.x,p.y,H-p.y));
   el.style.transform='translate('+x.toFixed(2)+'px,'+(y+9*(1-fade)).toFixed(2)+'px)';el.style.opacity=String(fade*strength);
   el.classList.toggle('picked',g===hover||g===drag?.target||journey?.zone===g&&journey.u>.13);
   if(strength>.22){boxes.push({x,y,w,h});textHits.push({x,y,w,h,n:g})}
 }
 if(!sector||!labelsOn||!isNear&&focus<.08)return;
 const list=selected?[selected,...selected.adj.filter(n=>n.g===sector&&n.p&&onStage(n.p,0)).slice(0,6)]:(sector===cal?[...cal.notes.slice(0,19),...cal.notes.slice(19).filter(n=>n.name.endsWith('-01'))]:sector.notes).filter(n=>n!==nowNote&&n.p&&onStage(n.p,0));
 ctx.font='12px "Segoe UI","Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
 for(const n of list){
   const strength=selected?selected===n?ease(.15,.65,focus):ease(.72,1,focus):ease(.76,1,detail);
   if(strength<.01)continue;
   const text=n===tracker?'Tracker':sector===cal&&n.day&&n!==selected?n.name.slice(5):n.name,pt=n.p,w=ctx.measureText(text).width+13,h=20,x=pt.x-w/2,y=pt.y+(selected===n?21:9);
   if(x<edge||x+w>W-edge||y<38||y>H-(mobile?78:45)||boxes.some(b=>x+w>b.x&&x<b.x+b.w&&y+h>b.y&&y<b.y+b.h))continue;
   ctx.globalAlpha=strength;
   boxes.push({x,y,w,h});textHits.push({x,y,w,h,n});ctx.lineWidth=4;ctx.lineJoin='round';ctx.strokeStyle='#040a1f';ctx.strokeText(text,pt.x,y+9);ctx.fillStyle=n===hover||n===selected?'#9eefff':'#deefff';ctx.fillText(text,pt.x,y+9);ctx.globalAlpha=1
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
   glow(x,y,Math.max(7,7*r+15*light),'#738acf',.47*amount*light);
   glow(x,y,Math.max(4,4.1*r+6*light),'#a9c4ff',.56*amount*light)
 }
 ctx.globalAlpha=clamp(amount,0,1);point(x,y,r,color);ctx.globalAlpha=1
}
function linkPath(a,b,opacity,lit,color='#7392d2',trimA=0,trimB=0){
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
 ctx.strokeStyle=lit?'#b7d4ff':color;ctx.lineWidth=lit?1.03:.57;
 ctx.globalAlpha=clamp(opacity,0,1);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo(x,y,b.x,b.y);ctx.stroke();ctx.globalAlpha=1
}
function environment(fade){
 const full=H+padTop+padBottom;
 const roll=.278*(shot.roll+cam.roll)+skyAngle,xShift=(shot.dx+cam.panX)/W,yShift=(shot.dy+cam.panY)/H;
 const yaw=shot.yaw+cam.yaw,pitch=shot.pitch+cam.pitch;
 const ux=(.04*sin(phase*.42)+.04*yaw+.21*xShift),uy=.038*cos(phase*.34)+.04*pitch+.2*yShift;
 const z=shot.k-1;
 ctx.drawImage(bg,(-.125+clamp(ux,-.12,.12))*W,-padTop+(-.125+clamp(uy,-.12,.12))*full,1.25*W,1.25*full);
 ctx.globalCompositeOperation='lighter';
 const cx=centre.x,cy=centre.y;
 glow(cx,cy,.41*W,'#436aad',.11+shot.close*.19);
 for(const g of [groups[2],groups[6]]){
   const q=g.p;
   glow(q.x,q.y,W*.275,'#5979cc',.092*q.reveal)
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
      glow(x,y,(25*k+9)*blur,'#96aada',lum*k*.50);glow(x,y,7*k*blur,'#bcd1ff',lum*k*.39);
      point(x,y,.51+l*.54,shade('#bfd5ff',.73*lum/blur))
   }else point(x,y,.25+.42*l,shade('#97b5e1',lum*(.32+.34*l)))
 }
 const style=shell.style;
 style.setProperty('--ride-x',(3.8*sin(yaw)).toFixed(1)+'px');
 style.setProperty('--ride-y',(7.5*sin(pitch+roll)).toFixed(1)+'px');
 style.setProperty('--tide',(50+48*sin(.52*phase)).toFixed(1)+'%')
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
 glow(x/sum,y/sum,76+46*shot.close,'#72afff',.45*power);
 for(let j=Math.max(i-12,1);j<Math.min(strand.length,i+14);j++){
    const a=strand[j-1].p,b=strand[j].p;
    const light=power*Math.exp(-.027*(cursor-j)**2)*Math.min(a.reveal,b.reveal);
    softLine(a,b,'#c1e2ff',.77,light*.74)
 }
 ctx.globalAlpha=1
}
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
   const a=t.a.p,b=t.b.p,bright=focus===t.a||focus===t.b;
   const life=Math.min(a.reveal,b.reveal);
   if(life<.01||!onStage(a,75)&&!onStage(b,75))continue;
   const pulse=.5*(a.luminance+b.luminance);
   const f=clamp(.81+(a.z+b.z)*.36,.41,1.18)*life*(1+.97*pulse+.39*shot.close);
   softLine(a,b,bright?'#b6daff':'#658ee3',bright?.93:.51+.19*shot.close,bright?.64:t.alpha*base*f)
 }
 ctx.globalAlpha=1;
 for(const strand of ribbons){
   illuminate(strand,base);
   for(let row=0;row<17;row++){
     let offset=sin(row*2.691)*.73,first=true;
     ctx.beginPath();
     for(let i=row%6;i<strand.length-9;i+=5){
       const p=strand[i].p,q=strand[i+4].p,v=strand[i+7].p;
       if(p.reveal<.47||v.reveal<.47){first=true;continue}
       const m=.5+offset+.091*cos(i*.074+row+movement),x=m*p.x+(1-m)*q.x,y=m*p.y+(1-m)*q.y;
       if(first){ctx.moveTo(x,y);first=false}
       else ctx.quadraticCurveTo(x,y,.5*x+.5*v.x,.5*y+.5*v.y)
     }
     ctx.lineWidth=.37;ctx.strokeStyle=shade('#628de2',base*.09*ramp(.21,.74,intro));ctx.stroke()
   }
 }
 for(const m of mesh){
   const p=m.p;if(p.reveal<.004||!onStage(p))continue;
   const amp=.84+.16*cos(m.phase+phase*.56),near=clamp(.86+p.z*.56,.48,1.22);
   const active=m===focus;
   const light=(m.seed>.888?.37+(m.seed-.888)*4.7:.015)+p.luminance*(m.seed>.64?.57:.061);
   const size=clamp(m.size*sqrt(p.sz)*near+(m.seed>.935?.54:0),.46,1.79+1.8*shot.close);
   lightPoint(p,active?2.1:size*(1+.24*p.luminance),active?.85:light,m.seed>.865?'#d7e5ff':'#93b4ff',active?.98:base*amp*near*(.55+.38*m.seed+.34*p.luminance)*p.reveal)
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
 ctx.strokeStyle='#76caff';ctx.lineWidth=3.4;ctx.globalAlpha=.106*opacity;ctx.stroke();
 ctx.lineWidth=.92;ctx.globalAlpha=.89*opacity;ctx.stroke();ctx.globalAlpha=1;
 glow(xx,yy,23,'#73c8ff',opacity*.8);
 ctx.globalAlpha=opacity;point(xx,yy,1.85,'#e3fbff');ctx.globalAlpha=1
}
function drawTrace(){
 const j=journey;if(!j?.zone)return;
 const {zone,note,u,local}=j,g=zone.p;
 const light=ease(0,.145,u)*(1-ease(.50,.895,u));
 const find=ease(.17,.43,u)*(1-ease(.48,.74,u));
 if(!local)tracePath(centre,g,ease(.015,.315,u),light*.87);
 if(find>.001){
   glow(g.x,g.y,52,'#79caff',find*.7);
   ellipse(g.x,g.y,9.5,9.5,0,shade('#a2ddff',find*.87),1.1)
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
    glow(q.x,q.y,47,'#6ad1ff',.65*land);
    ellipse(q.x,q.y,radius,radius,0,shade('#a8eeff',land*.74),1.06)
 }
}
function paint(){
 if(!bg||!W)return;
 layout();
 ctx=mainContext;ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
 const {zone:sector,note:selected,detail,focus:weight}=view;
 const fade=.7+.30*ramp(.04,.5,intro),exposure=1,zoom=clamp((cam.scale-1)/1.12,0,1);
 const focus=(drag?.moved&&drag.target)||hover,local=focus?.type==='mesh'?null:(focus||selected);
 const emphasis=focus&&local?1:weight;
 const dense=local?.adj?.length>26&&view.spread>.03;
 const denseWeight=dense?view.spread*emphasis:0;
 const neighbours=dense?new Set(local.adj.slice(0,6)):null;
 const active=new Set(points);
 environment(fade*mix(1,.51,detail));
 fabric(exposure*mix(1-.53*zoom,.19,detail)*mix(1,.34,weight),focus);
 for(const g of hubs){
   let lit=local===g||local===coreObj;
   linkPath(centre,g.p,exposure*(lit?.57:mix(mix(.17,.071,detail),.048,emphasis)),lit);
   linkPath(g.p,groups[(g.i+1)%groups.length].p,exposure*mix(.085,.02,emphasis)*(1-detail),false)
 }
 for(const {a,b} of links){
   if(!active.has(a)||!active.has(b))continue;
   const lit=local===a||local===b,same=a.g===b.g;
   const start=same?mix(.23,.46,zoom):.083;
   const near=sector!==a.g?mix(start,.04,detail):start;
   const quiet=dense&&lit&&!neighbours.has(local===a?b:a);
   const alpha=mix(near,lit?.8:.078,emphasis)*(lit?1:mix(1,.54,view.spread))*mix(1,quiet?.109:.62,lit?denseWeight:0);
   linkPath(a.p,b.p,alpha*exposure,lit&&emphasis>.57&&!quiet,'#779ed3',a===local?denseWeight*13:0,b===local?denseWeight*13:0)
 }
 for(const n of points){
   const parent=n.type==='file'?n.parent:n.g,lit=local===n||local===parent;
   const regular=n.g===cal&&n!==nowNote?0:mix(.195,sector!==n.g?.05:.195,detail);
   if(regular||lit)linkPath(n.p,parent.p,mix(regular,lit?.57:.053,emphasis)*exposure,lit&&emphasis>.57)
 }
 for(const n of points){
   const p=n.p;if(!onStage(p))continue;
   const lit=n===local||n===selected,related=local&&(local===n.g||local.adj?.includes(n));
   const r=clamp((.63+n.size*.51)*pow(p.sz,.6)*(n===nowNote?1.66:1)*(mobile?mix(.89,1,detail):1),1.05,4.7);
   const baseLight=.22+.67*pow(n.size/2.92,2)+.056*cos(n.phase+phase*.7);
   const quiet=dense&&related&&!neighbours.has(n);
   const light=mix(baseLight,lit?1:related?(quiet?.36:.94):baseLight,emphasis);
   const normal=clamp(.77+p.z*.36,.43,.98),near=mix(normal,n.g===sector?normal:.27,detail);
   const alpha=exposure*p.reveal*mix(near,lit?1:related?(quiet?.45:.93):.29,emphasis);
   const tone=n===nowNote?'#bbeaff':n.size>2.17?'#f3f7ff':'#a5c1f5';
   lightPoint(p,r*(lit?1+.42*emphasis:1),light,lit&&emphasis>.6?'#ffffff':tone,alpha);
   if(lit)ellipse(p.x,p.y,10.5,10.5,0,shade('#badcff',.78*emphasis),.93)
 }
 for(const g of systems){
   const p=g.p;if(!onStage(p,38))continue;
   const main=g===coreObj,lit=g===local,dim=lit?0:Math.max(sector!==g?detail:0,local&&local.g!==g?emphasis:0);
   const alpha=(main?fade:exposure)*p.reveal*mix(.98,.3,dim),r=(main?4.38:3.35)*clamp(sqrt(p.sz),.76,1.36);
   glow(p.x,p.y,main?54:35,main?'#afcaff':'#88a6e8',alpha*(main?.32:.18));
   lightPoint(p,r*(lit?1.27:1),.94+.06*sin(phase*.93+g.i),'#edf5ff',alpha);
   if(lit)ellipse(p.x,p.y,r+6,r+6,0,'#bfddffb9',.91)
 }
 drawTrace();ctx.globalCompositeOperation='source-over';ctx.globalAlpha=ramp(.76,.946,intro);
 ctx.fillStyle='#071326ec';ctx.fillRect(0,-padTop,W,padTop);ctx.fillRect(0,H,W,padBottom);
 ctx.fillStyle=topShade;ctx.fillRect(0,0,W,61);
 if(mobile||!shell.classList.contains('focus')){
   ctx.fillStyle=bottomShade;ctx.fillRect(0,H-85,W,85)
 }
 ctx.globalAlpha=1;writeLabels()
}
const lookupNote=id=>byId.get(id);
function heading(title,sub=''){return '<div class="panel-head split"><div><div class="cap">'+esc(sub)+'</div><h2>'+esc(title)+'</h2></div>'+tool('close','关闭','x','×')+'</div>'}
function entry(n,trail='',action='note',active=false){
 const kind=n.type==='group'?'folder':n.type==='file'?'paperclip':'file-text';
 return '<button class="rowBtn'+(active?' active':'')+'" title="'+esc(n.path||n.dir)+'" data-'+action+'="'+(n.type==='group'?n.i:n.id)+'">'+icon(kind,n.type==='group'?'▱':'▤')+'<span class="cut">'+esc(n.name)+'</span><span class="trail">'+esc(trail)+'</span></button>'
}
function hidePanel(){panel.hidden=true;panelMode='';all('.rail .active').forEach(b=>b.classList.remove('active'))}
function showPanel(mode,content,style=''){
 panelMode=mode;panel.className='floater panel '+style;panel.innerHTML=content;panel.hidden=false;panel.scrollTop=0;
 all('.rail button').forEach(el=>el.classList.toggle('active',el.dataset.do===mode));uiIcons()
}
function filePanel(g){
 let html=heading(g?g.name:'文件列表','EXPLORER');
 if(g){
   html+='<button class="chip" data-do="files">'+icon('chevron-left','‹')+'全部领域</button> <button class="chip" data-group="'+g.i+'">定位领域</button><div class="section dim">'+g.notes.length+' 篇笔记</div>';
   html+=g.notes.map(n=>entry(n)).join('')
 }else{
   html+=groups.map(s=>'<button class="rowBtn" data-folder="'+s.i+'"><span class="dot" style="--accent:'+s.color+'"></span>'+s.name+'<span class="trail">'+s.notes.length+'</span>'+icon('chevron-right','›')+'</button>').join('');
   html+='<div class="section split"><label class="task"><input type="checkbox" id="nxAttach" '+(attachments?'checked':'')+'><span>显示附件及其他文件</span></label><span class="dim">'+files.length+'</span></div><div id="nxFileRows" '+(attachments?'':'hidden')+'>'+files.map(f=>entry(f)).join('')+'</div>'
 }
 html+='<div class="section"><button class="cta" data-do="explorer">打开 Obsidian 文件列表</button></div>';
 showPanel(g?'folder':'files',html)
}
function recentPanel(){showPanel('recent',heading('最近编辑','RECENT')+recent.map((n,i)=>entry(n,times[i])).join(''),'rhs')}
function tasksPanel(){
 const amount=i=>durations[i][83]==null?'未记录':durations[i][83]+' 分钟';
 const list=tasks.map(t=>'<div class="task">'+icon(t.done?'circle-check':'circle',t.done?'✓':'○')+'<span>'+esc(t.text)+'</span></div>').join('');
 showPanel('tasks',heading('今日概览','TODAY')+'<div class="split dim"><span>Java '+amount(0)+'</span><span>算法 '+amount(1)+'</span></div><div class="section split"><span>今日任务</span><span class="cyan">'+tasks.filter(t=>t.done).length+' / '+tasks.length+'</span></div>'+(list||'<p>今日日记暂无可显示的任务。</p>')+(nowNote?'<div class="section"><button class="cta" data-open="'+nowNote.id+'">在今日日记中管理任务</button></div>':'<p>今天还没有日记。</p>'))
}
function trackerPanel(){
 const k=trackType,s=series[k],idx=trackDay,arr=(k<2?durations[k]:k===3?weights:s).slice(-7);
 const body=heading('活动追踪','TRACKER   /   12 WEEKS')+'<div class="chips">'+categories.map((t,i)=>'<button class="chip '+(i===k?'sel':'')+'" data-track="'+i+'">'+t+'</button>').join('')+'</div>';
 const chart='<div class="split dim"><span>近 12 周 · 打卡 '+s.filter(Boolean).length+' 天</span><span>每列 7 天</span></div><div class="heat">'+s.map((v,i)=>'<button class="'+(idx===i?'sel':'')+'" data-day="'+i+'" style="--cell:'+heatColor(k,v,i)+'" aria-label="'+dateFor(i)+' '+detailFor(k,i)+'" title="'+dateFor(i)+' · '+detailFor(k,i)+'"></button>').join('')+'</div><div class="split dim"><span>'+dateFor(idx)+'</span><span class="cyan">'+categories[k]+' · '+detailFor(k,idx)+'</span></div>';
 const max=Math.max(1,...arr.filter(Number.isFinite));
 const bars=arr.map((v,i)=>{
    const x=20+i*43,y=v==null?57:57-43*v/max;
    return '<rect x="'+(x-9)+'" y="'+y+'" width="18" height="'+(57-y)+'" rx="2" fill="'+shade(tones[k],i===6?1:.68)+'"/><text x="'+x+'" y="'+(y-4)+'" fill="#d8e7ff" font-size="11" text-anchor="middle">'+(v??'—')+'</text>'
 }).join('');
 const trend='<div class="section split"><span>'+(k===3?'体重 · kg':categories[k]+(k===2?'打卡 · 次':'时长 · 分钟'))+'</span><span class="dim">近 7 天</span></div><svg class="trend" viewBox="0 0 298 62" role="img" aria-label="近七天趋势">'+bars+'</svg><div class="split dim"><span>'+dayAt(-6).slice(5)+'</span><span>今天</span></div>';
 showPanel('tracker',body+chart+trend+(tracker?'<div class="section"><button class="cta" data-open="'+tracker.id+'">打开 Tracker 原笔记</button></div>':''),'wide')
}
function preview(n){
 const related=n===tracker?'<button class="cta" data-do="tracker">查看 Tracker</button>':'<div class="split dim"><span>'+n.adj.length+' 个关联</span><button class="chip" data-group="'+n.g.i+'">'+n.g.name+' ↗</button></div>';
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
function leave(){hidePanel();dirty=true}
function openNote(n){
 if(!n)return;
 interruptTrip();finishIntro();closeSearch();hidePanel();
 plugin.open(n.file,session)
}

let searchHits=[],cursor=0,queryTerm='';
function searchView(){
 results.hidden=false;input.setAttribute('aria-expanded','true');
 results.innerHTML=searchHits.length?searchHits.map((n,i)=>entry(n,n.type==='group'?'领域':n.g.name,'result',i===cursor).replace('data-result="'+(n.type==='group'?n.i:n.id)+'"','data-result="'+i+'"')).join(''):'<div class="empty dim">仓库中没有匹配项</div>';uiIcons()
}
function search(){
 queryTerm=input.value.trim().toLowerCase();cursor=0;
 const candidates=notes.concat(files,groups);
 function rank(n){let s=n.name.toLowerCase();return s===queryTerm?0:s.startsWith(queryTerm)?1:s.includes(queryTerm)?2:n.path?.toLowerCase().includes(queryTerm)||n.dir?.toLowerCase().includes(queryTerm)?3:4}
 searchHits=queryTerm?candidates.filter(n=>rank(n)<4).sort((a,b)=>rank(a)-rank(b)).slice(0,100):recent;
 searchView()
}
function closeSearch(){results.hidden=true;input.setAttribute('aria-expanded','false');input.value='';if(root.getRootNode().activeElement===input){input.blur();root.focus({preventScroll:true})}queryTerm=''}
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
   e.preventDefault();cursor=(cursor+(e.key==='ArrowDown'?1:-1)+searchHits.length)%Math.max(1,searchHits.length);searchView();results.querySelector(".active")?.scrollIntoView({block:"nearest"})
 }
 if(e.key==='Enter'){e.preventDefault();e.stopPropagation();pickResult(searchHits[cursor],true)}
});
function finishIntro(){
 if(intro===1)return;
 intro=1;elapsed=INTRO_SECONDS;travel=0;velocity=0;chromeAt(1);dirty=true;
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
 if(n.g!==cal&&n.type!=='file')return n.pos;
 const v=n.type==='file'?{x:n.parent.pos.x+n.fx,y:n.parent.pos.y+n.fy,z:n.parent.pos.z+n.fz}:
                         calendarPosition(n,cal.pos,1);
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
   return blendCamera(start,frame(g,zone===cal?1.55:mobile?2.24:2.35,0,0),ease(.01,.985,u))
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
 noteIndicator(null);controls();dirty=true
}
function settleStyle(dt){
 const s=settling;if(!s||drag)return;
 s.elapsed+=dt;
 const k=ease(0,390,s.elapsed);
 if(k===1){view=s.to;settling=null}
 else for(const key of ['detail','focus','spread'])view[key]=mix(s.from[key],s.to[key],k);
 dirty=true
}
function arrive(j){
 if(j!==journey)return;
 journey=null;sector=j.zone;selected=j.note;
 view={zone:sector,note:selected,detail:sector?1:0,focus:selected?1:0,spread:sector===cal?1:0};
 goal={...cam};pauseUntil=performance.now()+480;noteIndicator(null);controls();dirty=true;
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
 cam=tripCamera(j);view=tripStyle(j);dirty=true;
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
 velocity=0;goal={...cam};noteIndicator(note);controls();dirty=true;
 if(zone)notify('正在定位 '+zone.name+(note?'，'+note.name:''));
 if(journey.skip)moveTrip(0)
}
function clearTip(){bubble.hidden=true;hover=null;canvas.style.cursor='grab';dirty=true}
function controls(){
 const zone=journey?journey.zone:sector,note=journey?journey.note:selected;
 $('.meta').hidden=!!zone;$('.navback').hidden=!zone;
 if(zone){
   $('.navback').innerHTML=icon('arrow-left','←')+'<span class="cut">'+(note?zone.name:'全部领域')+'　/　<span class="destination">'+(note?esc(note.name):zone.name)+'</span></span>';
   $('.navback').setAttribute('aria-label',journey?'取消定位，返回全图':note?'返回'+zone.name:'返回全部领域')
 }
 $('.rail.left').innerHTML=tool('files','文件列表','folder-open','▱')+tool('calendar','日记时间线','calendar-days','▦')+'<div class="divider"></div>'+tool('tracker','活动追踪','chart-no-axes-combined','▥')+tool('copilot','打开 Copilot','bot','♧');
 $('.rail.right').innerHTML=tool('in','放大','plus','＋')+tool('out','缩小','minus','−')+'<div class="divider"></div>'+tool('home','回到全局','scan','⊙')+tool('motion',play?'暂停运镜':'继续运镜',play?'pause':'play',play?'Ⅱ':'▷');
 $('.corner').innerHTML='<button class="label-switch" data-do="labels" aria-label="显示名称" aria-pressed="'+labelsOn+'" data-tooltip="'+(labelsOn?'隐藏名称':'显示名称')+'">'+icon(labelsOn?'eye':'eye-off',labelsOn?'◉':'○')+'<span>名称</span></button><button class="reset-net" data-do="restore">'+icon('network','⌘')+'还原布局</button>'+tool('replay','重播启动动画','rotate-ccw','↺')+tool('focus',shell.classList.contains('focus')?'显示概览':'沉浸模式',shell.classList.contains('focus')?'minimize':'maximize','⛶');
 uiIcons()
}
function resetView(restart=false){
 previousTap=null;
 if(!restart){navigate(null,null,false,true);return}
 leave();closeSearch();clearTip();sector=null;selected=null;journey=null;settling=null;view=globalView();noteIndicator(null);controls();
 intro=0;elapsed=0;travel=0;phase=0;velocity=0;skyAngle=0;pauseUntil=0;lastTime=0;
 cam=neutral();goal=neutral();chromeAt(0);paint()
}
function chooseGroup(g){
 navigate(g)
}
function chooseNote(n,open=false){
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
 goal.panY=(goal.panY+base.y+shot.dy-y)*m+y-base.y-shot.dy;dirty=true;pauseUntil=performance.now()+1800;clearTip()
}
function action(id){
 if(journey&&['files','recent','tracker','tasks','copilot'].includes(id))interruptTrip();
 if(panelMode&&id===panelMode){hidePanel();return}
 if(id!=='replay')finishIntro();
 switch(id){
  case 'skip':finishIntro();break;
  case 'restore':restoreLayout();break;
  case 'labels':labelsOn=!labelsOn;controls();dirty=true;break;
  case 'replay':resetView(true);break;
  case 'focus':shell.classList.toggle('focus');controls();break;
  case 'motion':play=!play;pauseUntil=0;clearTip();controls();break;
  case 'files':filePanel();break;
  case 'calendar':chooseGroup(cal);break;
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
 if(!t)return;const d=t.dataset;
 if(!t.closest('.lookup'))closeSearch();
 if(d.do){
   if(d.do==='tracker'&&e.target.dataset.category!==undefined)trackType=+e.target.dataset.category;
   action(d.do)
 }else if(d.note!==undefined){const n=lookupNote(+d.note);if((selected===n||journey?.note===n)&&e.detail===2)openNote(n);else chooseNote(n)}
 else if(d.group!==undefined)chooseGroup(groups[+d.group]);
 else if(d.folder!==undefined)filePanel(groups[+d.folder]);
 else if(d.open!==undefined)openNote(lookupNote(Number(d.open)));
 else if(d.result!==undefined)pickResult(searchHits[+d.result]);
 else if(d.track!==undefined){trackType=+d.track;trackerPanel()}
 else if(d.day!==undefined){trackDay=+d.day;trackerPanel()}
});
root.addEventListener('change',e=>{
 let el=e.target;
 if(el.id==='nxAttach'){attachments=el.checked;$('#nxFileRows').hidden=!attachments;dirty=true}
});
root.addEventListener('pointerdown',e=>{
 if(!e.target.closest('.lookup')&&!results.hidden)closeSearch()
});
document.addEventListener('keydown',e=>{
 if(!session.alive()||e.isComposing||e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey)return;
 if(document.activeElement!==session.host&&document.activeElement!==document.body)return;
 const pressed=e.composedPath()[0];if(pressed===input)return;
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
 const label=textHits.find(b=>p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h);
 if(label)return label.n;
 const touch=mobile?14:9;
 let item=null,limit=Infinity;
 for(let n of [...points,...hubs,coreObj]){
  if(n.p.reveal<.3)continue;
  const d=dist(p,n.p),radius=n.type==='group'?touch+3:n===coreObj?coreR+3:touch+Math.min(3,n.p.sz);
  if(d>radius)continue;
  let score=d-.2*n.p.z+(n===selected?-.45:0);
  if(score<limit){item=n;limit=score}
 }
 if(!sector&&limit>3){
   for(const n of mesh){
     const d=dist(p,n.p);
     if(d<(mobile?3.4:2.7)&&d<limit){item=n;limit=d}
   }
 }
 return item
}
function inspect(p){
 if(intro<1||journey)return;
 const n=hit(p);if(!n){if(hover)clearTip();return}
 if(n.type==='mesh'){if(hover)clearTip();return}
 hover=n;pauseUntil=performance.now()+800;dirty=true;
 canvas.style.cursor='grab';bubble.hidden=false;
 bubble.textContent=n.type==='group'?n.name+' · '+n.notes.length+' 篇':n.type==='home'?n.name:n.g.name+'  /  '+n.name;
 bubble.style.left=clamp(p.x+12,6,W-bubble.offsetWidth-8)+'px';bubble.style.top=clamp(p.y-37,4,H-40)+'px'
}
function tap(n,p){
 const now=performance.now();
 if(previousTap&&now-previousTap.time<390&&dist(p,previousTap.p)<24&&previousTap.n&&['note','file'].includes(previousTap.n.type)){
   openNote(previousTap.n);previousTap=null;return
 }
 previousTap={n,p,time:now};
 if(n===coreObj){resetView();return}
 if(n?.type==='mesh'){chooseGroup(n.g);return}
 if(n?.type==='group'){chooseGroup(n);return}
 if(n){chooseNote(n);return}
 if(panelMode||selected||sector)back()
}
canvas.addEventListener('contextmenu',e=>e.preventDefault());
function setNeighbours(o){
 for(const v of bodies)v.force=0;
 if(o.type==='mesh'){
   for(const n of o.adj){n.force=.31;for(const v of n.adj)if(v!==o&&!v.force)v.force=.09}
 }else if(o===coreObj){
    groups.forEach(g=>g.force=.18+.046*cos(g.i*2.3));
 }else if(o.type==='group'){
    coreObj.force=.245;
    for(let g of groups)if(g!==o){
       const d=abs(g.i-o.i);
       g.force=d===1||d===6?.15:.039
    }
    for(let n of o.notes)n.force=-.04-.076*(n.j%8)/7;
 }else{
    for(const v of o.adj){
       v.force=v.g===o.g?.21+.085*sin(v.j*1.52):.094;
       for(const q of v.adj)if(q!==o&&q.g===o.g&&!q.force)q.force=.054
    }
    if(o.type==='file')o.parent.force=0;
 }
 o.force=0;
}
function relax(dt){
 const moving=drag?.moved&&drag.target,delta=moving?drag.delta:null;
 let changed=false;
 for(const o of bodies){
   if(o===moving)continue;
   for(const k of axes){
     const goal=delta?delta[k]*o.force:0,d=o.bend[k]-goal,v=o.velocity[k];
     if(abs(d)<.000025&&abs(v)<.00018){
       if(o.bend[k]!==goal)changed=true;
       o.bend[k]=goal;o.velocity[k]=0;continue
     }
     if(reduce){o.bend[k]=goal;o.velocity[k]=0;changed=true;continue}
     const omega=12+(o.i??o.j??1)%4*1.42,t=dt*.001,q=Math.exp(-omega*t),s=v+omega*d;
     o.bend[k]=goal+(d+s*t)*q;o.velocity[k]=(v-omega*s*t)*q;changed=true
   }
 }
 if(changed)dirty=true
}
function startPull(op){
 const n=op.target;previousTap=null;
 Object.assign(goal,cam);
 for(const k of axes){n.shift[k]+=n.bend[k];n.bend[k]=0;n.velocity[k]=0}
 op.before={...n.shift};op.start={...n.pos};op.delta=vec();op.grip={...n.p};op.depth=n.p.sz;
 if(n.type==='note'&&n.fixedPhase===null)n.fixedPhase=phase;
 setNeighbours(n);
}
function pull(op,p){
 const n=op.target,{ca,sa,cp,sp,cr,sr}=pose;
 const x=clamp(op.grip.x+p.x-op.p.x,8,W-8),y=clamp(op.grip.y+p.y-op.p.y,8,H-8);
 const dx=(x-op.grip.x)/(base.sx*op.depth),dy=(y-op.grip.y)/(base.sy*op.depth);
 const a=cr*dx+sr*dy,b=cr*dy-sr*dx;
 const delta={x:ca*a+sa*sp*b,y:cp*b,z:sa*a-ca*sp*b};
 const newLength=hypot(...axes.map(k=>op.start[k]+delta[k]));
 const cap=newLength>2?2/newLength:1;
 for(const k of axes){
   op.delta[k]=(op.start[k]+delta[k])*cap-op.start[k];
   n.shift[k]=op.before[k]+op.delta[k]
 }
 dirty=true
}
function endPull(abort=false){
 if(drag?.moved&&drag.target&&drag.before){
   if(abort)Object.assign(drag.target.shift,drag.before);
   previousTap=null;dirty=true;pauseUntil=performance.now()+2100;
   if(!abort)notify(drag.target.name+' 已移动')
 }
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
 pauseUntil=performance.now()+1400;dirty=true
}
canvas.addEventListener('pointermove',moveGesture);
function release(e){
 if(!pointers.has(e.pointerId))return;
 if(e.type==='pointerup'&&!drag?.pinch)moveGesture(e);
 const was=drag;
 endPull(e.type!=='pointerup');pointers.delete(e.pointerId);if(pointers.size===0)drag=null;
 canvas.style.cursor='grab';
 if(e.type==='pointerup'&&was&&!was.moved&&!was.pan)tap(was.target,local(e))
}
canvas.addEventListener('pointerup',release);canvas.addEventListener('pointercancel',release);
canvas.addEventListener('lostpointercapture',e=>{if(pointers.has(e.pointerId))stopGesture()});
canvas.addEventListener('pointerleave',()=>{if(!drag)clearTip()});
window.addEventListener('blur',()=>{if(drag)stopGesture()},{signal:listeners.signal});
canvas.addEventListener('wheel',e=>{if(drag?.target){e.preventDefault();e.stopImmediatePropagation()}},{passive:false,capture:true});
canvas.addEventListener('wheel',e=>{e.preventDefault();const p=local(e);zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-140,140)*.0019),p.x,p.y)},{passive:false});
let lastTime=0,frame=0;
function step(now){
 if(!root.isConnected||!session.alive())return;
 frame=requestAnimationFrame(step);
 if(!visible||document.hidden){lastTime=now;return}
 if(lastTime&&now-lastTime<(drag||journey||intro<1?14:31))return;
 const elapsedMs=lastTime?Math.min(600,now-lastTime):0,dt=Math.min(86,elapsedMs);lastTime=now;
 relax(dt);
 settleStyle(dt);
 if(journey){
   moveTrip(elapsedMs);
   paint();dirty=false;return
 }
 if(intro<1){
    elapsed+=elapsedMs*.001;intro=clamp(elapsed/INTRO_SECONDS,0,1);dirty=true;
    chromeAt(intro);
    phase+=dt*.001;
    if(play){velocity=ramp(.86,1,intro);travel+=dt*.001*tuning.motion*velocity}
 }else if(play&&!drag&&!sector&&now>pauseUntil&&!hover&&!panelMode&&results.hidden){
    velocity+=(1-velocity)*(1-Math.exp(-dt/470));
    const tick=dt*.001*tuning.motion*velocity;
    travel+=tick;phase+=tick;dirty=true
 }else{
    velocity=0
 }
 const speed=reduce?1:1-Math.exp(-dt/(drag?42:115));
 for(const key of Object.keys(goal)){
   const diff=goal[key]-cam[key];
   if(abs(diff)<.00009)cam[key]=goal[key];else {cam[key]+=diff*speed;dirty=true}
 }
 if(dirty){paint();dirty=false}
}
document.addEventListener("visibilitychange",()=>lastTime=0,{signal:listeners.signal});
let indexRefresh=0;session.dispose(()=>clearTimeout(indexRefresh));
session.updateLinks=(final=true)=>{if(!session.alive())return;if(final){clearTimeout(indexRefresh);indexRefresh=0;reindex();dirty=true}else if(!indexRefresh)indexRefresh=setTimeout(()=>session.updateLinks(true),650)};
session.dispose(()=>cancelAnimationFrame(frame));
const ro=new ResizeObserver(()=>{if(abs(map.clientWidth-W)>.6||abs(map.clientHeight-H)>.6)resize()});ro.observe(map);session.dispose(()=>ro.disconnect());
const io=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;dirty=true});io.observe(root);session.dispose(()=>io.disconnect());
resize();controls();chromeAt(intro);paint();
frame=requestAnimationFrame(step);
}