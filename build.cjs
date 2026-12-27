'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'src',f),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd();
const out=__dirname;
const style=['shell.css','typography.css','context.css','panes.css'].map(read).join('\n');
const code=[read('graph.js').replace('/*GRAPH_TEMPLATE*/',()=>JSON.stringify(read('home.html'))),
 'const LYRA_MARK='+JSON.stringify(read('logo.svg'))+';',
 'const LYRA_CSS='+JSON.stringify(style)+';',
 ...['sky.js','context.js','desk.js','plugin.js'].map(read)].join('\n');
new vm.Script(code);
if(/\.vault\.(?:modify|create|rename|trash|delete|process)\b|\.adapter\.|\bfetch\(|XMLHttpRequest|window\.openai|\.setLayout\(|\.setViewState\(|\.detachLeaf\(|\.setGroup\(/.test(code))throw Error('Unexpected data or workspace writer');
if(/\bNEXUS\b|\bLYRA\b|模拟|示例库/.test(code))throw Error('Stale preview or name');
fs.writeFileSync(path.join(out,'main.js'),code+'\n');
const meta={id:'lazyx-nexus',name:'Lyra',version:'2.0.1',minAppVersion:'1.8.7',description:'三维知识图谱、沉浸工作台、局部关联与学习追踪。保留原生编辑器和快捷键。',author:'LazyX',isDesktopOnly:true};
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(meta,null,2)+'\n');
console.log('Built',meta.name,meta.version,code.length);
