'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const src=path.join(__dirname,'..','src');
const read=file=>fs.readFileSync(path.join(src,file),'utf8');
const styles=new Map(fs.readdirSync(src).filter(file=>file.endsWith('.css')).map(file=>[file,read(file)]));
const home=read('home.html');
styles.set('home.html',Array.from(home.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi),m=>m[1]).join('\n'));

test('Desktop, calendar, Tracker and shadow styles avoid priority overrides and path clipping',()=>{
  assert.ok(styles.get('home.html').length>0);
  for(const [file,css] of styles){
    const declarations=css.replace(/\/\*[\s\S]*?\*\//g,'');
    assert.doesNotMatch(declarations,/!\s*important\b|\bclip-path\s*:/i,file);
  }
});

test('Calendar and graph labels remain available to assistive technology without pointer hit areas',()=>{
  assert.match(home,/class="screenReader" aria-live="polite"/);
  for(const file of ['calendar.css','context.css','home.html']){
    const rule=styles.get(file).match(/\.(?:lyc-sr|screenReader)\s*\{([^}]*)\}/)?.[1];
    assert.ok(rule,file);
    assert.doesNotMatch(rule,/display\s*:\s*none|visibility\s*:\s*hidden/i,file);
    assert.match(rule,/pointer-events\s*:\s*none/,file);
    assert.match(rule,/position\s*:\s*absolute/,file);
    assert.match(rule,/opacity\s*:\s*0(?:[;\s]|$)/,file);
  }
});

test('The selected split overrides zero native flex dimensions in both orientations',()=>{
  const css=styles.get('shell.css');
  const rule=css.match(/\.lyra-single>[^{}]+:not\(\.lyra-shelf\)\{([^}]*)\}/)?.[1];
  assert.ok(rule);
  for(const dimension of ['width','height'])assert.ok(rule.includes(';'+dimension+':100%'));
});
