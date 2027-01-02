// What a tack or gybe costs in our six races, less clean ones too (needs N s steady before and after): node tools/turn_cost.cjs [45]
// Ground made good along the wind, by speed and angle through the water and by GPS. tack_cost.cjs is the strict version. docs/navigator.md
const D=__dirname+"/../",F=require(D+"static/js/nav-feed.js"),fs=require('fs'),R=D+'static/races/',rad=Math.PI/180;
const b=JSON.parse(fs.readFileSync(R+'bbs2026.json')),f=Object.fromEntries(b.fields.map((k,i)=>[k,i])),med=a=>{a=[...a].sort((x,y)=>x-y);const n=a.length;return n?(a[(n-1)>>1]+a[n>>1])/2:NaN},mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
const need=+process.argv[2]||45,all=[];let skip={tack:0,gybe:0};
for(const r of b.races){const W=F.replay(r,b.fields,null),sd=new Map(W.track.map(x=>[x.t,x.side]));
 const p=r.boats[0].pts.filter(x=>sd.get(x[0])&&x[f.twa]!=null&&x[f.tws]!=null).map(x=>({t:x[0],lat:x[f.lat],lon:x[f.lon],twa:Math.abs(x[f.twa]>180?x[f.twa]-360:x[f.twa])*sd.get(x[0]),tws:x[f.tws],spd:x[f.spd]}));
 // turns: a change of side that lasts 30 s
 const T=[];for(let i=1;i<p.length;i++)if(p[i].twa*p[i-1].twa<0&&p[i].t-p[i-1].t<=10&&p[i].t>r.start/1000){const q=p.filter(x=>x.t>=p[i].t+10&&x.t<p[i].t+30);if(q.length&&q.filter(x=>x.twa*p[i].twa>0).length>=.8*q.length)T.push(i)}
 T.forEach((i,j)=>{const t=p[i].t,w=(a,c)=>p.filter(x=>x.t>=t+a&&x.t<t+c),kind=Math.abs(med(w(-60,-15).map(x=>Math.abs(x.twa))))<75?'tack':Math.abs(med(w(-60,-15).map(x=>Math.abs(x.twa))))>110?'gybe':null;if(!kind)return;
  const pre=Math.min(120,j?t-p[T[j-1]].t-30:120),aft=Math.min(200,j+1<T.length?p[T[j+1]].t-t-15:200);if(pre<need||aft<60+need){skip[kind]++;return}
  const sg=kind==='tack'?1:-1,v=x=>sg*x.spd*Math.cos(x.twa*rad),A=w(-pre,-15),B=w(60,aft),M=w(-15,60);if(A.length<8||B.length<8||M.length<15)return;
  const lim=x=>kind==='tack'?Math.abs(x.twa)<75:Math.abs(x.twa)>105;if(A.filter(lim).length<.9*A.length||B.filter(lim).length<.9*B.length){skip[kind]++;return}
  const ref=(mean(A.map(v))+mean(B.map(v)))/2;let s=0;for(let k=1;k<M.length;k++)s+=(ref-v(M[k]))*(M[k].t-M[k-1].t);
  let e=0,n=0;W.at(t+aft).wind.filter(x=>x.t>t-pre&&x.t<t+aft).forEach(x=>{e+=Math.sin(x.twd*rad);n+=Math.cos(x.twd*rad)});const Dw=Math.atan2(e,n)+(sg>0?0:Math.PI),up=q=>{const a=q[0],z=q[q.length-1];return[((z.lat-a.lat)*111320*Math.cos(Dw)+(z.lon-a.lon)*111320*Math.cos(a.lat*rad)*Math.sin(Dw)),z.t-a.t]},[g0,z0]=up(A),[g1,z1]=up(B),[g2,z2]=up(M);
  const v0=med(A.map(x=>x.spd)),back=M.concat(B).filter(x=>x.t>t+5&&x.spd>=.95*v0)[0];
  all.push({kind,r:r.id.slice(-2),tws:med(M.map(x=>x.tws)),spd:s/ref,gps:z2-g2/((g0/z0+g1/z1)/2),low:Math.min(...M.map(x=>x.spd)),v0,back:back?back.t-t:NaN})})}
console.log('steady needed',need,'left out',JSON.stringify(skip));
for(const k of['tack','gybe'])for(const[lo,hi]of[[0,13],[13,16],[16,40],[0,40]]){const g=all.filter(x=>x.kind===k&&x.tws>=lo&&x.tws<hi);if(!g.length)continue;const o=q=>{const a=g.map(x=>x[q]).filter(isFinite).sort((x,y)=>x-y);return`median ${med(a).toFixed(0)} mean ${mean(a).toFixed(0)} worst quarter ${a[Math.floor(.75*(a.length-1))].toFixed(0)}+`};console.log(k,lo+'-'+hi,'n',g.length,'| water',o('spd'),'| gps',o('gps'),'| speed',med(g.map(x=>x.v0)).toFixed(1),'->',med(g.map(x=>x.low)).toFixed(1),'back to 95% after',med(g.map(x=>x.back).filter(isFinite)).toFixed(0)+' s','| mean error +-'+(Math.sqrt(mean(g.map(x=>(x.gps-mean(g.map(y=>y.gps)))**2))/g.length)).toFixed(0))}
