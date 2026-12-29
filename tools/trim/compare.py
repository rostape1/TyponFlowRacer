"""The questions put to the model (docs/trim.md): each jib setting, and traveller against twist, with every uncertain
part varied in turn. Run speed.py lib first."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from speed import *
H=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'hull.json')))
V={'base':(H,AIR,11.2),'8 crew':(H,AIR,8),'tender':({**H,'gm':1.0},AIR,11.2),'heels as logged':({**H,'gm':.72},AIR,8),'no luff suction':(H,{**AIR,'keep':0.},11.2),'luff suction 70%':(H,{**AIR,'keep':.7},11.2),
 'early stall':(H,{**AIR,'cl_main':1.2,'cl_jib':1.5},11.2),'late stall':(H,{**AIR,'cl_main':1.8,'cl_jib':2.3},11.2),'draggy':(H,{**AIR,'cd0':.02,'cd2':.015},11.2),'rough roll':(H,{**AIR,'roll':1.},11.2)}
def job(a):
    k,n=a;L=load(n);h,air_,c=V[k];rolled='rolled' in n
    ai=air_ if rolled or k!='rough roll' else {**air_,'roll':0.}
    return k,n,[best(L,t,H=h,A=ai,crew=c,ang=ANG[::2]) for t in (6,10,14,16,20)]
def held(a):   # measured style: deep dacron sails at the angle we really sail, and traveller vs twist
    L=load('full jib, outer track');out=[]
    X=L['X'];d=(X[:,2]>.105)&(X[:,4]>.125)&(X[:,3]<26)&(X[:,1]<20);l={k:v[d] for k,v in L.items()}
    for t,he in((7.5,12),(10,17),(12,19),(14,23),(16,25),(18,27)):
        b=best(l,t,H=H,ang=ANG[::2]);out.append((t,'deep sails: heel',round(b['heel']),'logged',he,'vmg',round(b['vmg'],2),'any trim',round(best(L,t,H=H,ang=ANG[::2])['vmg'],2)))
    for t in(8,12,16,20):
        r=[]
        for nm,s in(('boom up, twisty',(X[:,0]<2)&(X[:,1]>18)),('boom centre-ish, tight',(X[:,0]<4)&(X[:,1]<11)),('boom down 5-9, tight',(X[:,0]>5)&(X[:,0]<9)&(X[:,1]<11)),('boom down 5-9, twisty',(X[:,0]>5)&(X[:,0]<9)&(X[:,1]>18)),('boom far down 9+, tight',(X[:,0]>9)&(X[:,1]<11)),('far down, twisty',(X[:,0]>9)&(X[:,1]>18))):
            b=best({k:v[s] for k,v in L.items()},t,H=H,ang=ANG[::2]);r.append((nm,int(s.sum()),round(b['vmg'],2),round(b['heel']),round(b['back'],3)))
        out.append((t,r))
    return out
if __name__=='__main__':
    with ProcessPoolExecutor(4) as ex:
        f=ex.submit(held,0);R={(k,n):b for k,n,b in ex.map(job,[(k,n) for k in V for n in RIGS])}
        for k in V:
            print('==',k,'VMG at 6 10 14 16 20 kn')
            for n in RIGS:
                b=R[k,n];z=R[k,'full jib, outer track'];print(f'  {n:34s}',' '.join(f"{q['vmg']:.2f}({q['vmg']-y['vmg']:+.2f})" for q,y in zip(b,z)),'heel',[round(q['heel']) for q in b],'luff',[round(q['back'],3) for q in b] if k=='base' else '')
        for o in f.result(): print(o)
