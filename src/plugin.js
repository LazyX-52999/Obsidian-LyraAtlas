// Only plugin preferences are persisted, and only after an explicit user change.
const lyraColors={javaHeat:'#e8ebf4',algoHeat:'#b5c0d6',wordsHeat:'#c7c8d0',workoutHeat:'#ddcfc2',javaBar:'#d5dbe8',algoBar:'#acb6c9',weightLine:'#eaebf1',trendLine:'#bda78e'};
const lyraHeat=o=>[o.javaHeat,o.algoHeat,o.wordsHeat,o.workoutHeat];
const LYRA_DEFAULTS=()=>({...lyraColors,enabled:true,home:true,intensity:72,trans:22,ambient:false,alwaysLocal:false,sidePanel:true,showWeekNumbers:true,confirmDay:false,wordsPerDot:250,dim:true,motion:!matchMedia('(prefers-reduced-motion: reduce)').matches,speed:.6,accent:'#e2e6f1',size:16});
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
 toggle('motion','动态效果','控制背景流动、星光和下次打开图谱时的动画。');
 slide('speed','动效速度',.3,2,.1,' ×');
 toggle('ambient','工作台光影漂移','默认使用静态银灰轮廓。开启后仅移动背景，输入和滚动时暂停。');
 toggle('alwaysLocal','局部图谱持续运动','关闭后只在鼠标进入或拖动图谱时运动。可随时拖动节点。');
 toggle('dim','输入时减弱背景','降低背景亮度，让文字保持清晰。');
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
   let raw=null;
   try{raw=await this.loadData()}catch{new Notice('Lyra 设置未能读取，暂用默认值。')}
   if(this.dead)return;
   this.options=lyraPrefs(raw);this.writes=Promise.resolve();this.desk=null;
   this.addSettingTab(new LyraTab(this.app,this));
   this.addCommand({id:'preferences',name:'外观与动效设置',callback:()=>this.preferences()});
   this.addCommand({id:'inspector',name:'切换工作台信息栏',callback:()=>this.tool('inspector')});
   this.addCommand({id:'focus',name:'切换专注模式',callback:()=>this.tool('focus')});
   this.addCommand({id:'locate',name:'在三维图谱中定位当前笔记',callback:()=>this.show(false,this.app.workspace.getActiveFile())});
   this.dayCache=new Map();
   this.calendarCache=new Map();
   lyraAttachCatalog(this);
   this.addCommand({id:'calendar',name:'打开日历',callback:()=>this.showCalendar()});
   this.addCommand({id:'calendar-today',name:'在日历中定位今天',callback:()=>this.showCalendar(dayInShanghai())});
   this.addCommand({id:'calendar-week',name:'查看本周日记和周记',callback:()=>this.showCalendar(dayInShanghai(),true)});
   if(this.options.home&&!this.app.workspace.layoutReady)this.beginIntro();
   super.onload()
 }
 // The optional vault snippet paints the native progress view before
 // community plugins run. Match its animation phase on our non-interactive
 // layer so it survives the removal of that view at layout-ready.
 beginIntro(){
   const doc=this.app.workspace.containerEl?.ownerDocument||document;
   if(!doc.body)return;
   const win=doc.defaultView,layer=doc.createElement('div');
   layer.className='lyra-dawn';layer.setAttribute('aria-hidden','true');
   layer.style.cssText='pointer-events:none;position:fixed;inset:0;z-index:var(--layer-popover,30);overflow:hidden;isolation:isolate;background:#030304';
   const progress=doc.querySelector('body > .progress-bar-container');
   const drift=progress?.getAnimations?.({subtree:true}).find(a=>a.animationName==='lyra-early-drift');
   const offset=drift?.currentTime;
   if(Number.isFinite(offset))layer.style.setProperty('--lyra-phase-delay',-offset+'ms');
   if(!this.options.motion)layer.classList.add('lyra-still');
   doc.body.append(layer);this.dawn=layer;
   if(win.getComputedStyle(layer).getPropertyValue('--lyra-early-phase').trim()!=='silver'){
     // A single static CSS backdrop is sufficient without the optional snippet.
     layer.style.background='radial-gradient(ellipse 65% 45% at 22% 0%,#585a65 0%,#191a20 48%,transparent 80%),radial-gradient(ellipse 65% 46% at 85% 105%,#41424b,transparent 88%),#030304';
   }
   this.dawnTimer=win.setTimeout(()=>this.endIntro(),12000)
 }
 endIntro(fade=false){
   const layer=this.dawn;if(!layer)return;
   const win=layer.ownerDocument.defaultView;
   if(fade&&this.session?.alive()&&this.options.motion&&!this.dead){
     // Wait for a rendered frame. A delayed host loader stays in front
     // until it has finished, including its cancel and recovery controls.
     const reveal=()=>{
       if(this.dawn!==layer)return;
       if(!this.session?.alive()||this.dead){this.endIntro();return}
       if(layer.ownerDocument.querySelector('body > .progress-bar-container')?.offsetWidth){
         this.dawnFrame=win.requestAnimationFrame(reveal);return
       }
       const fadeOut=layer.animate([{opacity:1},{opacity:0}],{duration:1150,easing:'cubic-bezier(.44,0,.3,1)',fill:'forwards'});
       fadeOut.onfinish=()=>{if(this.dawn===layer)this.endIntro()}
     };
     this.dawnFrame=win.requestAnimationFrame(()=>{this.dawnFrame=win.requestAnimationFrame(reveal)});
     return;
   }
   win.clearTimeout(this.dawnTimer);win.cancelAnimationFrame(this.dawnFrame);
   this.dawn=null;this.dawnFrame=0;layer.remove()
 }
 ready(){
   this.layoutReady=true;
   this.app.workspace.containerEl.ownerDocument.body.classList.add('lyra-ready');
   if(!this.trackerNote)this.trackerNote=lyraTrackerNote(this);
   const startHome=this.options.home&&!this.everShown;
   if(this.options.enabled)this.mount(startHome);
   if(startHome)this.show(true).finally(()=>this.endIntro(true));
   else this.endIntro()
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
   const saved={...this.options};
   this.writes=this.writes.then(()=>this.saveData(saved)).catch(()=>new Notice('Lyra 设置未能保存。'))
 }
 onunload(){
   this.app.workspace.containerEl.ownerDocument.body.classList.remove('lyra-ready');
   this.calendarConfirm?.close();this.calendarModal?.close();this.calendarCache?.clear();
   this.endIntro();this.trackerNote?.destroy();this.dayCache?.clear();this.quick?.close();super.onunload();this.desk?.destroy();this.desk=null;this.layoutReady=false
 }
}
module.exports=Lyra;
