#!/usr/bin/env python3
"""Builds /sounds from open sample libraries. Usage: build_sounds.py <dir with VSCO-2-CE and VCSL clones> <out>
Finds true pitch, trims, evens out sustain, bakes a clean loop, packs one .bin per instrument."""
import sys, os, re, subprocess, json, io, urllib.request, concurrent.futures as cf
import numpy as np
from scipy.signal import fftconvolve
SRC, OUT = sys.argv[1], sys.argv[2]
ONLY = set(sys.argv[3:])
SR = 44100
NOTE = {'C':0,'C#':1,'Db':1,'D':2,'D#':3,'Eb':3,'E':4,'F':5,'F#':6,'Gb':6,'G':7,'G#':8,'Ab':8,'A':9,'A#':10,'Bb':10,'B':11}
FL='https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/FluidR3_GM/'
V,C='VSCO-2-CE','VCSL'
# id: (name, group, repo, dir, regex(note,[layer]), [soft,loud] layer tags, sustain?, lo, hi, maxsec, stereo, step)
S={
'grand':('Studio Grand','Keys',C,'Chordophones/Zithers/Grand Piano, Steinway B/Sus',r'_([A-G]#?-?\d)_(vl\d)_rr1',['vl2','vl4'],0,24,103,6.5,1,4),
'upright':('Dusty Upright','Keys',C,'Chordophones/Zithers/Upright Piano, Yamaha/Sustains',r'_([A-G]#?-?\d)_(vl\d)_',['vl1','vl3'],0,28,100,5,1,5),
'fmep':('DX Tines','Keys',C,'Electrophones/TX81Z/FM Piano',r'_([A-G]#?-?\d)_(vl\d)',['vl1','vl3'],0,28,100,4,0,4),
'clav':('Clavi','Keys',C,'Electrophones/TX81Z/Clavisynth',r'_([A-G]#?-?\d)_(vl\d)',['vl1','vl3'],0,28,96,3,0,4),
'harpsi':('Harpsichord','Keys',C,'Chordophones/Zithers/Harpsichord, French/Sustains',r'_([A-G]#?-?\d)_(rr1)',['rr1'],0,30,90,4,0,5),
'violin':('Solo Violin','Strings',V,'Strings/Solo Violin/Arco Vib',r'_([A-G]#?-?\d)_([pf])\.',['p','f'],1,55,100,6,0,3),
'violins':('Violin Section','Strings',V,'Strings/Violin Section/susVib',r'_([A-G]#?-?\d)_(v\d)',['v1','v2'],1,55,96,6,1,3),
'violas':('Viola Section','Strings',V,'Strings/Viola Section/susvib',r'_([A-G]#?-?\d)_(v\d)',['v1','v3'],1,48,84,6,1,4),
'cellos':('Cello Section','Strings',V,'Strings/Cello Section/susvib',r'_([A-G]#?-?\d)_(v\d)_1',['v1','v3'],1,36,78,6,1,3),
'contrabass':('Bowed Bass','Strings',V,'Strings/Solo Contrabass/SusNV',r'_([A-G]#?-?\d)_(v\d)_rr1',['v1','v3'],1,24,60,6,0,4),
'pizz':('Pizzicato','Strings',V,'Strings/Violin Section/Pizz',r'_([A-G]#?-?\d)_(v\d)_rr1',['v1','v2'],0,55,96,1.6,1,3),
'upbass':('Upright Bass','Bass',V,'Strings/Solo Contrabass/Pizz',r'_([A-G]#?-?\d)_(v\d)_rr1',['v1','v3'],0,24,62,2.6,0,3),
'harp':('Concert Harp','Strings',V,'Strings/Harp',r'_([A-G]#?-?\d)_(m?[fp])',None,0,28,103,4,0,4),
'flute':('Flute','Winds',V,'Woodwinds/Flute/susNV',r'_([A-G]#?-?\d)_(v\d)_1',['v1','v3'],1,60,96,5,0,3),
'clarinet':('Clarinet','Winds',V,'Woodwinds/Clarinet/susLong',r'_([A-G]#?-?\d)_(v\d)_rr1',['v1','v3'],1,50,90,5,0,3),
'oboe':('Oboe','Winds',V,'Woodwinds/Oboe/Sus',r'_([A-G]#?-?\d)_(v\d)_',['v1','v3'],1,58,90,5,0,3),
'bassoon':('Bassoon','Winds',V,'Woodwinds/Bassoon/sus',r'_([A-G]#?-?\d)_(v\d)_1',['v1','v2'],1,34,72,5,0,4),
'recorder':('Recorder','Winds',C,'Aerophones/Edge-blown Aerophones/Baroque Alto Recorder/Sustain',r'_([A-G]#?-?\d)_(rr1)',['rr1'],1,65,88,4,0,3),
'ocarina':('Ocarina','Winds',C,'Aerophones/Edge-blown Aerophones/Ocarina, Typical/Sustains/Sus',r'_([A-G]#?-?\d)(\.)',['.'],1,68,88,4,0,3),
'tenorsax':('Tenor Sax','Winds',C,'Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato',r'Main_([A-G]#?-?\d)_(vl\d)',['vl2','vl3'],1,44,82,5,0,3),
'sopsax':('Soprano Sax','Winds',C,'Aerophones/Reed Aerophones/Saxello/Non-Vibrato',r'_([A-G]#?-?\d)_(vl\d)',['vl2','vl3'],1,56,90,5,0,3),
'harmonica':('Harmonica','Winds',C,'Aerophones/Free Aerophones/Harmonica-Hohner-Super64/Sustains/Normal',r'_([A-G]#?-?\d)(\.)',['.'],1,48,96,4,0,3),
'trumpet':('Trumpet','Brass',V,'Brass/Trumpet/sus',r'_([A-G]#?-?\d)_(v\d)_rr1',['v1','v3'],1,52,86,5,0,3),
'mutetpt':('Muted Trumpet','Brass',V,'Brass/Trumpet/harmonM-sus',r'_([A-G]#?-?\d)_(v\d)',['v1','v3'],1,52,86,5,0,3),
'trombone':('Trombone','Brass',V,'Brass/Tenor Trombone/sus',r'_([A-G]#?-?\d)_(v\d)_1',['v1','v3'],1,34,72,5,0,3),
'horn':('French Horn','Brass',V,'Brass/F Horn/sus',r'_([A-G]#?-?\d)_(v\d)_1',['v1','v3'],1,34,77,5,0,3),
'tuba':('Tuba','Brass',V,'Brass/Tuba/sus',r'_([A-G]#?-?\d)_(v\d)_rr1',['v1','v3'],1,26,60,5,0,4),
'glock':('Glockenspiel','Mallets',C,'Idiophones/Struck Idiophones/Glockenspiel',r'_([A-G]#?-?\d)_(\w+?)[_.]',None,0,72,110,2.6,0,4),
'marimba':('Marimba','Mallets',C,'Idiophones/Struck Idiophones/Marimba',r'_([A-G]#?-?\d)_(\w+?)_',['soft','loud'],0,40,96,2.2,0,4),
'vibes':('Vibraphone','Mallets',C,'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets',r'_([A-G]#?-?\d)_(v\d)_',['v1','v2'],0,50,90,4.5,0,4),
'xylo':('Xylophone','Mallets',C,'Idiophones/Struck Idiophones/Xylophone/Medium Mallets',r'_([A-G]#?-?\d)_(\w+?)[_.]',None,0,60,108,1.4,0,4),
'tubular':('Tubular Bells','Mallets',C,'Idiophones/Struck Idiophones/Tubular Bells 1',r'_([A-G]#?-?\d)_(p+|f+)_',['p','f'],0,55,82,5,0,3),
'kalimba':('Kalimba','World',C,'Idiophones/Plucked Idiophones/Kalimba, Kenya',r'_([A-G]#?-?\d)_(k\d+)_',None,0,50,86,2.4,0,2),
'dantranh':('Dan Tranh','World',C,'Chordophones/Zithers/Dan Tranh/Normal',r'^([A-G]#?-?\d)_(f+|mf)_',['mf','ff'],0,40,88,3.5,0,4),
'strumstick':('Strumstick','World',C,'Chordophones/Composite Chordophones/Strumstick/Finger',r'_([A-G]#?-?\d)_(\w+?)[_.]',None,0,50,86,3,0,3),
'balafon':('Balafon','World',C,'Idiophones/Struck Idiophones/Balafon/Traditional Mallet',r'_([A-G]#?-?\d)_(\w+?)[_.]',None,0,45,86,1.5,0,3),
}
F={ # Fluid R3 (CC-BY 3.0)
'rhodes':('Electric Piano','Keys','electric_piano_1',0,28,96,4),
'nylon':('Nylon Guitar','Guitar','acoustic_guitar_nylon',0,40,84,4),
'steel':('Steel Guitar','Guitar','acoustic_guitar_steel',0,40,84,4),
'cleangtr':('Clean Electric','Guitar','electric_guitar_clean',0,40,86,4),
'mutegtr':('Muted Electric','Guitar','electric_guitar_muted',0,40,80,1.2),
'drivegtr':('Overdriven Guitar','Guitar','overdriven_guitar',1,40,86,4),
'distgtr':('Distortion Guitar','Guitar','distortion_guitar',1,40,86,4),
'fingerbass':('Finger Bass','Bass','electric_bass_finger',0,28,62,4),
'pickbass':('Pick Bass','Bass','electric_bass_pick',0,28,62,4),
'slapbass':('Slap Bass','Bass','slap_bass_1',0,28,62,3),
'fretless':('Fretless Bass','Bass','fretless_bass',0,28,62,4),
'choir':('Choir Aahs','Voice','choir_aahs',1,48,84,4),
'oohs':('Voice Oohs','Voice','voice_oohs',1,48,84,4),
'organ':('Drawbar Organ','Keys','drawbar_organ',1,36,96,4),
'sitar':('Sitar','World','sitar',0,48,84,4),
'koto':('Koto','World','koto',0,48,88,3),
'shaku':('Shakuhachi','World','shakuhachi',1,55,88,4),
'pan':('Pan Flute','World','pan_flute',1,60,96,4),
'steeldrum':('Steel Drums','World','steel_drums',0,52,88,2.5),
'altosax':('Alto Sax','Winds','alto_sax',1,49,84,4),
'musicbox':('Music Box','Mallets','music_box',0,60,100,3),
}
def sh(*a,inp=None): return subprocess.run(a,input=inp,capture_output=True,check=True).stdout
def dec(b,ch): 
    x=np.frombuffer(sh('ffmpeg','-v','error','-i','pipe:0','-f','f32le','-ar',str(SR),'-ac',str(ch),'pipe:1',inp=b),dtype='<f4')
    return x.reshape(-1,ch).astype(np.float64)
