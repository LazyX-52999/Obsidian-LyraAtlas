// Tracker is a view of the diary fields. No DataviewJS from the vault is evaluated.
function lyraDuration(seconds) {
 const n=Math.max(0,Math.round(seconds)),two=v=>String(v).padStart(2,'0');
 return Math.floor(n/3600)+':'+two(Math.floor(n/60)%60)+':'+two(n%60);
}
function lyraDayDetail(data,k,i) {
 const seconds=data.seconds[k]?.[i], kg=data.weights[i];
 let label=data.series[k][i]?'已打卡':'无打卡记录';
 if(seconds!=null)label+=' · '+lyraDuration(seconds);
 if(k===3&&kg!=null)label+=' · '+kg+' kg';
 return label;
}
function lyraCellColor(data,k,i,tone) {
 if(!data.series[k][i])return '#1a2944';
 const minutes=data.durations[k]?.[i];
 return tone+(minutes==null?'d9':Math.round(115+140*Math.min(minutes/120,1)).toString(16));
}
function lyraActivityGrid(data,k,today,selected,tone) {
 const offset=(new Date(data.dates[0]+'T00:00:00Z').getUTCDay()+6)%7;
 let months='',cells='';
 for(const [i,date] of data.dates.entries()){
   const slot=i+offset,col=1+Math.floor(slot/7),row=1+(slot%7);
   if(date.endsWith('-01'))months+='<span style="grid-column:'+col+'/span 3;grid-row:1">'+Number(date.slice(5,7))+' 月</span>';
   const active=selected===date;
   cells+='<button type="button" class="'+(date===today?'today ':'')+(active?'sel':'')+'" data-day="'+i+'" aria-label="'+date+' · '+lyraDayDetail(data,k,i)+'" tabindex="'+(active?0:-1)+'" style="grid-column:'+col+';grid-row:'+row+';--cell:'+lyraCellColor(data,k,i,tone)+'"></button>';
 }
 return '<div class="atlas-calendar"><div class="atlas-weekdays" aria-hidden="true">一<br>二<br>三<br>四<br>五<br>六<br>日</div><div class="atlas-scroll" style="--weeks:'+Math.ceil((data.dates.length+offset)/7)+'"><div class="atlas-months">'+months+'</div><div class="heat">'+cells+'</div></div></div>';
}
// Same recorded points and least-squares line as Tracker. Preserve the
// differences between a duration of zero, a missed day and a missing value.
function lyraTrend(values) {
 const n=values.length;
 if(n<2)return null;
 const mid=(n-1)/2,mean=values.reduce((s,v)=>s+v,0)/n;
 const slope=values.reduce((s,v,i)=>s+(i-mid)*(v-mean),0)/(n*(n*n-1)/12);
 return [mean-mid*slope,mean+mid*slope];
}
function lyraActivityChart(data,k,prefs,large=false) {
 if(k===2)return '';
 const weight=k===3,entries=[];
 data.dates.forEach((day,i)=>{
   const raw=weight?data.weights[i]:data.seconds[k][i];
   if(Number.isFinite(raw))entries.push({i,day,v:weight?raw:raw/3600});
 });
 const title=weight?'体重 · kg':data.categories[k]+' 时长 · 小时';
 const tone=weight?prefs.weightLine:k===0?prefs.javaBar:prefs.algoBar;
 const heading='<div class="section split"><b>'+title+'</b><span class="dim">'+(weight?'<i class="atlas-trend" style="color:'+prefs.trendLine+'"></i>趋势线　':'')+entries.length+' 条记录</span></div>';
 if(!entries.length)return heading+'<p>所选年份暂无'+(weight?'体重':'时长')+'记录</p>';
 const values=entries.map(e=>e.v), trend=weight&&lyraTrend(values);
 const extent=trend?[...values,...trend]:values;
 const low=weight?Math.max(0,Math.floor(Math.min(...extent)-.25)):0;
 const high=Math.max(low+1,Math.ceil(Math.max(...extent)+(weight?.25:0)));
 const n=entries.length,width=Math.max(430,n*(large?20:14)+20),span=width-20,step=span/n;
 const y=v=>113-99*(v-low)/(high-low), x=i=>10+(i+.5)*step;
 let labels='',axes='',marks='',line='',targets='',last=-100;
 for(let i=0;i<=4;i++){
   const value=low+(high-low)*i/4,top=y(value);
   labels+='<text x="32" y="'+(top+3)+'" text-anchor="end">'+Number(value.toFixed(2))+'</text>';
   axes+='<path d="M0 '+top+'H'+width+'" stroke="#93b9f525"/>';
 }
 entries.forEach(({day,v,i},j)=>{
   const a=x(j), b=y(v),w=Math.min(large?18:13,step*.68);
   if(a-last>64&&(j===n-1||x(n-1)-a>57)||j===n-1){
     axes+='<text x="'+Math.max(20,Math.min(width-20,a))+'" y="132" text-anchor="middle">'+day.slice(5)+'</text>';last=a;
   }
   if(weight){
     line+=(j?'L':'M')+a+' '+b;
     marks+='<circle cx="'+a+'" cy="'+b+'" r="3.4"/>';
   }else{
     marks+='<rect x="'+(a-w/2)+'" y="'+Math.min(112,b)+'" width="'+w+'" height="'+Math.max(1,113-b)+'" rx="2"/>';
   }
   targets+='<rect data-sample="'+i+'" x="'+(a-step/2)+'" y="6" width="'+step+'" height="112" fill="transparent"><title>'+day+' · '+(weight?v+' kg':lyraDuration(v*3600))+'</title></rect>';
 });
 const path=weight?'<path d="'+line+'" stroke="'+tone+'" stroke-width="2" fill="none"/>':'';
 const trendPath=trend?'<path d="M'+x(0)+' '+y(trend[0])+' L'+x(n-1)+' '+y(trend[1])+'" stroke="'+prefs.trendLine+'" stroke-width="2" fill="none"/>':'';
 const scale=large?1.42:1;
 return heading+'<div class="atlas-plot" style="--scale:'+scale+'"><svg class="atlas-scale" viewBox="0 0 38 140" aria-hidden="true">'+labels+'</svg><div class="atlas-chart"><svg viewBox="0 0 '+width+' 140" role="img" aria-label="'+title+'" preserveAspectRatio="none" style="width:'+Math.ceil(width*scale)+'px;min-width:100%">'+axes+path+trendPath+'<g fill="'+tone+'">'+marks+'</g>'+targets+'</svg></div></div>';
}
