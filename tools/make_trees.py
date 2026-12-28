#!/usr/bin/env python3
"""The trees and measured roof heights along the race shore, for the 3D replay: static/land/<x>_<y>.bin (one a zoom 14
map tile) and static/land/index.json, read by static/js/trees3d.js.

From the public laser surveys of the USGS (3DEP, public domain; bucket usgs-lidar-public): CA_SanFrancisco_1_B23 (2023)
where it reaches, ARRA-CA_GoldenGate_2010 elsewhere, so Marin's and Angel Island's trees are those of 2010. A laser
pulse goes through leaves and gives several echoes, and only one from a roof: that is how trees are told apart.
Which tiles: tools/shore_tiles.mjs (all that the replay's races come near). Building outlines and water: OpenFreeMap.

Run by hand, only when the races reach new shore (about 800 M points, 15 minutes; CACHE_DIR keeps the gridded tiles,
so it can be stopped and started again):
  pip install laspy lazrs numpy scipy Pillow mapbox-vector-tile
  node tools/shore_tiles.mjs > tiles.json && python3 tools/make_trees.py tiles.json CACHE_DIR

A file, little endian: roofs and trees counted (2 x uint32); each roof: its building's middle u, v (uint16, 65536 across
the tile) and height (uint16, 0.1 m); each tree: u, v (uint16), height (uint8, 1/3 m), crown radius (lower 7 bits,
1/8 m) and 128 for a conifer (a guess from the crown's shape). The trees that show most come first: far off, only the
first part is drawn.
"""
import sys,json,math,io,os,struct,time,urllib.request
import numpy as np
from scipy import ndimage as nd
from PIL import Image,ImageDraw
import mapbox_vector_tile as mvt
from concurrent.futures import ThreadPoolExecutor,ProcessPoolExecutor
B='https://s3-us-west-2.amazonaws.com/usgs-lidar-public/';R=20037508.342789
SURVEYS={'CA_SanFrancisco_1_B23':1.5,'ARRA-CA_GoldenGate_2010':0.75}
OUT=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'static','land')
C=sys.argv[2] if len(sys.argv)>2 else 'cache'
def get(u,t=5):
    for i in range(t):
        try:return urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'replay-shore-build'}),timeout=40).read()
        except Exception as e:
            err=e
            if getattr(e,'code',0)==404:raise
            time.sleep(1+i)
    raise err
def tile(x,y):
    w=2*R/2**14;lat=math.atan(math.sinh(math.pi*(1-2*(y+.5)/2**14)));return -R+x*w,R-y*w,w,w*math.cos(lat)   # west, north, width (mercator), true metres
def city(x,y):                                            # the new survey alone covers it: San Francisco, Alcatraz, Treasure Island
    lo,hi=x/2**14*360-180,(x+1)/2**14*360-180;f=lambda q:math.degrees(math.atan(math.sinh(math.pi*(1-2*q/2**14))));return f(y)<37.836 and lo>-122.516 and hi<-122.326 and (f(y)<37.813 or lo>-122.44)
def tree(s,boxes):                                        # the survey's blocks touching our tiles
    d=json.loads(get(B+s+'/ept.json'));b=d['bounds'];w=b[3]-b[0];sp=w/d['span'];D=0
    while sp/2**D*.79>SURVEYS[s]*1.35:D+=1
    X=np.array(boxes)
    def hit(k):
        q,x,y,_=map(int,k.split('-'));z=w/2**q;return q<=D and bool(np.any((b[0]+x*z<X[:,2])&(b[0]+x*z+z>X[:,0])&(b[1]+y*z<X[:,3])&(b[1]+y*z+z>X[:,1])))
    out={};todo=['0-0-0-0']
    with ThreadPoolExecutor(12) as p:
        while todo:
            n=[]
            for h in p.map(lambda k:json.loads(get(f'{B}{s}/ept-hierarchy/{k}.json')),todo):
                for k,v in h.items():
                    if v and hit(k):
                        if v==-1:n.append(k)
                        else:out[k]=v
            todo=n
    return {'b':b,'w':w,'D':D,'k':out}
