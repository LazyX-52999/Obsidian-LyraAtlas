// Only plugin preferences are persisted, and only after an explicit user change.
const LYRA_DEFAULTS=()=>({enabled:true,home:true,compact:true,intensity:82,trans:39,dim:true,motion:!matchMedia('(prefers-reduced-motion: reduce)').matches,speed:.6,accent:'#71e7ff',size:16});
function lyraPrefs(data){
 const o=LYRA_DEFAULTS();
 for(const k of Object.keys(o))if(typeof o[k]==='boolean'&&typeof data?.[k]==='boolean')o[k]=data[k];
 for(const [key,min,max] of [['intensity',0,100],['trans',0,85],['speed',.3,2],['size',12,26]]){
   if(Number.isFinite(data?.[key]))o[key]=Math.max(min,Math.min(max,data[key]));
 }
 if(/^#[a-fA-F0-9]{6}$/.test(data?.accent))o.accent=data.accent;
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
 toggle('compact','简洁布局','默认收起侧栏和下方的 Tracker 分屏。工具栏可随时切换多窗格。');
 slide('intensity','星网亮度',0,100,1,'%');
 slide('trans','面板透明度',0,85,1,'%');
 slide('size','笔记字号',12,26,1,' px');
 new Setting(container).setName('强调色').addColorPicker(c=>c.setValue(values.accent).onChange(v=>plugin.change('accent',v)));
 toggle('motion','动态效果','控制背景流动、星光和下次打开图谱时的动画。');
 slide('speed','星网速度',.3,2,.1,' ×');
 toggle('dim','输入时减弱星网','书写期间暂停背景，停笔后自动恢复。');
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
   this.addCommand({id:'focus',name:'切换专注模式',callback:()=>this.tool('focus')});
   this.addCommand({id:'panes',name:'切换简洁与原有多窗格布局',callback:()=>this.tool('panes')});
   this.addCommand({id:'locate',name:'在三维图谱中定位当前笔记',callback:()=>this.show(false,this.app.workspace.getActiveFile())});
   super.onload()
 }
 ready(){
   this.layoutReady=true;
   if(this.options.enabled)this.mount();
   if(this.options.home&&!this.everShown)this.show(true)
 }
 mount(){
   if(this.dead||!this.layoutReady||this.desk)return;
   const desk=new LyraDesk(this);
   try{desk.mount();this.desk=desk}
   catch(err){desk.destroy();console.error('[Lyra] Workbench',err);new Notice('Lyra 工作台未能加载，已保留原有界面。')}
 }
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
     if(this.desk){if(!key||key==='compact')this.desk.compact=this.options.compact;this.desk.apply()}
   }
   const saved={...this.options};
   this.writes=this.writes.then(()=>this.saveData(saved)).catch(()=>new Notice('Lyra 设置未能保存。'))
 }
 onunload(){
   this.quick?.close();super.onunload();this.desk?.destroy();this.desk=null;this.layoutReady=false
 }
}
module.exports=Lyra;
