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
 menu.addItem(item=>item.setTitle('在新标签页打开').setIcon('file-text').onClick(onOpen));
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
     await plugin.app.workspace.getLeaf('tab').openFile(file,{active:true});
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
