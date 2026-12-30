"""Main depth and twist from one photo taken under the boom, with the whole stripe in view: as photo_depth.py, but the stripe is taken as
level (-5 to 10 deg tried), so the photo gives its chord too. Points read by hand; the photo is not in the repo. Findings: docs/trim.md."""
import numpy as np
from itertools import product
from multiprocessing import Pool
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as Q
P=16.97;CX,CY=750.,1000.
px=dict(top=(592,212),up=(466,333),lo=(192,618),upt=(371,201))
luff=np.array([(262,600),(150,725),(95,780),(20,860)],float);foot=np.array([(0,1760),(300,1637),(600,1515),(880,1400)],float)
tr=np.array([(105,652),(200,685),(300,708),(420,720),(550,710),(640,690),(760,645),(900,575),(1010,500),(1180,365),(1380,197)],float)*.3+[420,200]
def proj(p,X):
    q=Q.from_rotvec(p[:3]).as_matrix()@(np.array(X,float)-p[3:6]);return CX+p[6]*1000*q[0]/q[2],CY+p[6]*1000*q[1]/q[2]
def off(a,b,pts):
    a=np.array(a);b=np.array(b);d=(b-a)/(np.linalg.norm(b-a)+1e-9);w=pts-a;return w[:,0]*d[1]-w[:,1]*d[0]
def run(c):
    s1,s2,tip,sw=c;out=[]
    H=dict(top=(0,0,P+.4),up=(0,0,s2*P),lo=(0,0,s1*P),upt=(sw*.73*tip,-.73*tip,s2*P))
    def res(p):
        b=np.array([np.cos(p[7]),np.sin(p[7]),0])
        r=np.concatenate([np.subtract(proj(p,H[n]),px[n]) for n in H])
        return np.r_[r,off(proj(p,(0,0,s1*P)),proj(p,(0,0,s1*P-2)),luff)*.5,off(proj(p,.8*b),proj(p,3.*b),foot)*.3,off(proj(p,H['lo']),proj(p,(sw*tip*1.17,-1.17*tip,s1*P)),np.array([(0,405.)]))*.5,(p[5]+.4)/.4*5,(p[6]-1.36)/.06*5,(p[7]-.2)/.25*5,(p[3]-3)/1.5*5]/5
    best=None
    for sy,x0,r0 in product((-1.,-.3),(2.,4.),np.arange(0,6.28,1.05)):
        cam=np.array([x0,sy,-.4]);z=np.array([.5,0,9.])-cam;z/=np.linalg.norm(z);a=np.cross(z,[0,1.,0]);a/=np.linalg.norm(a);b=np.cross(z,a)
        xx=np.cos(r0)*a+np.sin(r0)*b
        try:s=least_squares(res,np.r_[Q.from_matrix(np.array([xx,np.cross(z,xx),z])).as_rotvec(),cam,1.36,.2],max_nfev=60)
        except Exception:continue
        if best is None or s.cost<best.cost:best=s
    p=best.x;cam=p[3:6];M=Q.from_rotvec(p[:3]).as_matrix();e=np.sqrt(2*best.cost/21)*5
    ray=lambda q:(lambda v:v/np.linalg.norm(v))(M.T@np.array([(q[0]-CX)/p[6]/1000,(q[1]-CY)/p[6]/1000,1.]))
    z0=least_squares(lambda z:np.subtract(proj(p,(.1,0,z[0])),tr[0]),[10.]).x[0];L=np.array([.1,0,z0])
    for ti in(-5,0,5,10):                     # the back end this many degrees above level: the photo then gives the chord itself
        d=ray(tr[-1]);f=lambda t:(lambda v:np.degrees(np.arcsin(v[2]/np.linalg.norm(v)))-ti)(cam+t*d-L)
        ts=np.linspace(4,25,400);v=[f(t) for t in ts]
        for i in range(399):
            if v[i]*v[i+1]<0:
                A=cam+ts[i]*d-L;ch=np.linalg.norm(A);c=A/ch
                if not 1.3<ch<3.6 or c[0]<.4:continue
                n=np.cross([0,0,1.],c);n/=np.linalg.norm(n);dd=np.array([np.linalg.solve(np.array([c,n,-ray(q)]).T,cam-L)[:2]/ch for q in tr[1:-1]]);j=abs(dd[:,1]).argmax()
                out.append((e,s1,s2,tip,sw,ti,ch,z0,np.degrees(np.arctan2(c[1],c[0])),np.degrees(p[7]),dd[j,1]*100,dd[j,0]*100,p[6],*cam.round(1)))
    return out
if __name__=='__main__':
    with Pool(4) as w:o=sorted([x for r in w.map(run,list(product((.36,.40),(.67,.70),(.9,1.,1.1),(0,.15)))) for x in r])
    for x in o[:16]:print('err %.1f spr %.2f %.2f tip %.1f sw %.2f tilt %d chord %.2f z %.1f | chord ang %.0f boom %.0f | DEPTH %.1f at %.0f | f %.2f cam %.1f %.1f %.1f'%x)
    a=np.array([x for x in o if x[0]<o[0][0]*1.5]);print(len(a),'depth',np.percentile(abs(a[:,10]),[10,50,90]).round(1),'twist',np.percentile(a[:,8]-a[:,9],[10,50,90]).round(),'chord',np.percentile(a[:,6],[10,50,90]).round(2))
