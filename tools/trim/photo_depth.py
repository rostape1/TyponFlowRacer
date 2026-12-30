"""Main depth from one photo taken at the stern: place the camera from the rig, then the sag of the stripe and a seam from their chords.
Points are read off the photo by hand (1932 px square; the photo is not in the repo). ~1 min on 4 cores. Findings: docs/trim.md."""
import numpy as np
from itertools import product
from multiprocessing import Pool
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as Q
P=16.97;C0=966.
px=dict(top=(1157,492),up=(1070,690),lo=(931,1048),upt=(996,654),lot=(787,975))
back=np.array([(1270,665),(1435,940),(1600,1240),(1790,1525)],float)   # backstay
mast=np.array([(862,1287),(790,1470),(725,1642),(590,1932)],float)     # mast below the spreaders
def mk():
    a=np.array([(105,482),(170,500),(270,512),(350,504),(430,480),(500,445),(560,405),(620,350),(700,275),(760,215),(825,150)],float)/3.5+[1030,630]
    b=(np.array([(1085,597),(1180,602),(1280,600),(1380,580),(1480,540),(1560,490),(1640,410),(1700,335),(1760,265),(1830,215),(1890,180)],float)-[1000,0])*.45+[840,980]
    return dict(stripe=(a,(2.0,2.3,2.6)),seam=(b,(3.6,3.9,4.2)))
def proj(p,X):
    q=Q.from_rotvec(p[:3]).as_matrix()@(np.array(X,float)-p[3:6]);return C0+p[6]*1000*q[0]/q[2],C0+p[6]*1000*q[1]/q[2]
def off(a,b,pts):
    a=np.array(a);b=np.array(b);d=(b-a)/(np.linalg.norm(b-a)+1e-9);w=pts-a;return w[:,0]*d[1]-w[:,1]*d[0]
def run(c):
    s1,s2,tip,sweep,bx=c;out=[]
    H=dict(top=(0,0,P+.4),up=(0,0,s2*P),lo=(0,0,s1*P),upt=(sweep*.73*tip,-.73*tip,s2*P),lot=(sweep*1.17*tip,-1.17*tip,s1*P))
    def res(p):
        r=np.concatenate([np.subtract(proj(p,H[n]),px[n]) for n in H])
        return np.r_[r,off(proj(p,(0,0,6)),proj(p,(0,0,12)),mast)*.5,off(proj(p,(bx*.3,0,P+.4-.3*(P+1.6))),proj(p,(.1,0,P+.4)),back)*.5,(p[5]+.5)/.5*5,(p[6]*1000/1932*36-33)/1.5*5]/5
    best=None
    for sy,roll,x0 in product((-1,0,1),(-.4,.2,2.8),(5.,)):
        cam=np.array([x0,sy*.8,-.3]);z=np.array([0,0,10.])-cam;z/=np.linalg.norm(z)
        a=np.cross(z,[0,1.,0]);a/=np.linalg.norm(a);b=np.cross(z,a)
        for rr in(roll,roll+1.57):
            xx=np.cos(rr)*a+np.sin(rr)*b;M=np.array([xx,np.cross(z,xx),z])
            try:s=least_squares(res,np.r_[Q.from_matrix(M).as_rotvec(),cam,1.2],max_nfev=80)
            except Exception:continue
            if s.x[6]<.4 or s.x[3]<1:continue
            if best is None or s.cost<best.cost:best=s
    if best is None:return out
    p=best.x;cam=p[3:6];M=Q.from_rotvec(p[:3]).as_matrix();e=np.sqrt(2*best.cost/18)*5
    ray=lambda q:(lambda v:v/np.linalg.norm(v))(M.T@np.array([(q[0]-C0)/p[6]/1000,(q[1]-C0)/p[6]/1000,1.]))
    for nm,(tr,chs) in mk().items():
        z0=least_squares(lambda z:np.subtract(proj(p,(.1,0,z[0])),tr[0]),[8.]).x[0];L=np.array([.1,0,z0])
        for ch in chs:
            d=ray(tr[-1]);w=cam-L;B=d@w;D=B*B-(w@w-ch*ch)
            if D<0:continue
            for t in(-B+D**.5,-B-D**.5):
                c=(cam+t*d-L)/ch;n=np.cross([0,0,1.],c)
                if t<2 or c[0]<.5:continue
                n/=np.linalg.norm(n);dd=np.array([np.linalg.solve(np.array([c,n,-ray(q)]).T,cam-L)[:2]/ch for q in tr[1:-1]]);j=abs(dd[:,1]).argmax()
                out.append((nm,e,s1,s2,tip,sweep,bx,ch,z0,np.degrees(np.arctan2(c[1],c[0])),np.degrees(np.arcsin(c[2])),dd[j,1]*100,dd[j,0]*100,p[6]*1000/1932*36,*cam.round(1)))
    return out
if __name__=='__main__':
    with Pool(4) as w:o=[x for r in w.map(run,list(product((.36,.38,.40,.42),(.67,.70),(.9,1.,1.1),(0,.1),(6.6,7.6)))) for x in r]
    for nm in('stripe','seam'):
        q=sorted([x for x in o if x[0]==nm],key=lambda x:x[1]);print(nm,len(q))
        for x in q[:12]:print('err %.1f spr %.2f %.2f tip %.1f sw %.1f back %.1f ch %.1f z %.1f | chord %.0f tilt %.0f | DEPTH %.1f at %.0f | lens %.0f cam %.1f %.1f %.1f'%x[1:])
        ok=np.array([x[1:] for x in q if x[1]<q[0][1]*1.35 and -8<x[10]<20])
        if len(ok):print('good fits',len(ok),'depth 10/50/90%',np.percentile(abs(ok[:,10]),[10,50,90]).round(1),'at',np.median(ok[:,11]).round(0),'chord angle',np.percentile(ok[:,8],[10,50,90]).round(0),'tilt',np.percentile(ok[:,9],[10,50,90]).round(0));[print('  chord',c,'depth',np.median(abs(ok[ok[:,6]==c][:,10])).round(1),'n',(ok[:,6]==c).sum()) for c in sorted(set(ok[:,6]))]
