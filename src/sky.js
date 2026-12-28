// Ribbon from the approved workspace. Never run the background while the main graph is visible.
function lyraSky(ribbon,options,signal){
const win=ribbon.ownerDocument.defaultView,hctx=ribbon.getContext('2d');
if(!hctx)return {sync(){}};
function rand(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}}
const tau=Math.PI*2,cos=Math.cos,sin=Math.sin,lerp=(a,b,t)=>a+(b-a)*t;
function fit(c,ct){
 let w=c.clientWidth,h=c.clientHeight,k=Math.min(win.devicePixelRatio||1,1.5,Math.sqrt(1550000/Math.max(1,w*h)));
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
 // Only neighbors in a narrow x interval can form an edge. Keep this
 // window sorted once, without constructing a distance matrix for each point.
 const order=items.map((_,i)=>i).sort((i,j)=>items[i].x-items[j].x);
 const span=max/ratio;
 let start=0;
 order.forEach(i=>{
   const a=items[i],d=[];
   while(items[order[start]].x<a.x-span)start++;
   for(let j=start;j<order.length;j++){
     const k=order[j],b=items[k];
     if(b.x>a.x+span)break;
     if(k===i)continue;
     const sq=((a.x-b.x)*ratio)**2+(a.y-b.y)**2+((a.z-b.z)*.6)**2;
     if(sq<max*max)d.push([k,sq])
   }
   d.sort((a,b)=>a[1]-b[1]);
   for(let j=0;j<Math.min(near,d.length);j++){
     const [k,sq]=d[j],id=Math.min(k,i)*items.length+Math.max(k,i);
     if(used.has(id))continue;
     used.add(id);
     edges[Math.min(3,Math.floor(4*(1-Math.sqrt(sq)/max)))].push([i,k])
   }
 });
 return edges
}

const rng=rand(61729),noise=()=>rng()+rng()+rng()-1.5;
let ambient=0;
const particles=Array.from({length:160},()=>[rng(),rng(),rng(),rng()]);
const strands=[0,1,2].map(n=>{
 const verts=Array.from({length:n===0?350:n===1?235:165},()=>{
 const x=rng()*1.14-.07,y=noise(),z=noise();
 return {x,y:y*.118,z:z*.10,s:rng(),phase:rng()*tau}
 });
 const edges=connect(verts,.14,5,2.8);
 return {verts,edges,n,v:verts.map(()=>({x:0,y:0}))}
});
function ambientFrame(){
 const [w,h]=fit(ribbon,hctx);if(!w||!h)return;
 const t=ambient*.19,ct=hctx;
 ct.globalCompositeOperation="lighter";
 particles.forEach(([x,y,z,f])=>point(ct,w*x+sin(t+f*5)*8,h*y+cos(t*.82+z*8)*10,z>.965?1.38:.24+.6*z,.28+f*.26+sin(f*tau+t)*.16));
 for(const {verts,edges,n,v} of strands){
 const a=ct.createLinearGradient(0,h*.3,w,h*.55);
 a.addColorStop(0,"#57f1ff");a.addColorStop(.27,"#4591ff");a.addColorStop(.57,n===0?"#64d7ff":"#6e90ff");a.addColorStop(.74,"#8a95ff");a.addColorStop(1,"#c79aff");
 function warp(x,d,z,out){
 const u=x+.016*cos(t*.8+5*x+n)+z*.25;
 const k=sin(u*12.6+t*.86+n*1.8),l=cos(u*8.22-t*.66+2*n);
 let y=n===0?.188+.064*k+.055*l:n===1?.764+.144*k-.065*l:.516-.13*k+.079*l;
 y+=d*(.8+.32*l)+z*.46*k;
 out.x=u*w;out.y=y*h;
 return out
 }
 verts.forEach((o,i)=>warp(o.x,o.y,o.z,v[i]));
 const buffer={x:0,y:0};
 ct.strokeStyle=a;
 for(let g=0;g<4;g++){
 ct.globalAlpha=(.09+.07*g)*[1,.84,.43][n];ct.beginPath();ct.lineWidth=.72;
 edges[g].forEach(([i,j])=>{ct.moveTo(v[i].x,v[i].y);ct.lineTo(v[j].x,v[j].y)});ct.stroke();
 }
 if(n!==2){
 for(let j=0;j<13;j++){
 ct.beginPath();ct.globalAlpha=.032+(j%8===0?.045:0);ct.lineWidth=j%8===0?1.1:.55;
 for(let i=-4;i<=104;i++){
 let p=warp(i*.01,(j-6)*.006+.02*cos(i*.07+t+j*.15),.043*sin(j*.14+t),buffer);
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
 const pos=warp(x,.015*sin(t+i),0,buffer);
 point(ct,pos.x,pos.y,1.9,n===0?.89:.5)
 }
 }
 ct.globalCompositeOperation="source-over";
}
let timer=0,frame=0,last=0,painted=false;
const doc=ribbon.ownerDocument;
function stop(){win.clearTimeout(timer);win.cancelAnimationFrame(frame);frame=timer=last=0}
function active(){return !signal.aborted && ribbon.isConnected && !doc.hidden && !doc.body.classList.contains("lyra-graph") && options.intensity>0}
function moving(){return options.motion && doc.hasFocus() && !doc.body.classList.contains('lyra-writing')}
function tick(now){
 frame=0;
 if(!active()){last=0;return}
 const animate=moving();
 if(!animate&&painted){last=0;return}
 ambient+=last?Math.min(120,now-last)*options.speed/1000:0;
 last=now;ambientFrame();painted=true;
 if(animate)timer=win.setTimeout(()=>{frame=win.requestAnimationFrame(tick)},60)
}
function sync(){
 stop();if(!active())return;
 if(!painted||moving())frame=win.requestAnimationFrame(tick)
}
const ro=new win.ResizeObserver(()=>{painted=false;sync()});
ro.observe(ribbon);
doc.addEventListener("visibilitychange",sync,{signal});
win.addEventListener('blur',sync,{signal});
win.addEventListener('focus',sync,{signal});
signal.addEventListener('abort',()=>{stop();ro.disconnect()},{once:true});
sync();return {sync};
}
