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