def enc(x,br):
    return sh('ffmpeg','-v','error','-f','f32le','-ar',str(SR),'-ac',str(x.shape[1]),'-i','pipe:0','-c:a','libmp3lame','-b:a',br,'-write_xing','1','-id3v2_version','0','-f','mp3','pipe:1',inp=x.astype('<f4').tobytes())
def blob(repo,path): return sh('git','-C',os.path.join(SRC,repo),'show','HEAD:'+path)
def nn(s): m=re.match(r'([A-G][#b]?)(-?\d)',s); return NOTE[m[1]]+12*(int(m[2])+1)
def f0(x,guess,free=False):
    """pitch near guess (midi) in any of +-2 octaves; returns float midi"""
    m=x.mean(1); n=len(m); a=int(min(n*0.25,0.25*SR)); w=m[a:a+16384]
    if len(w)<4096: w=m[:8192]
    w=w-w.mean(); N=len(w); W=N//2
    f=np.fft.rfft(w,2*N); ac=np.fft.irfft(f*np.conj(f))[:W]
    cs=np.concatenate([[0],np.cumsum(w*w)]); t=np.arange(W)
    e=cs[N-t]-cs[0]+cs[N]-cs[t]; nsdf=2*ac/np.maximum(e,1e-12)
    best=None
    for o in ([0] if free is None else [-24,-12,0,12,24]):
        g=guess+o; p=SR/(440*2**((g-69)/12))
        if p*1.06>W-2 or p<8: continue
        lo,hi=int(p/1.045),int(p*1.045)+2; k=lo+int(np.argmax(nsdf[lo:hi])); v=nsdf[k]
        if 0<k<W-1:
            y0,y1,y2=nsdf[k-1:k+2]; d=(y0-y2)/(2*(y0-2*y1+y2)+1e-12)
        else: d=0
        d=float(np.clip(d,-1,1))
        midi=69+12*np.log2(SR/(k+d)/440)
        best=(best or [])+[(v,midi)]
    if not best: return guess,0
    top=max(b[0] for b in best)
    # smallest period that is near top = true pitch
    c=[b for b in best if b[0]>top-0.06]; c.sort(key=lambda b:-b[1]); return c[0][1],c[0][0]