def grid(a):
    import laspy
    x,y,s,b,w,ks=a;f=f'{C}/{s[:4]}_{x}_{y}.npz'
    if os.path.exists(f):return f
    W0,N0,w0,m=tile(x,y);n=int(math.ceil(m));k=m/w0
    top=np.full(n*n,-99,'f4');gr=np.full(n*n,999,'f4');c=np.zeros(n*n,'u2');mr=np.zeros(n*n,'u2')
    with ThreadPoolExecutor(4) as p:
        for raw in p.map(lambda q:get(f'{B}{s}/ept-data/{q}.laz'),ks):
            l=laspy.read(io.BytesIO(raw));cl=np.asarray(l.classification);z=np.asarray(l.z).astype('f4')
            i=np.floor((np.asarray(l.x)-W0)*k).astype(int);j=np.floor((N0-np.asarray(l.y))*k).astype(int)
            ok=(i>=0)&(i<n)&(j>=0)&(j<n)&(cl!=7)&(cl!=18)&(z>-5)&(z<820);q=(j*n+i)[ok];z=z[ok];cl=cl[ok];g=cl==2;h=cl!=9
            np.maximum.at(top,q[h],z[h]);np.minimum.at(gr,q[g],z[g]);np.add.at(c,q[h],1);np.add.at(mr,q[h&(np.asarray(l.number_of_returns)[ok]>1)],1)
    np.savez_compressed(f,top=top.reshape(n,n),gr=gr.reshape(n,n),n=c.reshape(n,n),mr=mr.reshape(n,n));return f
OFM=None
BRIDGE=((-122.48079,37.83236),(-122.48033,37.83183),(-122.48004,37.83131),(-122.47988,37.83078),(-122.47734,37.80956),(-122.47718,37.80898),(-122.47684,37.80846),(-122.47634,37.80796),(-122.47593,37.80759))   # the Golden Gate Bridge's road (static/js/landmarks3d.js): the survey sees it, its cables and its legs as leaves
def pbf(x,y):
    global OFM
    OFM=OFM or json.loads(get('https://tiles.openfreemap.org/planet'))['tiles'][0]
    f=f'{C}/{x}_{y}.pbf'
    if not os.path.exists(f):open(f,'wb').write(get(OFM.replace('{z}','14').replace('{x}',str(x)).replace('{y}',str(y))))
    return mvt.decode(open(f,'rb').read(),default_options={'y_coord_down':True})
def rings(g):
    return [g['coordinates']] if g['type']=='Polygon' else g['coordinates'] if g['type']=='MultiPolygon' else []
