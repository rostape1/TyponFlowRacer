"""Do wind shifts swing back at a fixed spot? A year of an NDBC station, afternoons April to October (docs/navigator.md).
https://www.ndbc.noaa.gov/data/historical/stdmet/ftpc1h2025.txt.gz ; python3 tools/wind_shift_check.py ftpc1h2025.txt.gz"""
import gzip,math,sys,collections
wr=lambda x:(x+540)%360-180
import datetime as D
def rd(p):
    raw=open(p,'rb').read(); t=(gzip.decompress(raw) if raw[:2]==b'\x1f\x8b' else raw).decode('latin1')
    o={}
    for l in t.splitlines():
        q=l.split()
        if len(q)<8 or not q[0].isdigit():continue
        try:
            y,m,d,h,n=map(int,q[:5]);w=float(q[5]);s=float(q[6])
        except: continue
        if w>360 or s>90:continue
        o[int(D.datetime(y,m,d,h,n,tzinfo=D.timezone.utc).timestamp())]=(w,s)
    return o
o=rd(sys.argv[1]);print('samples',len(o),'direction steps',sorted({v[0]%10 for v in o.values()})[:12])
def mean(t,a,b):
    e=n=k=0;s=0
    for x in range(t+a,t+b+1,360):
        v=o.get(x)
        if v:e+=math.sin(math.radians(v[0]));n+=math.cos(math.radians(v[0]));k+=1;s+=v[1]
    return (math.degrees(math.atan2(e,n))%360,s/k) if k>=max(1,((b-a)//360+1)*.7) else None
R=[];by=collections.defaultdict(list)
for t in sorted(o):
    z=D.datetime.fromtimestamp(t-7*3600,D.timezone.utc)
    if not(4<=z.month<=10 and 12<=z.hour<17):continue
    now=mean(t,-360,0);was=mean(t,-1440,0)
    if not now or not was or was[1]<4 or not 190<=was[0]<=300:continue
    by[z.hour].append(now[0])
    r=[wr(now[0]-was[0]),z.hour]
    for h in(12,24,36,60):
        f=mean(t,h*60-360,h*60);r.append(wr(f[0]-now[0]) if f else None)
    R.append(r)
med=lambda a:sorted(a)[len(a)//2]
print('n',len(R),'median direction by hour',{h:round(med(v)) for h,v in sorted(by.items())})
for lab,c in(('right 5+',lambda s:s>=5),('left 5+',lambda s:s<=-5),('right 10+',lambda s:s>=10),('left 10+',lambda s:s<=-10)):
    g=[r for r in R if c(r[0])];print(lab,'n',len(g),'mean shift %.1f'%(sum(r[0] for r in g)/len(g)),'then moves', ', '.join(f"{h} min {sum(r[k] for r in g if r[k] is not None)/len([1 for r in g if r[k] is not None]):+.1f}" for k,h in((2,12),(3,24),(4,36),(5,60))))
