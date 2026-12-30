// Relief is CSS-only. A static workspace uses no canvases, frame callbacks,
// resize handlers or timers. Optional drift is confined to one transform.
function lyraSky(surface,options,signal,busy=false){
 const doc=surface.ownerDocument,win=doc.defaultView;
 const media=win.matchMedia('(prefers-reduced-motion: reduce)');
 let speed;
 function sync(value=busy){
   if(signal.aborted)return;
   busy=value;
   const enabled=options.ambient&&options.motion&&!media.matches&&options.intensity>0;
   const playing=enabled&&!busy&&!doc.hidden&&doc.hasFocus()&&!doc.body.classList.contains('lyra-graph');
   surface.classList.toggle('lyra-drift',!!enabled);
   surface.classList.toggle('lyra-playing',!!playing);
   if(speed!==options.speed){
     speed=options.speed;surface.style.setProperty('--lyra-drift-time',18/speed+'s');
   }
 }
 const changed=()=>sync();
 for(const [target,event] of [[doc,'visibilitychange'],[win,'blur'],[win,'focus'],[media,'change']]){
   target.addEventListener(event,changed,{signal});
 }
 sync();
 return {sync};
}
