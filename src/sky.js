// Draw once per viewport size. The camera transforms nodes, never this surface.
function lyraSky(ctx,w,h){
 ctx.fillStyle='#06070a';ctx.fillRect(0,0,w,h);
 function wash(x,y,r,tint){
   const color=ctx.createRadialGradient(x,y,0,x,y,r);
   color.addColorStop(0,tint);color.addColorStop(1,tint.slice(0,7)+'00');
   ctx.fillStyle=color;ctx.fillRect(0,0,w,h);
 }
 wash(w*.49,h*.46,Math.max(w*.47,h*.75),'#1c1e26aa');
 wash(w*.14,-h*.14,Math.max(w*.54,h*.84),'#2426337a');
 wash(w*.96,h*.94,Math.max(w*.35,h*.43),'#1a1c2542');
 let seed=92027;
 const next=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
 const count=Math.min(180,Math.round(w*h/8700));
 for(let i=0;i<count;i++){
   const x=next()*w,y=next()*h,r=.45+next()*.74;
   ctx.fillStyle=i%13?'#ced3e451':'#e4e6f391';
   ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
 }
}
