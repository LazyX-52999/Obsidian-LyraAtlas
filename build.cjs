'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'src',f),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd();
const out=__dirname;
const style=['shell.css','typography.css','context.css','panes.css'].map(read).join('\n');
const code=[read('graph.js').replace('/*GRAPH_TEMPLATE*/',()=>JSON.stringify(read('home.html'))),
 read('tracker.js').replace('$TRACKER_CSS$',()=>JSON.stringify(read('tracker.css'))),
 'const LYRA_MARK='+JSON.stringify(read('logo.svg'))+';',
 'const LYRA_DIRECTORY_STYLE='+JSON.stringify(read('directory.css'))+';',
 'const LYRA_CALENDAR_STYLE='+JSON.stringify(read('calendar.css'))+';',
 'const LYRA_CSS='+JSON.stringify(style)+';',
 ...['catalog.js','navigation.js','directory.js','daily.js','calendar.js','today.js','activity.js','sky.js','neighbors.js','context.js','ribbon.js','desk.js','plugin.js'].map(read)].join('\n');
new vm.Script(code);
if((code.match(/\bvault\.create\(/g)||[]).length!==1||!code.includes('await vault.create(target,text)'))throw Error('Unexpected daily note write');
const checked=code.replace('await vault.process(file, source => {','/* checked task write */').replace('editor.replaceRange(', '/* checked task edit */');
if(/\beditor\.replaceRange|\bvault\.(?:modify|rename|trash|delete|process)\b|\.adapter\.|\bfetch\(|XMLHttpRequest|window\.openai|\.setLayout\(|\.setViewState\(|\.detachLeaf\(|\.setGroup\(/.test(checked))throw Error('Unexpected data or workspace writer');
if(/\bNEXUS\b|\bLYRA\b|模拟|示例库/.test(code))throw Error('Stale preview or name');

fs.writeFileSync(path.join(out,'main.js'),code+'\n');
const meta={id:'lazyx-nexus',name:'Lyra Atlas',version:'2.5.2',minAppVersion:'1.8.7',description:'Explore notes in an interactive 3D graph, open daily notes from a calendar, and track a year of activity in a focused desktop workspace.',author:'LazyX',isDesktopOnly:true};
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(meta,null,2)+'\n');
console.log('Built',meta.name,meta.version,code.length);