def one(t):
    x,y=t;L={}
    for s in('CA_S','ARRA'):
        f=f'{C}/{s}_{x}_{y}.npz'
        if os.path.exists(f):z=np.load(f);L[s]=[z[k] for k in('top','gr','n','mr')]
    if not L:return None
    if len(L)==2:                                       # both: the newer where it has points near by, else the older
        a,b=L['CA_S'],L['ARRA'];has=nd.uniform_filter((a[2]>0).astype('f4'),25)>.3;top,gr,n,mr=[np.where(has,p,q) for p,q in zip(a,b)]
    else:top,gr,n,mr=next(iter(L.values()))
    H=len(top);land=(gr<500)
    if land.sum()<300:return dict(t=t,trees=b'',roofs=b'',nt=0,nr=0,cmp=[])
    m=pbf(x,y);E=4096
    def paint(layer,test=lambda p:True):
        im=Image.new('1',(H,H));d=ImageDraw.Draw(im)
        for f in m.get(layer,{}).get('features',[]):
            if not test(f['properties']):continue
            for P in rings(f['geometry']):
                d.polygon([(a/E*H,b/E*H) for a,b in P[0]],fill=1)
                for h in P[1:]:d.polygon([(a/E*H,b/E*H) for a,b in h],fill=0)
        return np.array(im)
    water=nd.binary_dilation(paint('water'),iterations=2)
    fill=lambda a,bad:a[tuple(nd.distance_transform_edt(bad,return_distances=False,return_indices=True))]
    ground=nd.gaussian_filter(fill(gr,~land),1.5);hi=fill(top,top<-50);med=nd.median_filter(hi,3);hi=np.where(hi>med+12,med,hi);tall=np.clip(hi-ground,0,300);near=nd.distance_transform_edt(~land)
    leafy=nd.uniform_filter(mr.astype('f4'),5)/np.maximum(nd.uniform_filter(n.astype('f4'),5),.05)
    # roofs: the middle height over each mapped outline
    im=Image.new('I',(H,H),0);d=ImageDraw.Draw(im);B=[]
    for f in m.get('building',{}).get('features',[]):
        p=f['properties']
        if p.get('hide_3d'):continue
        for P in rings(f['geometry']):
            r=P[0][:-1] if P[0][0]==P[0][-1] else P[0];q=[(a/E*H,b/E*H) for a,b in r];A=abs(sum(q[i-1][0]*q[i][1]-q[i][0]*q[i-1][1] for i in range(len(q))))/2
            u,v=sum(a for a,_ in r)/len(r)/E,sum(b for _,b in r)/len(r)/E
            if len(r)<3 or A<12 or not(0<=u<1 and 0<=v<1):continue
            d.polygon(q,fill=len(B)+1);B.append((u,v,A,p.get('render_height',8),p.get('render_min_height',0) or 0,len(r)))
    bid=np.array(im);roofs=[];cmp=[]
    if B:
        core=np.where(nd.grey_erosion(bid,3)==nd.grey_dilation(bid,3),bid,0);good=np.where(leafy<.4,core,0);ix=range(1,len(B)+1)
        h=nd.median(tall,good,ix);c=np.bincount(good.ravel(),minlength=len(B)+1)[1:];far=nd.maximum(near,good,ix)
        for (u,v,A,h0,base,k),a,q,g in zip(B,h,c,far):
            if q<9 or q<.25*A or a<2.5 or base or g>60 or a>330:continue
            if k==4 and a<14 and A<420:a=max(2.5,a-.12*math.sqrt(A)*.5)   # a pitched roof is drawn above its eaves
            cmp.append((h0,a));roofs.append(struct.pack('<HHH',int(u*65536),int(v*65536),min(65535,round(a*10))))
    # trees
    veg=nd.binary_opening((tall>3)&(tall<75)&(leafy>.3)&(near<14)&~water&~nd.binary_dilation(bid>0));s=nd.gaussian_filter(np.where(veg,tall,0),1.);peak=np.zeros_like(veg)
    for lo,up,r in((3,8,2),(8,14,3),(14,22,3),(22,32,4),(32,75,5)):
        yy,xx=np.ogrid[-r:r+1,-r:r+1];peak|=(s==nd.maximum_filter(s,footprint=xx*xx+yy*yy<=r*r+.5))&(s>=lo)&(s<up)&veg
    lab,k=nd.label(peak);out=[]
    if k:
        ys,xs=np.round(np.array(nd.center_of_mass(peak,lab,range(1,k+1))).T).astype(int)
        mk=np.ones((H,H),bool);idx=np.zeros((H,H),int);mk[ys,xs]=0;idx[ys,xs]=np.arange(k);dist,(iy,ix)=nd.distance_transform_edt(mk,return_indices=True);own=idx[iy,ix]
        h=nd.maximum_filter(tall,3)[ys,xs];ok=veg&(dist<8)&(tall>.35*h[own]);A=np.bincount(own[ok],minlength=k);rad=np.clip(np.sqrt(A/np.pi)*1.12,1.3,9)
        ring=ok&(dist>1.5)&(dist<3.6);drop=1-np.bincount(own[ring],weights=tall[ring],minlength=k)/np.maximum(np.bincount(own[ring],minlength=k),1)/h
        fir=(drop>.24)&(h/rad>3.1)&(h>7);keep=(h>3.5)&(h<72)&(A>=np.where(h>8,8,4))
        from scipy.spatial import cKDTree
        P=np.c_[xs,ys]
        if keep.sum()>2:keep&=~((cKDTree(P[keep]).query(P,2)[0][:,1]>8)&(h>9)&(rad<3.4)&(h/rad>3.2))   # lamp posts and masts
        W0,N0,w0,_=tile(x,y);R=20037508.342789;M=lambda lo,la:((lo*R/180-W0)/w0*H,(N0-math.log(math.tan((90+la)*math.pi/360))*6378137)/w0*H)
        px=w0/H*math.cos(math.radians(37.82))                      # a pixel, metres
        for q0,q1 in zip(BRIDGE,BRIDGE[1:]):
            (ax,ay),(bx,by)=M(*q0),M(*q1);f=np.clip(((xs-ax)*(bx-ax)+(ys-ay)*(by-ay))/((bx-ax)**2+(by-ay)**2),0,1);keep&=np.hypot(xs-ax-f*(bx-ax),ys-ay-f*(by-ay))*px>=22
        I=np.flatnonzero(keep);I=I[np.argsort(-(h[I]*rad[I])*np.random.default_rng(7).uniform(.3,1,len(I)))]   # the ones that show most first: far off only the first part is drawn
        for i in I:out.append(struct.pack('<HHBB',min(65535,int((xs[i]+.5)/H*65536)),min(65535,int((ys[i]+.5)/H*65536)),min(255,round(h[i]*3)),min(127,round(rad[i]*8))|(128 if fir[i] else 0)))
    return dict(t=t,trees=b''.join(out),roofs=b''.join(roofs),nt=len(out),nr=len(roofs),cmp=cmp)
