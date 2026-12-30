// What Typon's tacks cost, from the six BBS 2026 races: by boat speed and wind angle, and by GPS (which also has the slip after a tack).
// node tools/tack_cost.cjs ; docs/navigator.md
const F=require('../static/js/nav-feed.js'),E=require('../static/js/nav-engine.js'),fs=require('fs'),R=__dirname+'/../static/races/';
const b=JSON.parse(fs.readFileSync(R+'bbs2026.json')),f=Object.fromEntries(b.fields.map((k,i)=>[k,i]));
const med=a=>{a=[...a].sort((x,y)=>x-y);const n=a.length;return n?(a[(n-1)>>1]+a[n>>1])/2:NaN},all=[];
for(const r of b.races){const sd=new Map(F.replay(r,b.fields,null).track.map(x=>[x.t,x.side]));const W=F.replay(r,b.fields,null),wd=W.at(W.finish+1e6).wind;const p=r.boats[0].pts.filter(x=>sd.get(x[0])&&x[f.twa]!=null).map(x=>({t:x[0],lat:x[f.lat],lon:x[f.lon],spd:x[f.spd],twa:Math.abs(x[f.twa])*sd.get(x[0]),tws:x[f.tws],m:x[f.mode]}));
 // made good through the water to windward, from boat speed and wind angle
 const v=x=>x.spd*Math.cos(Math.abs(x.twa)*Math.PI/180);let last=-1e9;
 for(let i=1;i<p.length;i++){if(!(p[i].twa*p[i-1].twa<0)||p[i].t-p[i-1].t>10||p[i].t<r.start/1000)continue;
  if(Math.abs(p[i].twa)>75||Math.abs(p[i-1].twa)>75)continue;const t=p[i].t,w=(a,c)=>p.filter(x=>x.t>=t+a&&x.t<t+c);
  // one clean tack: the same side for 90 s before and long after
  const s0=Math.sign(p[i-1].twa),ok=(q,s,n)=>q.length>=n&&q.every(x=>Math.sign(x.twa)===s&&Math.abs(x.twa)<65);
  if(!ok(w(-110,-15),s0,15))continue;const aft=w(20,190);let end=190;for(const x of aft)if(Math.sign(x.twa)===s0||Math.abs(x.twa)>65){end=x.t-t;break}
  if(end<115)continue;const base=med(w(-110,-20).map(v)),post=med(w(90,end).map(v));
  const loss=(A,B,ref)=>{let s=0;const q=w(A,B);for(let k=1;k<q.length;k++)s+=(ref-v(q[k]))*(q[k].t-q[k-1].t);return s/ref};
  const d=w(-15,90);
  // the same from GPS: ground made to windward, held against the rate before and after (the tide is in both)
  const ww=W.at(t+190).wind.filter(x=>x.t>t-110&&x.t<t+190);let e=0,n=0;ww.forEach(x=>{e+=Math.sin(x.twd*Math.PI/180);n+=Math.cos(x.twd*Math.PI/180)});const D=Math.atan2(e,n);
  const up=(A,B)=>{const q=w(A,B),a=q[0],z=q[q.length-1];return [((z.lat-a.lat)*111320*Math.cos(D)+(z.lon-a.lon)*111320*Math.cos(a.lat*Math.PI/180)*Math.sin(D)),z.t-a.t]};
  const [g0,s1]=up(-110,-15),[g1,s2]=up(90,end),[g2,s3]=up(-15,90),rate=(g0/s1+g1/s2)/2;const gps=s3-g2/rate;all.push({gps,r:r.id.slice(-2),t:new Date((t-25200)*1e3).toISOString().slice(11,16),tws:med(d.map(x=>x.tws)),base,post,a:loss(-15,90,(base+post)/2),before:loss(-15,90,base),after:loss(-15,90,post),min:Math.min(...d.map(x=>x.spd)),v0:med(w(-110,-20).map(x=>x.spd))})}}
console.log(all.length,'clean tacks');const q=(a,p)=>{a=[...a].sort((x,y)=>x-y);return a[Math.floor(p*(a.length-1))].toFixed(0)};
for(const [lo,hi] of [[0,13],[13,16],[16,40],[0,40]]){const g=all.filter(x=>x.tws>=lo&&x.tws<hi);if(g.length)console.log(`TWS ${lo}-${hi}: n ${g.length}  s lost median ${med(g.map(x=>x.a)).toFixed(1)} mean ${(g.reduce((s,x)=>s+x.a,0)/g.length).toFixed(1)} (quarter to quarter ${q(g.map(x=>x.a),.25)}..${q(g.map(x=>x.a),.75)}); against speed before ${med(g.map(x=>x.before)).toFixed(1)}, after ${med(g.map(x=>x.after)).toFixed(1)}; GPS ${med(g.map(x=>x.gps)).toFixed(1)} mean ${(g.reduce((s,x)=>s+x.gps,0)/g.length).toFixed(1)} (${q(g.map(x=>x.gps),.25)}..${q(g.map(x=>x.gps),.75)}); speed ${med(g.map(x=>x.v0)).toFixed(1)} falls to ${med(g.map(x=>x.min)).toFixed(1)}`)}
