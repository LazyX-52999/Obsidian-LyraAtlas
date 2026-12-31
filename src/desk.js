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
