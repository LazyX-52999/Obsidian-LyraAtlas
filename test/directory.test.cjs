'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','src','directory.js'),'utf8');
const api=context=>vm.runInNewContext(source+'\n({lyraDirectoryIndex,lyraDirectorySearch,lyraRegisterDirectory})',context);
const note=name=>({path:name,extension:path.extname(name).slice(1),basename:path.basename(name,path.extname(name))});
const names=items=>Array.from(items,x=>x.path);

test('Directory groups descendants without duplicating notes or listing its source',()=>{
 const {lyraDirectoryIndex}=api({});
 const index=lyraDirectoryIndex([
   'HOME.md','入口.MD','附件.png','笔记/HOME.md','笔记/Java/Map.md','笔记/Java/Set.md','笔记/旧/Map.md'
 ].map(note),'HOME.md');
 assert.equal(index.root.count,5);
 assert.deepEqual(names(index.root.notes),['入口.MD']);
 assert.deepEqual(names(index.root.folders),['笔记']);
 assert.deepEqual(names(index.folders.get('笔记').notes),['笔记/HOME.md']);
 assert.equal(index.folders.get('笔记').count,4);
 assert.equal(index.folders.get('笔记/Java').count,2);
 assert.equal(index.notes.length,5);
});

test('Global directory search ranks exact filenames ahead of prefixes and path matches',()=>{
 const {lyraDirectoryIndex,lyraDirectorySearch}=api({});
 const files=['MAP/中文.md','HashMap.md','Mapper.md','笔记/Map.md','JS/Map.md','Unrelated.md'].map(note);
 const {notes}=lyraDirectoryIndex(files,'HOME.md');
 assert.deepEqual(names(lyraDirectorySearch(notes,' mAP ')),['笔记/Map.md','JS/Map.md','Mapper.md','HashMap.md','MAP/中文.md']);
 assert.deepEqual(names(lyraDirectorySearch(notes,'笔记/map.md')),['笔记/Map.md']);
 assert.deepEqual(names(lyraDirectorySearch(notes,'[')),[]);
});

test('A large home block pages the shared index, follows renames, and releases listeners',async()=>{
 const handlers=new Map(),jobs=new Map(),stops=[],opened=[];
 let render,unload,views=0;
 const all=['HOME.md','A/<tag>.md',...Array.from({length:10000},(_,i)=>'Note '+i+'.md')].map(note);
 const doc={defaultView:{AbortController,setTimeout(fn){jobs.set(fn,fn);return fn},clearTimeout:id=>jobs.delete(id)}};
 const element=()=>({
   ownerDocument:doc,children:[],dataset:{},listeners:{},
   append(el){this.children.push(el)},setAttribute(){},focus(){},scrollIntoView(){},
   closest(){return this},querySelector(){return this.children[0]},
   replaceChildren(){this.children=[]},remove(){this.removed=true},
   addEventListener(name,fn,{signal}){this.listeners[name]=fn;this.signal=signal},
   set innerHTML(value){assert.fail('Never render filenames as markup')}
 });
 doc.createElement=element;
 const vault={
   getAbstractFileByPath:p=>all.find(f=>f.path===p),
   on(name,fn){handlers.set(name,fn);return name},
   offref:name=>handlers.delete(name)
 };
 const catalog={graph(){views++;return all},recent:()=>all.slice(0,4)};
 const plugin={app:{vault},register:fn=>unload=fn,
   registerMarkdownCodeBlockProcessor(name,fn){assert.equal(name,'lyra-home');render=fn}};
 const {lyraRegisterDirectory}=api({
   lyraCatalog:v=>{assert.equal(v,vault);return catalog},
   lyraOpenFile:async(p,file)=>{assert.equal(p,plugin);opened.push(file)},
   require:()=>({MarkdownRenderChild:class{register(fn){stops.push(fn)}}}),
   LYRA_DIRECTORY_STYLE:'',setIcon(){}
 });
 const mount=()=>{
   const parent=element();
   render('',parent,{sourcePath:'HOME.md',addChild(){}});
   return parent.children[0];
 };
 lyraRegisterDirectory(plugin);
 const root=mount();
 const find=cls=>root.children.find(el=>el.className.split(' ').includes(cls));
 const input=find('lyd-field').children[1],list=find('lyd-list'),pager=find('lyd-pager');
 const click=target=>root.listeners.click({target});
 const search=query=>{input.value=query;input.listeners.compositionend()};
 const flush=()=>{for(const fn of jobs.values())fn();jobs.clear()};
 assert.equal(list.children.length,16);
 assert.equal(views,1);
 click(pager.children[2]);assert.equal(list.children[0].dataset.path,'Note 15.md');
 search('<tag>');
 assert.equal(list.children.length,1);
 assert.equal(list.children[0].dataset.path,'A/<tag>.md');
 click(list.children[0]);
 assert.equal(opened[0],all[1]);
 search('Note 90');assert.equal(list.children[0].dataset.path,'Note 90.md');
 assert.equal(views,1);
 handlers.get('modify')(all[2]);flush();assert.equal(views,1);
 search('<tag>');
 all[1].path='B/New.md';all[1].basename='New';
 handlers.get('rename')(all[1],'A/<tag>.md');
 handlers.get('create')(all[2]);flush();
 assert.equal(views,2);
 assert.equal(list.children[0].className,'lyd-empty');
 search('new');assert.equal(list.children[0].dataset.path,'B/New.md');
 all[1]=note('B/New.md');click(list.children[0]);
 assert.equal(opened.length,1);
 assert.equal(jobs.size,1);
 stops[0]();
 assert.ok(root.removed&&input.signal.aborted);
 assert.equal(handlers.size,0);
 assert.equal(jobs.size,0);
 const second=mount();
 unload();assert.ok(second.removed);assert.equal(handlers.size,0);
});
