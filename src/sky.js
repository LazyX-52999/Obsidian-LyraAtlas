// Ribbon from the approved workspace. Never run the background while the main graph is visible.
function lyraSky(ribbon,options,signal){
const win=ribbon.ownerDocument.defaultView,hctx=ribbon.getContext('2d');
if(!hctx)return {sync(){}};
function rand(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}}
const tau=Math.PI*2,cos=Math.cos,sin=Math.sin,lerp=(a,b,t)=>a+(b-a)*t;
function fit(c,ct){
 let w=c.clientWidth,h=c.clientHeight,k=Math.min(win.devicePixelRatio||1,2,Math.sqrt(2700000/Math.max(1,w*h)));
 if(c.width!==Math.round(w*k)||c.height!==Math.round(h*k)){c.width=Math.round(w*k);c.height=Math.round(h*k)}
 ct.setTransform(k,0,0,k,0,0);ct.clearRect(0,0,w,h);return [w,h]
}
function point(ct,x,y,size,energy){
 ct.globalAlpha=energy;
 if(size>=1.16){
 const g=ct.createRadialGradient(x,y,0,x,y,7.3*size);
 g.addColorStop(0,"rgba(221,250,255,.92)");g.addColorStop(.13,"rgba(131,199,255,.56)");g.addColorStop(.38,"rgba(86,154,255,.18)");g.addColorStop(1,"rgba(83,138,243,0)");
 ct.fillStyle=g;ct.fillRect(x-size*7.3,y-size*7.3,size*14.6,size*14.6)
 }
 ct.fillStyle=size>1.32?"#f5ffff":"#b3d7ff";ct.beginPath();ct.arc(x,y,size,0,tau);ct.fill();ct.globalAlpha=1
}
function connect(items,max,near,ratio){
 const edges=[[],[],[],[]],used=new Set();
 items.forEach((a,i)=>{
 const d=items.map((b,k)=>[k,Math.hypot((a.x-b.x)*ratio,a.y-b.y,(a.z-b.z)*.6)]).filter(([k,d])=>d>0&&d<max).sort((a,b)=>a[1]-b[1]);
 d.slice(0,near).forEach(([k,s])=>{let id=Math.min(k,i)*items.length+Math.max(k,i);if(used.has(id))return;used.add(id);edges[Math.min(3,Math.floor(4*(1-s/max)))].push([i,k])})
 });
 return edges
}

const rng=rand(61729),noise=()=>rng()+rng()+rng()-1.5;
let ambient=0,prevAmbient=-1;
const particles=Array.from({length:160},()=>[rng(),rng(),rng(),rng()]);
const strands=[0,1,2].map(n=>{
 const verts=Array.from({length:n===0?450:n===1?300:215},(_,i)=>{
 const x=rng()*1.14-.07,y=noise(),z=noise();
 return {x,y:y*.118,z:z*.10,s:rng(),phase:rng()*tau}
 });
 const edges=connect(verts,.14,6,2.8);
 return {verts,edges,n}
});
function ambientFrame(){
 const [w,h]=fit(ribbon,hctx);if(!w||!h)return;
 const t=ambient*.19,ct=hctx;
 ct.globalCompositeOperation="lighter";
 particles.forEach(([x,y,z,f])=>point(ct,w*x+sin(t+f*5)*8,h*y+cos(t*.82+z*8)*10,z>.965?1.38:.24+.6*z,.28+f*.26+sin(f*tau+t)*.16));
 for(const {verts,edges,n} of strands){
 const a=ct.createLinearGradient(0,h*.3,w,h*.55);
 a.addColorStop(0,"#57f1ff");a.addColorStop(.27,"#4591ff");a.addColorStop(.57,n===0?"#64d7ff":"#6e90ff");a.addColorStop(.74,"#8a95ff");a.addColorStop(1,"#c79aff");
 function warp(x,d,z){
 const u=x+.016*cos(t*.8+5*x+n)+z*.25;
 const k=sin(u*12.6+t*.86+n*1.8),l=cos(u*8.22-t*.66+2*n);
 let y=n===0?.188+.064*k+.055*l:n===1?.764+.144*k-.065*l:.516-.13*k+.079*l;
 y+=d*(.8+.32*l)+z*.46*k;
 return {x:u*w,y:y*h}
 }
 const v=verts.map(o=>warp(o.x,o.y,o.z));
 ct.strokeStyle=a;
 for(let g=0;g<4;g++){
 ct.globalAlpha=(.09+.07*g)*[1,.84,.43][n];ct.beginPath();ct.lineWidth=.72;
 edges[g].forEach(([i,j])=>{ct.moveTo(v[i].x,v[i].y);ct.lineTo(v[j].x,v[j].y)});ct.stroke();
 }
 if(n!==2){
 for(let j=0;j<18;j++){
 ct.beginPath();ct.globalAlpha=.032+(j%8===0?.045:0);ct.lineWidth=j%8===0?1.1:.55;
 for(let i=-4;i<=104;i++){
 let p=warp(i*.01,(j-9)*.0045+.02*cos(i*.07+t+j*.15),.043*sin(j*.14+t));
 ct.lineTo(p.x,p.y)
 }ct.stroke();
 }
 }
 ct.globalAlpha=1;
 verts.forEach((o,i)=>{
 const a=(.68+.31*sin(t*2+o.phase))*[1,.87,.55][n];
 point(ct,v[i].x,v[i].y,o.s>.934?1.5+o.phase*.14:.37+o.s*.65,a)
 });
 for(let i=0;i<6;i++){
 const x=((i*.18+ambient*.017+n*.16)%1.12)-.06;
 const pos=warp(x,.015*sin(t+i),0);
 point(ct,pos.x,pos.y,1.9,n===0?.89:.5)
 }
 }
 ct.globalCompositeOperation="source-over";
}
let timer=0,frame=0,last=0;
const doc=ribbon.ownerDocument;
function stop(){win.clearTimeout(timer);win.cancelAnimationFrame(frame);frame=timer=last=0}
function active(){return !signal.aborted && ribbon.isConnected && !doc.hidden && !doc.body.classList.contains("lyra-graph") && options.intensity>0}
function tick(now){
 frame=0;
 if(!active()||!options.motion||doc.body.classList.contains('lyra-writing')){last=0;return}
 ambient+=last?Math.min(90,now-last)*options.speed/1000:0;
 last=now;ambientFrame();
 timer=win.setTimeout(()=>{frame=win.requestAnimationFrame(tick)},42)
}
function sync(){
 stop();if(!active())return;
 if(options.motion&&!doc.body.classList.contains('lyra-writing'))frame=win.requestAnimationFrame(tick);
 else ambientFrame();
}
const ro=new win.ResizeObserver(sync);
ro.observe(ribbon);
doc.addEventListener("visibilitychange",sync,{signal});
signal.addEventListener('abort',()=>{stop();ro.disconnect()},{once:true});
sync();return {sync};
}
