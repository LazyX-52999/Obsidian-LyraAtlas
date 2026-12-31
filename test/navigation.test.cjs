'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','src','navigation.js'),'utf8');
const open=vm.runInNewContext(source+'\nlyraOpenFile');

function setup(){
 const files=new Map(),tabs=[],calls=[],main={};
 const note=path=>{
   const file={path,extension:path.split('.').pop()};
   files.set(path,file);
   return file;
 };
 function tab(file,type='markdown',doc=main){
   const leaf={
     containerEl:{ownerDocument:doc,isConnected:true,closest:()=>null},
     parent:{},
     view:{file,getViewType:()=>type},
     openFile:async()=>assert.fail('An existing tab must never be reopened')
   };
   tabs.push(leaf);
   return leaf;
 }
 const workspace={
   containerEl:{ownerDocument:main},leftSplit:{},rightSplit:{},
   iterateAllLeaves:fn=>tabs.forEach(fn),
   getMostRecentLeaf:()=>workspace.recent,
   getLeaf:mode=>{
     assert.equal(mode,'tab');
     calls.push('new');
     const leaf=tab(null);
     leaf.openFile=async(file,options)=>{
       assert.equal(options.active,true);
       calls.push(file.path);
       if(workspace.fail)throw Error('Open failed');
       leaf.view.file=file;
     };
     return leaf;
   },
   revealLeaf:async leaf=>{calls.push('reveal');leaf.isDeferred=false;leaf.containerEl.isConnected=true},
   setActiveLeaf:(leaf,options)=>{
     assert.equal(options.focus,true);
     assert.equal(leaf.isDeferred,false);
     workspace.activeLeaf=leaf;
     calls.push('focus');
   }
 };
 const plugin={app:{workspace,vault:{getAbstractFileByPath:p=>files.get(p)}}};
 return {plugin,note,tab,workspace,calls,files};
}

test('Same-named notes in different folders, linked panes, side docks and popovers are not document matches',async()=>{
 const {plugin,note,tab,workspace,calls}=setup();
 const file=note('Journal/2026-12-31.md');
 workspace.activeLeaf=tab(note('Archive/2026-12-31.md'));
 for(const view of ['backlink','outgoing-link','localgraph','outline','search'])tab(file,view);
 tab(file).getRoot=()=>workspace.leftSplit;
 tab(file).getRoot=()=>workspace.rightSplit;
 tab(file).containerEl.closest=selector=>selector.includes('.hover-popover');
 const first=await open(plugin,file);
 assert.deepEqual(calls,['new',file.path]);
 assert.equal(await open(plugin,file),first);
 assert.deepEqual(calls,['new',file.path,'reveal','focus']);
});

test('An active or most recently used tab wins without closing duplicates or resetting a pinned editor',async()=>{
 const {plugin,note,tab,workspace,calls}=setup();
 const file=note('Home.md');
 const first=tab(file),second=tab(file);
 first.pinned=true;
 first.view.scroll=108;
 first.view.cursor={line:24,ch:8};
 workspace.activeLeaf=first;
 workspace.recent=second;
 assert.equal(await open(plugin,file),first);
 assert.equal(first.pinned,true);
 assert.equal(first.view.scroll,108);
 assert.deepEqual(first.view.cursor,{line:24,ch:8});
 workspace.activeLeaf=tab(note('Elsewhere.md'));
 assert.equal(await open(plugin,file),second);
 assert.deepEqual(calls,['reveal','focus','reveal','focus']);
});

test('Deferred notes in hidden groups are resolved by saved state, including pinned tabs',async()=>{
 const {plugin,note,tab,workspace,calls}=setup();
 const file=note('Journal/2027-01-01.md');
 const leaf=tab(null,'deferred');
 leaf.isDeferred=true;
 leaf.containerEl.isConnected=false;
 leaf.containerEl.closest=selector=>selector.includes('.lyra-shelf');
 leaf.getViewState=()=>({type:'markdown',state:{file:file.path},pinned:true});
 tab(null,'deferred').getViewState=()=>({type:'backlink',state:{file:file.path}});
 assert.equal(await open(plugin,file),leaf);
 assert.equal(workspace.activeLeaf,leaf);
 assert.deepEqual(calls,['reveal','focus']);
});

test('A document in a floating window is activated in place',async()=>{
 const {plugin,note,tab,calls}=setup();
 const file=note('Slides.pdf');
 const doc={defaultView:{focus:()=>calls.push('popout')}};
 const leaf=tab(file,'pdf',doc);
 assert.equal(await open(plugin,file),leaf);
 assert.deepEqual(calls,['reveal','popout','focus']);
});

test('Concurrent requests coalesce by path and a failed request can be retried',async()=>{
 const {plugin,note,calls,workspace}=setup();
 const a=note('A/Index.md'),b=note('B/Index.md');
 const [first,again,other]=await Promise.all([open(plugin,a),open(plugin,a),open(plugin,b)]);
 assert.equal(first,again);
 assert.notEqual(first,other);
 assert.deepEqual(calls,['new',a.path,'new',b.path]);
 const c=note('Retry.md');
 workspace.fail=true;
 await assert.rejects(open(plugin,c),/Open failed/);
 workspace.fail=false;
 assert.equal((await open(plugin,c)).view.file,c);
 assert.equal(plugin.pendingFiles.size,0);
});

test('A stale file or unloaded plugin never takes focus after navigation starts',async()=>{
 const {plugin,note,tab,calls,files,workspace}=setup();
 const file=note('Moved.md');
 const pending=open(plugin,file);
 files.delete(file.path);
 await pending;
 assert.deepEqual(calls,[]);
 const target=note('Open.md');
 tab(target);
 workspace.revealLeaf=async()=>{plugin.dead=true};
 await open(plugin,target);
 await open(plugin,target);
 assert.deepEqual(calls,[]);
 assert.equal(plugin.pendingFiles.size,0);
});
