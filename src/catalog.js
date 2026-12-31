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
