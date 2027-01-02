// what the planner would have said that morning against what we sailed; run where tools/coast_trips.py wrote its files. Tide: sf_<unix>.json grids of the Gate hours, if there
const R=__dirname+'/../static/',fs=require('fs'),J=f=>JSON.parse(fs.readFileSync(f)),E=require(R+'js/nav-engine.js'),A=require(R+'js/nav-advice.js'),F=require(R+'js/nav-feed.js');
const box={};new Function('module',['helm-targets','helm-logic'].map(f=>fs.readFileSync(R+'js/'+f+'.js','utf8')).join('')+';module.L=HelmLogic')(box);
const polar=E.makePolar(box.L),C=J(R+'races/courses-bbs2026.json'),bay=E.makeWater(J(R+'races/bay_shore.json'),C.zones),land=J(R+'data/land_mask.json'),T=J('tracks.json'),W=J('wind.json');
const HL=[['Pt San Pedro',37.595],['Pillar Pt',37.495],['Pigeon Pt',37.182],['Ano Nuevo',37.108],['Santa Cruz',36.951]],SH={ 'Pt San Pedro':-122.522,'Pillar Pt':-122.5,'Pigeon Pt':-122.394,'Ano Nuevo':-122.337};
const clk=t=>new Date((t-7*3600)*1000).toISOString().slice(11,16),hm=s=>(s/3600).toFixed(2);
const sf=fs.readdirSync('.').filter(f=>/^sf_\d+\.json$/.test(f)).map(f=>({t:+f.match(/\d+/)[0],g:J(f)})).sort((a,b)=>a.t-b.t);
const still=(a,b,w)=>{const d=E.dist(a,b),t=Math.abs(E.wrap(E.bearing(a,b)-w.twd)),g=polar.target(w.tws),v=t<g.up?g.vmgUp/Math.cos(t*Math.PI/180):t>g.down?-g.vmgDown/Math.cos(t*Math.PI/180):polar.speed(t,w.tws);return d/Math.max(v,.2)/E.KN};
// a path in a wind by the polar alone (no current, no turns): points every 1 nm or more
const thin=P=>P.reduce((o,p,i)=>{if(!o.length||E.dist(o[o.length-1],p)>1000||i===P.length-1)o.push(p);return o},[]);
const sail=(P,fc,t0,motor)=>{let t=t0,m=0;const Q=thin(P);for(let i=1;i<Q.length;i++){const w=fc((Q[i].lat+Q[i-1].lat)/2,(Q[i].lon+Q[i-1].lon)/2,t);let s=still(Q[i-1],Q[i],w),d=E.dist(Q[i-1],Q[i]);if(motor&&polar.speed(E.clip(Math.abs(E.wrap(E.bearing(Q[i-1],Q[i])-w.twd)),38,170),w.tws)<4){s=Math.min(s,d/6.25/E.KN);m+=s}t+=s}return{s:t-t0,m}};
const off=P=>HL.map(([n,la])=>{for(let i=1;i<P.length;i++)if((P[i-1].lat-la)*(P[i].lat-la)<=0){const f=(la-P[i-1].lat)/(P[i].lat-P[i-1].lat||1),lo=P[i-1].lon+f*(P[i].lon-P[i-1].lon);return n+' '+(SH[n]?((SH[n]-lo)*60*.795).toFixed(1):lo.toFixed(3))}return n+' -'}).join(', ');
for(const k of process.argv.slice(2)){
 const P=T[k].map(p=>({t:p[0],lat:p[1],lon:p[2]})),home=k[0]==='h',c=C.courses.find(c=>c.number===(home?'Home from Monterey':'Spinnaker Cup')),water=E.makeCoast(bay,land,{...c.coast,zones:c.zones||c.coast.zones}),was=F.windGrid(F.coastWind(W[k+'_was'])),fc=F.windGrid(F.coastWind(W[k+'_fc']||W[k+'_was'])),t0=P[0].t,end=P[P.length-1];
 const z={south:37.4,west:-122.78,dlat:.72,dlon:.68,nx:2,ny:2,gap:1e9,t:[t0-9e4,t0+2e5],u:[[.01,.01,.01,.01],[.01,.01,.01,.01]].map(a=>Float32Array.from(a)),v:[[.01,.01,.01,.01],[.01,.01,.01,.01]].map(a=>Float32Array.from(a))},tide=sf.length>1&&k.endsWith('25')?[F.tideGrids(sf)]:[z];
 const mark=[{name:'end',lat:end.lat,lon:end.lon,finish:true}],plan=(f,layers)=>{const w=f(P[0].lat,P[0].lon,t0);return A.prestart({st:{t:t0,lat:P[0].lat,lon:P[0].lon,twd:w.twd,tws:w.tws,forecast:true},marks:mark},{water,polar,layers,fc:f})};
 console.log('\n=='+k,'left',clk(t0),'real',hm(end.t-t0)+' h','| wind met:',P.filter((p,i)=>{const h=Math.floor((p.t-t0)/5400);return i&&h!==Math.floor((P[i-1].t-t0)/5400)}).map(p=>{const w=was(p.lat,p.lon,p.t),f=fc(p.lat,p.lon,p.t);return clk(p.t)+' '+w.tws.toFixed(0)+'@'+w.twd.toFixed(0)+'('+f.tws.toFixed(0)+')'}).join(' '));
 const o=sail(P,was,t0,home);console.log(' our track, by polar in the wind that was',hm(o.s),'engine',hm(o.m),'| off:',off(P));
 for(const[n,f]of[['plan, forecast',fc],['plan, wind that was',was]]){const x=plan(f,tide);if(!x.legs){console.log(n,x.why,JSON.stringify(x.say));continue}
  const Q=x.legs[0].path,a=sail(Q,was,t0,home);console.log(' '+n,'eta',hm(x.eta-t0),'turns',x.turns.length,'engine',hm(A.stretches(Q).reduce((a,m)=>a+m.to-m.from,0)),x.legs[0].engine?'all engine '+hm(x.legs[0].engine):'','| its track by polar in the wind that was',hm(a.s),'| off:',off(Q))}
}
