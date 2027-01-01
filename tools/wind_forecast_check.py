"""Do the forecast's wind shifts come, and is it right about how the wind differs across the Bay? Against five NOAA stations
(docs/navigator.md, "The forecast's shifts"). Put ftpc1, 46026, aamc1, pxoc1 and rcmc1's year from
https://www.ndbc.noaa.gov/data/historical/stdmet/<station>h2025.txt.gz in a folder as <station>.gz; the forecasts from wind_hindcast.py.
python3 tools/wind_forecast_check.py FOLDER FORECASTS.json"""
import json,math,sys
S=sys.argv[1]; exec(open(__import__('os').path.dirname(__import__('os').path.abspath(__file__))+'/wind_shift_check.py').read().split("o=rd(")[0])
import os
ST=[('ftpc1','Fort Point'),('46026','sea buoy'),('aamc1','Alameda'),('pxoc1','Pier 1'),('rcmc1','Richmond')]
FC={}
for t,l,g in json.load(open(sys.argv[2])): FC.setdefault(t,{})[l]=g
def pol(e,n): return (math.degrees(math.atan2(-e,-n))%360,math.hypot(e,n))

for j,(f,nm) in enumerate(ST):
    if not os.path.exists(f'{S}/{f}.gz'): continue
    o=rd(f'{S}/{f}.gz')
    ks=sorted(o); import bisect
    def obs(t,w=900):
        v=[o[k] for k in ks[bisect.bisect_left(ks,t-w):bisect.bisect_right(ks,t+w)]]
        if len(v)<2: return None
        e=-sum(s*math.sin(math.radians(d)) for d,s in v);n=-sum(s*math.cos(math.radians(d)) for d,s in v)
        return pol(e,n)[0],sum(s for d,s in v)/len(v)*1.944
    for m in (1,2,3):
        R=[]
        for t,d in FC.items():
            for a in range(0,6-m):
                b=a+m
                if a not in d or b not in d: continue
                x,y=obs(t+a*3600),obs(t+b*3600)
                if not x or not y or min(x[1],y[1])<6: continue
                fa,fb=pol(*d[a][j]),pol(*d[b][j]); gap=wr(x[0]-fa[0]); sh=wr(fb[0]-fa[0])
                G={'as now':x[0],'now+change':x[0]+sh,'now+half':x[0]+sh/2,'gap h40':fb[0]+gap*.5**(m*1.5),'gap h80':fb[0]+gap*.5**(m*.75),'gap keeps half':fb[0]+gap/2,'forecast':fb[0]}
                r=x[1]/max(fa[1],2); r=min(max(r,.5),2)
                V={'as now':x[1],'now+change':x[1]*min(max(fb[1]/max(fa[1],2),.6),1.6),'forecast':fb[1]}
                R.append(({k:abs(wr(v-y[0])) for k,v in G.items()},{k:abs(v-y[1]) for k,v in V.items()}))
        if R: print(f'{nm:11}{m} h n={len(R):3}  '+'  '.join(f"{k} {sum(r[0][k] for r in R)/len(R):.1f}" for k in R[0][0])+'  | kn '+'  '.join(f"{k} {sum(r[1][k] for r in R)/len(R):.1f}" for k in R[0][1]))
    OB=globals().setdefault('OB',{}); A_=globals().setdefault('OB',{}); A_[j]={(t,a):obs(t+a*3600) for t,d in FC.items() for a in d}
print('wind at B guessed from what was measured at A: same wind; + half, + full forecast difference (deg | share of speed miss kn)')
for i in OB:
    for j in OB:
        if i==j: continue
        R=[]
        for (t,a),x in OB[i].items():
            y=OB[j].get((t,a))
            if not x or not y or min(x[1],y[1])<6: continue
            p,q=pol(*FC[t][a][i]),pol(*FC[t][a][j]); d=wr(q[0]-p[0]); R.append([abs(wr(x[0]+k*d-y[0])) for k in(0,.5,1)]+[abs(x[1]*(1+k*(min(max(q[1]/max(p[1],2),.6),1.6)-1))-y[1]) for k in(0,.5,1)])
        print(f'{ST[i][1]:10} > {ST[j][1]:10} n={len(R)}  '+'  '.join(f'{sum(r[k] for r in R)/len(R):.1f}' for k in range(6)))
print('\nthe same by how far the forecast is off the measured wind there and then, deg: miss with none, half, all of its difference')
ROWS = {'a change to come, 1 to 3 h': [], 'from place to place': []}
for i in OB:
    for (t,a),x in OB[i].items():
        if not x or x[1]<6: continue
        p=pol(*FC[t][a][i]); off=abs(wr(x[0]-p[0]))
        def add(k,y,q):
            if y and y[1]>=6: d=wr(pol(*q)[0]-p[0]); ROWS[k].append((off,t,*[abs(wr(x[0]+f*d-y[0])) for f in(0,.5,1)]))
        for m in(1,2,3):
            if (t,a+m) in OB[i]: add('a change to come, 1 to 3 h',OB[i][t,a+m],FC[t][a+m][i])
        for j in OB:
            if j!=i: add('from place to place',OB[j].get((t,a)),FC[t][a][j])
for k,v in ROWS.items():
    for lo,hi in((0,15),(15,30),(30,45),(45,60),(60,181)):
        r=[x for x in v if lo<=x[0]<hi]
        print(f'{k:27} off {lo:2}-{hi:3} n={len(r):4} days={len(set(x[1] for x in r)):3}  '+'  '.join(f'{sum(x[n] for x in r)/len(r):.1f}' for n in(2,3,4)))
