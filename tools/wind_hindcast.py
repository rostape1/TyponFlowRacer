"""NOAA's HRRR wind as it was forecast then, from its public archive on S3 (needs: pip install eccodes). docs/navigator.md
python3 tools/wind_hindcast.py races            writes tools/wind_hindcast.json: for each past race the run of 2 h before the start
python3 tools/wind_hindcast.py stations OUT     106 afternoons of 2025, the 19z run, 0 to 5 h ahead at five stations, for wind_forecast_check.py"""
import sys,json,os
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE+'/../.github/scripts')
import fetch_wind as F, eccodes
from datetime import datetime,timedelta,timezone
from concurrent.futures import ThreadPoolExecutor
def uv(run,lead,pts):
    try:
        url=F.S3.format(run,run,lead); st=[];nm=[]
        for l in F.get(url+'.idx').decode().splitlines():
            p=l.split(':'); st.append(int(p[1])); nm.append(p[3]+':'+p[4])
        g=[]
        for n in ('UGRD:10 m above ground','VGRD:10 m above ground'):
            k=nm.index(n); h=eccodes.codes_new_from_message(F.get(url,f'{st[k]}-{st[k+1]-1}')); g.append(eccodes.codes_get_values(h)); eccodes.codes_release(h)
        return [[round(x*F.KN,2) for x in F.true_wind(F.at(g[0],a,b),F.at(g[1],a,b),b)] for a,b in pts]
    except Exception as e: print(run,lead,repr(e)[:80]); return None
if sys.argv[1]=='races':
    T={'BBS2026-R1':1789664700,'BBS2026-R2':1789757100,'BBS2026-R3':1789764000,'BBS2026-R4':1789844400,'BBS2026-R5':1789848000,'BBS2026-R6':1789930200,'trk-2025-04-19':1745081400,'trk-2026-04-25':1777136100}
    P=F.points(); jobs=[]
    for r,s in T.items():
        run=datetime.fromtimestamp(s//3600*3600-7200,timezone.utc)
        jobs+=[(r,run,l) for l in range(1,13)]
    with ThreadPoolExecutor(8) as ex: got=list(ex.map(lambda j:uv(j[1],j[2],P),jobs))
    out={}
    for (r,run,l),g in zip(jobs,got):
        o=out.setdefault(r,dict(run=int(run.timestamp()),t=[],south=F.SOUTH,west=F.WEST,dlat=(F.NORTH-F.SOUTH)/(F.NY-1),dlon=(F.EAST-F.WEST)/(F.NX-1),nx=F.NX,ny=F.NY,e=[],n=[]))
        if g: o['t'].append(int(run.timestamp())+l*3600); o['e'].append([x[0] for x in g]); o['n'].append([x[1] for x in g])
    json.dump(out,open(HERE+'/wind_hindcast.json','w'),separators=(',',':'))
else:
    P=[(37.806,-122.466),(37.750,-122.838),(37.772,-122.300),(37.798,-122.393),(37.928,-122.400)]; days=[datetime(2025,4,3,19,tzinfo=timezone.utc)+timedelta(days=2*i) for i in range(106)]
    jobs=[(d,l) for d in days for l in range(0,6)]
    with ThreadPoolExecutor(8) as ex: got=list(ex.map(lambda j:uv(j[0],j[1],P),jobs))
    json.dump([[int(d.timestamp()),l,g] for (d,l),g in zip(jobs,got) if g],open(sys.argv[2],'w'))
print('ok')
