'use strict';
// Reconstructed from the 1.0.0 bundle. Preserve its original final byte.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'src',f),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd();
const code=read('graph.js').replace('/*GRAPH_TEMPLATE*/',()=>JSON.stringify(read('home.html')));
new vm.Script(code);
const meta={"id":"lazyx-nexus","name":"NEXUS","version":"1.0.0","minAppVersion":"1.8.7","description":"三维知识图谱首页、渐进定位与 Tracker 概览。仅在本机读取仓库。","author":"LazyX","isDesktopOnly":true};
fs.writeFileSync(path.join(__dirname,'main.js'),code);
fs.writeFileSync(path.join(__dirname,'manifest.json'),JSON.stringify(meta,null,2)+'\n');
console.log('Built',meta.name,meta.version,code.length);
