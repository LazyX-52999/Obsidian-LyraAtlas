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
