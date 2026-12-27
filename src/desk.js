// Everything here is a sibling of Obsidian's existing workspace. Never move a leaf
// or rewrite its state. CSS classes are removed on unload or when styling is off.
const {Menu:LyraMenu}=require('obsidian');
class LyraDesk {
 constructor(plugin){
   this.plugin=plugin;this.o=plugin.options;this.app=plugin.app;this.ws=this.app.workspace;
   this.doc=this.ws.containerEl?.ownerDocument||document;this.win=this.doc.defaultView;
   this.body=this.doc.body;this.abort=new this.win.AbortController();this.signal=this.abort.signal;
   this.nodes=[];this.events=[];this.buttons={};this.parked=new Set();
   this.left='';this.right=false;this.focus=false;this.pane='track';this.expanded=false;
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
 mount(){
   const {doc,win,ws,signal,body}=this;
   const main=doc.querySelector('.horizontal-main-container'),container=main?.parentElement;
   if(!main||!container||!main.querySelector('.workspace'))throw Error('Native workspace missing');
   this.main=main;
   this.style=this.add(doc.head,'style','lyra-css');this.style.textContent=LYRA_CSS;
   this.sky=this.add(main,'canvas','lyra-sky',main.firstChild);this.sky.setAttribute('aria-hidden','true');
   const head=this.head=this.add(container,'header','lyra-head',main);
   const logo=this.button(head,'brand','Lyra · 知识图谱');logo.innerHTML=LYRA_MARK;
   this.button(head,'graph','知识图谱','orbit','图谱');
   this.button(head,'desk','工作台','panels-top-left','工作台');
   const spacer=doc.createElement('div');spacer.className='lyra-space';head.append(spacer);
   const cmd=this.button(head,'command','打开命令面板','terminal','命令面板');
   let key;try{key=this.app.hotkeyManager?.printHotkeyForCommand?.('command-palette:open')}catch{}
   if(key&&key.length<23){const kbd=doc.createElement('kbd');kbd.textContent=key;cmd.append(kbd)}
   this.button(head,'focus','切换专注模式','scan','专注');
   const clock=this.clock=doc.createElement('time');head.append(clock);
   const now=()=>{clock.textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'})};
   now();this.clockTimer=win.setInterval(now,1000);
   const rail=this.rail=this.add(main,'nav','lyra-rail',this.sky.nextSibling);
   rail.setAttribute('aria-label','Lyra 工作台工具');
   for(const item of [['files','文件列表','folder-closed'],['search','搜索笔记','search'],['command','命令面板','square-terminal'],['local','局部图谱','waypoints'],null,['track','活动追踪','chart-no-axes-combined'],['calendar','日历','calendar-days'],['chat','Copilot','bot'],null,['preferences','外观与动效','sliders-horizontal'],['more','其他标签页与工具','ellipsis']]){
     if(item)this.button(rail,...item);else rail.append(doc.createElement('hr'))
   }
   const aside=this.aside=this.add(main,'aside','lyra-context');aside.setAttribute('aria-label','关联与学习追踪');
   this.apply();
   this.canvas=lyraSky(this.sky,this.o,signal);
   this.context=mountLyraContext({app:this.app,doc,el:aside,plugin:this.plugin,signal,
     openFile:file=>this.openFile(file),openDay:day=>this.plugin.openDay(day,file=>this.openFile(file)),
     openGraph:file=>this.plugin.show(false,file),
     openNative:type=>this.openNative(type),settings:this.o,setIcon});
   const on=(event,callback)=>this.events.push(ws.on(event,callback));
   on('active-leaf-change',leaf=>this.active(leaf));
   on('file-open',file=>{
     if(this.plugin.session&&!this.plugin.session.busy&&file&&this.lastFile!==file)this.plugin.hide();
     this.lastFile=file;this.update()
   });
   this.lastFile=ws.getActiveFile();this.recent=ws.getMostRecentLeaf?.(ws.rootSplit);
   this.collapsed=[ws.leftSplit?.collapsed,ws.rightSplit?.collapsed];
   on('layout-change',()=>{
     const c=[ws.leftSplit?.collapsed,ws.rightSplit?.collapsed];
     if(this.collapsed[0]!==c[0])this.left=c[0]?'':(this.left||'native');
     if(this.collapsed[1]!==c[1])this.right=!c[1];
     this.collapsed=c;this.update()
   });
   doc.addEventListener('input',e=>{if(e.target.closest?.('.mod-root .cm-editor,.mod-root .inline-title'))this.writing()},{capture:true,signal});
   doc.addEventListener('beforeinput',e=>{if(e.target.closest?.('.mod-root .cm-editor,.mod-root .inline-title'))this.writing()},{capture:true,signal});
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
 writing(){
   if(this.plugin.session||!this.o.dim||this.signal.aborted)return;
   this.win.clearTimeout(this.pause);
   if(!this.body.classList.contains('lyra-writing')){
     this.body.classList.add('lyra-writing');this.canvas.sync()
   }
   this.pause=this.win.setTimeout(()=>{this.body.classList.remove('lyra-writing');this.canvas.sync()},1700)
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
   if(!o.dim)this.body.classList.remove('lyra-writing');
   this.vars={'--lyra-accent':o.accent,'--lyra-font':o.size+'px','--lyra-opacity':o.intensity/100,'--lyra-glass':1-o.trans/100};
   for(const [k,v] of Object.entries(this.vars))this.body.style.setProperty(k,String(v));
   this.canvas?.sync();this.sync()
 }
 scene(on){this.body.classList.toggle('lyra-graph',on);this.canvas?.sync();this.sync()}
 // Show only the active tab group, even inside a nested horizontal/vertical
 // split. Keep each native group attached so implicit switching and plugin
 // unloading restore all pinned tabs, handles and original proportions.
 selectGroup(root,active){
   if(!root)return;
   const next=new Set();
   let split=root;
   while(split.matches('.workspace-split')){
     const branches=[...split.children].filter(n=>n.matches('.workspace-tabs,.workspace-split'));
     if(!branches.length)break;
     const chosen=branches.find(n=>active&&n.contains(active))||branches[0];
     for(const item of branches)if(item!==chosen)next.add(item);
     split=chosen;
   }
   for(const node of this.parked)if(!next.has(node))node.classList.remove('lyra-shelf');
   for(const node of next)node.classList.add('lyra-shelf');
   this.parked=next;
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
   // Run each original ribbon action through its existing click handler.
   // This also preserves actions whose plugin does not register a command.
   let first=true;
   for(const el of this.main.querySelectorAll('.workspace-ribbon.mod-left .side-dock-ribbon-action')){
     const name=el.getAttribute('aria-label')||el.title;
     if(!name||el.hidden||el.classList.contains('is-hidden'))continue;
     if(first){menu.addSeparator();first=false}
     add(name,'square-arrow-out-up-right',()=>el.click())
   }
   const box=button.getBoundingClientRect();
   menu.showAtPosition({x:box.right+8,y:box.top});
 }
 sync(){
   if(this.signal.aborted)return;
   const {ws,doc,body,win}=this,graph=!!this.plugin.session;
   const root=doc.querySelector('.workspace-split.mod-root');
   const active=ws.activeLeaf?.containerEl;
   this.selectGroup(root,active&&root?.contains(active)?active:this.recent?.containerEl);
   const left=!this.focus&&!!this.left,right=!this.focus&&this.right;
   const narrow=win.innerWidth<810;
   const hasAside=!this.focus&&!right&&(!narrow||this.expanded);
   for(const [k,v] of Object.entries({'left':left,'right':right,'focus':this.focus,'overlay':narrow&&hasAside})){
     body.classList.toggle('lyra-'+k,!!v)
   }
   this.aside.hidden=!hasAside||graph;
   this.rail.hidden=this.focus;
   for(const [k,on] of Object.entries({graph,desk:!graph,focus:!graph&&this.focus,files:left&&this.left==='file-explorer',search:left&&this.left==='search',chat:right,local:hasAside&&this.pane==='local',track:hasAside&&this.pane==='track',calendar:hasAside&&this.pane==='calendar'})){
     for(const b of this.buttons[k])b.setAttribute('aria-pressed',String(!!on))
   }
   this.buttons.focus[0].querySelector('.lyra-label').textContent=this.focus&&!graph?'退出专注':'专注';
   if(!this.aside.hidden)this.context?.refresh(ws.getActiveFile())
 }
 async openFile(file){
   if(!file||this.app.vault.getAbstractFileByPath(file.path)!==file)return;
   try{if(this.win.innerWidth<810)this.expanded=false;
     const leaf=this.ws.getLeaf('tab');await leaf.openFile(file,{active:true});this.update()
   }catch{new Notice('无法打开这篇笔记。')}
 }
 async openNative(type){
   const leaf=this.ws.getLeavesOfType(type)[0];
   if(!leaf){new Notice('请先在 Obsidian 中打开'+({'calendar':'日历','copilot-chat-view':' Copilot ','search':'搜索','file-explorer':'文件列表'}[type]||'对应')+'窗格。');return}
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
   if(key==='graph'||key==='brand'){if(!this.plugin.session)this.plugin.show(false);return}
   this.plugin.hide();
   switch(key){
    case 'desk':this.focus=false;break;
    case 'preferences':this.plugin.preferences();return;
    case 'command':this.command('command-palette:open');return;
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
      this.expanded=!(this.expanded&&this.pane===key);this.pane=key;
      this.right=false;this.left='';this.focus=false;
      this.sync();this.context.select(key);return;
   }
   this.sync()
 }
 destroy(){
   if(this.signal.aborted)return;
   this.abort.abort();this.win.clearInterval(this.clockTimer);this.win.clearTimeout(this.pause);this.win.cancelAnimationFrame(this.scheduled);
   for(const ref of this.events)this.ws.offref(ref);
   try{this.context?.destroy()}catch(e){console.warn('[Lyra]',e)}
   this.menu?.hide();
   for(const node of this.parked)node.classList.remove('lyra-shelf');
   this.parked.clear();
   for(const n of this.nodes)n.remove();
   for(const k of Object.keys(this.vars||{}))this.body.style.removeProperty(k);
   for(const k of ['on','motion','focus','left','right','overlay','graph','writing'])this.body.classList.remove('lyra-'+k)
 }
}