def smooth_rms(m,win):
    k=np.hanning(win); k/=k.sum(); return np.sqrt(np.maximum(fftconvolve(m*m,k,'same'),1e-12))
def trim(x):
    m=np.abs(x).max(1); pk=m.max(); i=int(np.argmax(m>pk*0.02)); return x[max(0,i-int(.004*SR)):]
def loopify(x,root,maxs):
    m=x.mean(1); r=smooth_rms(m,int(.09*SR)); pk=r.max()
    on=np.where(r>pk*0.35)[0]; end=on[-1]; att=min(int(.35*SR),end//4)
    end=min(end,int(maxs*SR)); 
    if end-att<int(.7*SR): att=end//5
    tgt=np.median(r[att:end]); g=np.ones(len(m)); slow=smooth_rms(m,int(.35*SR))
    g[att:]=np.clip((tgt/np.maximum(slow[att:],tgt*.1)),.4,2.5)**.85
    ramp=int(.15*SR); g[att:att+ramp]=1+(g[att:att+ramp]-1)*np.linspace(0,1,ramp)
    x=x*g[:,None]; m=x.mean(1)
    P=SR/(440*2**((root-69)/12)); xf=int(min(.12*SR,(end-att)*.18)); W=2048
    best=(-9,0,0); e0=end-xf//4
    for e in np.linspace(att+(end-att)*.75,e0-W,14).astype(int):
        ref=m[e-W:e+W]; er=np.sqrt((ref**2).sum())+1e-9
        a=att+xf+W; b=int(e-max(.45*SR,(end-att)*.35))
        if b<=a+8: continue
        seg=m[a-W:b+W]; cc=fftconvolve(seg,ref[::-1],'valid'); en=np.sqrt(np.maximum(fftconvolve(seg**2,np.ones(2*W),'valid'),1e-12))
        nc=cc/(en*er); k=int(np.argmax(nc)); 
        if nc[k]>best[0]: best=(float(nc[k]),a+k,int(e))
    q,s,e=best
    if s==0: return x,None,0
    t=np.linspace(0,1,xf)[:,None]; c=max(0,min(1,q))
    # less overlap gain when loop is well matched
    fi,fo=t**(1-.5*(1-c)),(1-t)**(1-.5*(1-c))
    y=x[:e].copy(); y[e-xf:e]=x[e-xf:e]*fo+x[s-xf:s]*fi
    y=np.concatenate([y,y[s:s+3500]]); return y,(s,e),q
def process(item):
    iid,k,layer,getter,sus,maxs,ch,trust=item
    x=trim(dec(getter(),ch)); root,conf=f0(x,k,trust)
    lp=None;q=0
    if sus: x,lp,q=loopify(x,root,maxs)
    else:
        n=min(len(x),int(maxs*SR)); x=x[:n].copy(); f=min(n//3,int(.5*SR)); x[-f:]*=(np.cos(np.linspace(0,np.pi,f))*.5+.5)[:,None]
    m=x.mean(1); r=smooth_rms(m,int(.05*SR)).max() if len(m)>4410 else np.abs(m).max()
    g=min(.18/max(r,1e-6),.97/np.abs(x).max()); x=x*g
    if sus: 
        rr=np.sqrt((x.mean(1)[lp[0]:lp[1]]**2).mean()) if lp else r*g
    else: rr=r*g
    return dict(k=round(float(root),3),n=k,layer=layer,loop=lp,q=round(q,3),conf=round(float(conf),2),gain=round(float(.18/max(rr,.03)),3),data=enc(x,'128k' if ch==2 else '88k'),dur=len(x)/SR)
def thin(ks,step,lo,hi):
    ks=sorted(ks); out=[]
    for k in ks:
        if not out or k-out[-1]>=step: out.append(k)
    return out
index={}
def build(iid,meta,items,sus,lic):
    with cf.ThreadPoolExecutor(6) as ex: res=list(ex.map(process,items))
    if lic=='CC0':  # one octave offset for the whole instrument
        off=12*round(float(np.median([r['k']-r['n'] for r in res if r['conf']>.6]))/12)
        for r in res:
            r['k']-=12*round((r['k']-(r['n']+off))/12)
            if r['conf']<.6: r['k']=r['n']+off
            r['k']=round(r['k'],3)
    else:
        for r in res: r['k']=r['n']
    res.sort(key=lambda r:(r['k'],r['layer'])); bin=io.BytesIO(); zs=[]
    # group by nominal note
    by={}
    for r in res: by.setdefault(r['n'],[]).append(r)
    lows=[]
    for n,rs in by.items():
        rs.sort(key=lambda r:r['layer']); ls=[]
        for r in rs:
            o=bin.tell(); bin.write(r['data']); d=dict(o=o,n=len(r['data']),k=r['k'],g=r['gain'])
            if r['loop']: d['l']=[round(r['loop'][0]/SR,6),round(r['loop'][1]/SR,6)]
            ls.append(d)
            if r['conf']<.6 or (sus and r['q']<.55): lows.append((n,r['layer'],r['conf'],r['q'],r['k']))
        zs.append(dict(k=round(ls[0]['k']),z=ls))
    zs.sort(key=lambda z:z['k'])
    open(f'{OUT}/{iid}.bin','wb').write(bin.getvalue())
    index[iid]=dict(name=meta[0],group=meta[1],sus=sus,size=bin.tell(),lic=lic,zones=zs)
    print(iid,len(res),'smp',bin.tell()//1024,'KB keys',[z['k'] for z in zs],'WARN' if lows else '',lows[:6],flush=True)
    json.dump(index[iid],open(f'{OUT}/{iid}.part.json','w'),separators=(',',':'))
trees={r:sh('git','-C',os.path.join(SRC,r),'ls-tree','-r','--name-only','-z','HEAD').decode().split('\0') for r in (V,C)}
for iid,(name,grp,repo,d,rx,tags,sus,lo,hi,maxs,st,step) in S.items():
    if ONLY and iid not in ONLY: continue
    fs={}
    for p in trees[repo]:
        if not p.startswith(d+'/') or not p.lower().endswith('.wav') or '/' in p[len(d)+1:]: continue
        m=re.search(rx,os.path.basename(p))
        if m: fs.setdefault(nn(m[1]),{}).setdefault(m[2],p)
    if not fs: print('NONE',iid,[p for p in trees[repo] if p.startswith(d)][:3]); continue
    items=[]
    for k in thin(fs,step,lo,hi):
        L=fs[k]; ts=sorted(L)
        if tags is None: pick=[L[ts[len(ts)//2]]]
        else:
            def near(t,L=L,ts=ts):
                if t in L: return L[t]
                if t[0] in 'pf': c=[u for u in ts if u[0]==t[0]]; return L[c[-1]] if c else L[ts[0]]
                return L[ts[0]] if t==tags[0] else L[ts[-1]]
            pick=list(dict.fromkeys(near(t) for t in tags))
        for i,p in enumerate(pick): items.append((iid,k,i,(lambda p=p,repo=repo:blob(repo,p)),sus,maxs,2 if st else 1,False))
    try: build(iid,(name,grp),items,sus,'CC0')
    except Exception as e: print('FAIL',iid,repr(e)[:300])
names=['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']
def get(u):
    for i in range(4):
        try: return urllib.request.urlopen(u,timeout=40).read()
        except Exception as e: err=e
    raise err
for iid,(name,grp,fd,sus,lo,hi,maxs) in F.items():
    if ONLY and iid not in ONLY: continue
    step=4 if grp in('Guitar','Voice','Bass') else 5
    items=[(iid,k,0,(lambda k=k,fd=fd:get(f'{FL}{fd}-mp3/{names[k%12]}{k//12-1}.mp3')),sus,maxs,1,None) for k in range(lo,hi+1,step)]
    try: build(iid,(name,grp),items,sus,'CC-BY 3.0 (Fluid R3)')
    except Exception as e: print('FAIL',iid,repr(e)[:300])

# merge parts
import glob
parts={os.path.basename(p)[:-10]:json.load(open(p)) for p in glob.glob(OUT+'/*.part.json')}
order=[*S,*F]; json.dump({k:parts[k] for k in order if k in parts},open(OUT+'/index.json','w'),separators=(',',':'))
