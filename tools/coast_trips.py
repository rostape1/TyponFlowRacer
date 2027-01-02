"""Our Spinnaker Cups and trips home (GPX by year, not in the repo) and the wind NOAA forecast that morning. docs/navigator.md
python3 tools/coast_trips.py DIR_WITH_2022.gpx_TO_2025.gpx    writes tracks.json and wind.json here; then: node tools/coast_trips.cjs r22 r23 r24 r25 h24 h25"""
import sys,json,math,datetime as D,glob
from xml.etree import ElementTree as ET
N=lambda e:e.tag.split('}')[-1];U=sys.argv[1]+'/'
W=[('r22','2022','2022-05-28',1),('r23','2023','2023-05-27',1),('r24','2024','2024-05-25',1),('r25','2025','2025-05-24',1),('h24','2024','2024-05-27',-1),('h25','2025','2025-05-25',-1),('h23','2023','2023-06-01',-1),('h22','2022','2022-05-31',-1)]
nm=lambda a,b:math.hypot((a[1]-b[1])*60,(a[2]-b[2])*60*.795)
out={}
for k,f,d,way in W:
    P=[]
    for t in ET.fromstring(open(U+f+'.gpx','rb').read()):
        if N(t)!='trk' or not next(e.text for e in t if N(e)=='name').startswith(d): continue
        for p in t.iter():
            if N(p)=='trkpt': q={N(e):e.text for e in p};P.append((int(D.datetime.fromisoformat(q['time'].replace('Z','+00:00')).timestamp()),float(p.get('lat')),float(p.get('lon'))))
    G=[i for i in range(1,len(P)) if (P[i-1][2]+122.478)*(P[i][2]+122.478)<=0 and P[i][1]>37.79]
    M=(0,36.609,-121.888);near=[i for i in range(len(P)) if nm(P[i],M)<.6]
    a=G[-1] if way>0 and G else 0
    if way>0: z=next(i for i in near if i>a)
    else: z=G[0] if G else len(P)-1; a=next((i for i in range(len(P)) if near and i>0 and nm(P[i],M)>1.5),0)
    Q=P[a:z+1];out[k]=Q;g=max(y[0]-x[0] for x,y in zip(Q,Q[1:]))
    L=D.datetime.fromtimestamp
    print(k,*(L(Q[i][0],D.timezone(D.timedelta(hours=-7))).strftime('%a %d %H:%M') for i in(0,-1)),'h %.2f'%((Q[-1][0]-Q[0][0])/3600),'nm %.1f'%sum(nm(x,y) for x,y in zip(Q,Q[1:])),'gap s',g,Q[0][1:],Q[-1][1:])
json.dump(out,open('tracks.json','w'))

import os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))+'/../.github/scripts')
import fetch_wind as F
from datetime import datetime as D2,timedelta as H,timezone as Z
from concurrent.futures import ThreadPoolExecutor
h=H(hours=1);T=json.load(open('tracks.json'));jobs=[]
for k in T:
    a=D2.fromtimestamp(T[k][0][0]//3600*3600,Z.utc);n=(T[k][-1][0]-T[k][0][0])//3600+4
    if k=='h23': a+=8*h;n-=8
    jobs+=[(k+'_was',a+(i-1)*h,1) for i in range(n+1)]
    if k in('h22','h23'): continue
    r=(a-3*h);r=r.replace(hour=r.hour//6*6)
    jobs+=[(k+'_fc',r,(a+i*h-r)//h) for i in range(n+1)]
F.fetch(jobs[0][1],1)
def go(j):
    try:return F.fetch(j[1],j[2])[1]
    except Exception as e: print(j,repr(e)[:90]);return None
with ThreadPoolExecutor(8) as ex: G=list(ex.map(go,jobs))
o={}
for (k,r,l),g in zip(jobs,G):
    if g:
        x=o.setdefault(k,{'south':F.C_SOUTH,'west':F.C_WEST,'step':F.C_STEP,'nx':F.C_NX,'ny':F.C_NY,'t':[],'runs':[],'e':[],'n':[]})
        x['t'].append(int((r+l*h).timestamp()));x['runs'].append(int(r.timestamp()));x['e'].append(g[0]);x['n'].append(g[1])
json.dump(o,open('wind.json','w'));print({k:len(x['t']) for k,x in o.items()},len(jobs))
