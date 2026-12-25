// Builds static/races/bay_shore.json, the shoreline the race navigator keeps clear of, from OpenStreetMap's
// coastline (OpenFreeMap vector tiles, z13). Rerun only if the shoreline changes. Needs, in a scratch folder
// outside the repo: npm i @mapbox/vector-tile pbf; copy this file there and run: node bay_shore.mjs
import { VectorTile } from '@mapbox/vector-tile'; import { PbfReader } from 'pbf'; import { writeFileSync } from 'fs'; import { execFileSync } from 'child_process';
const T=JSON.parse(execFileSync('curl',['-s','https://tiles.openfreemap.org/planet'])).tiles[0], Z=13, N=2**Z;
const B={south:37.70,north:37.93,west:-122.62,east:-122.35}, R=0.0005;
const X=l=>(l+180)/360*N, Y=l=>(1-Math.log(Math.tan(l*Math.PI/180)+1/Math.cos(l*Math.PI/180))/Math.PI)/2*N;
const nx=Math.round((B.east-B.west)/R), ny=Math.round((B.north-B.south)/R), water=new Uint8Array(nx*ny);
const cls={};
for(let tx=Math.floor(X(B.west));tx<=Math.floor(X(B.east));tx++)for(let ty=Math.floor(Y(B.north));ty<=Math.floor(Y(B.south));ty++){
 const buf=execFileSync('curl',['-s','--compressed',T.replace('{z}',Z).replace('{x}',tx).replace('{y}',ty)],{maxBuffer:1e8});
 const l=new VectorTile(new PbfReader(buf)).layers.water; if(!l)continue;
 const rings=[];for(let i=0;i<l.length;i++){const f=l.feature(i);cls[f.properties.class]=(cls[f.properties.class]||0)+1;if(f.properties.class!=='ocean')continue;rings.push(f.loadGeometry());}
 for(let j=0;j<ny;j++){const py=(Y(B.south+(j+.5)*R)-ty)*4096;if(py<0||py>=4096)continue;
  for(const rs of rings){const xs=[];for(const r of rs)for(let a=0,b=r.length-1;a<r.length;b=a++)if((r[a].y>py)!==(r[b].y>py))xs.push((r[b].x-r[a].x)*(py-r[a].y)/(r[b].y-r[a].y)+r[a].x);
   xs.sort((p,q)=>p-q);for(let k=0;k+1<xs.length;k+=2)for(let i=0;i<nx;i++){const px=(X(B.west+(i+.5)*R)-tx)*4096;if(px>=0&&px<4096&&px>=xs[k]&&px<xs[k+1])water[j*nx+i]=1;}}}
}
const bits=new Uint8Array(Math.ceil(nx*ny/8));let land=0;for(let k=0;k<nx*ny;k++)if(!water[k]){bits[k>>3]|=1<<(k&7);land++}

writeFileSync('bay_shore.json',JSON.stringify({note:'Land (1) or water (0) per 0.0005 degree cell (about 55 x 44 m), San Francisco Bay race area. From OpenStreetMap coastline via OpenFreeMap z13 (© OpenStreetMap contributors, ODbL), 2026-12-20. Shoreline only: no depths, no piers. tools/bay_shore.mjs. Read by static/js/nav-engine.js.',grid:{...B,resolution:R,rows:ny,cols:nx,data:Buffer.from(bits).toString('base64')}}));
