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