if __name__=='__main__':
    T=[tuple(t) for t in json.load(open(sys.argv[1]))];os.makedirs(C,exist_ok=True);t0=time.time()
    box=[(a,b-w,a+w,b) for a,b,w,_ in (tile(*t) for t in T)];jobs=[]
    for s in SURVEYS:
        f=f'{C}/{s[:4]}.json'
        if not os.path.exists(f):json.dump(tree(s,box),open(f,'w'))
        h=json.load(open(f));b,w=h['b'],h['w'];K=[(k,*map(int,k.split('-'))) for k in h['k']];per={t:[] for t in T};tot=0
        for k,q,x,y,_ in K:
            z=w/2**q;x0,y0=b[0]+x*z,b[1]+y*z
            for t,(a1,b1,a2,b2) in zip(T,box):
                if x0<a2 and x0+z>a1 and y0<b2 and y0+z>b1:per[t].append(k);tot+=h['k'][k]
        print(s,'depth',h['D'],len(K),'blocks',round(sum(h['k'].values())/1e6),'M points; per tile sum',round(tot/1e6));jobs+=[(*t,s,b,w,ks) for t,ks in per.items() if ks and not(s[0]=='A' and city(*t))]
    jobs=[j for j in jobs if not os.path.exists(f'{C}/{j[2][:4]}_{j[0]}_{j[1]}.npz')];print(len(jobs),'tiles to do',flush=True)
    with ProcessPoolExecutor(4) as p:
        done=0
        for f in p.map(grid,jobs):
            done+=1
            if done%10==0:print(done,'of',len(jobs),round(time.time()-t0),'s',flush=True)
    os.makedirs(OUT,exist_ok=True);tot=[0,0,0]
    for f in os.listdir(OUT):os.remove(os.path.join(OUT,f))
    with ProcessPoolExecutor(3) as p:
        for r in p.map(one,T):
            if not r or not(r['nt'] or r['nr']):continue
            b=struct.pack('<II',r['nr'],r['nt'])+r['roofs']+r['trees'];open(f"{OUT}/{r['t'][0]}_{r['t'][1]}.bin",'wb').write(b);tot[0]+=r['nt'];tot[1]+=r['nr'];tot[2]+=len(b)
            c=np.array(r['cmp']) if r['cmp'] else None;print(r['t'],'trees',r['nt'],'roofs',r['nr'],'' if c is None else f"map off by {np.median(abs(c[:,0]-c[:,1])):.1f} m, >6 m {np.mean(abs(c[:,0]-c[:,1])>6):.0%}",flush=True)
    print('trees, roofs, bytes',tot)
    json.dump({'note':'USGS laser surveys (3DEP, public domain): San Francisco 2023, Golden Gate 2010. Made by tools/make_trees.py','tiles':sorted(f[:-4].replace('_','/') for f in os.listdir(OUT) if f.endswith('.bin'))},open(OUT+'/index.json','w'),separators=(',',':'))
