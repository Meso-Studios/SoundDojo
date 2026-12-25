#!/usr/bin/env python3
"""Builds drum packs in /packs from VSCO/VCSL (CC0). Usage: build_drums.py <src> <out>"""
import sys,os,subprocess,json,io
import numpy as np
from scipy.signal import butter,sosfilt,fftconvolve
SRC,OUT=sys.argv[1:3]; SR=44100
sh=lambda *a,inp=None:subprocess.run(a,input=inp,capture_output=True,check=True).stdout
M='Membranophones/Struck Membranophones/';I='Idiophones/Struck Idiophones/'
def load(p,mx):
    b=sh('git','-C',SRC+'/VCSL','show','HEAD:'+p+'.wav')
    x=np.frombuffer(sh('ffmpeg','-v','error','-i','pipe:0','-f','f32le','-ar',str(SR),'-ac','1','pipe:1',inp=b),dtype='<f4').astype(float)
    pk=abs(x).max(); i=int(np.argmax(abs(x)>pk*.03)); x=x[max(0,i-60):][:int(mx*SR)].copy(); f=len(x)//3; x[-f:]*=np.linspace(1,0,f)**1.5
    return x/abs(x).max()
def enc(x): return sh('ffmpeg','-v','error','-f','f32le','-ar',str(SR),'-ac','1','-i','pipe:0','-c:a','libmp3lame','-b:a','112k','-write_xing','1','-id3v2_version','0','-f','mp3','pipe:1',inp=x.astype('<f4').tobytes())
def filt(x,f,t,q=2): return sosfilt(butter(q,f,t,fs=SR,output='sos'),x)
def pitch(x,r): n=int(len(x)/r); return np.interp(np.arange(n)*r,np.arange(len(x)),x)
def punch(x,a,d=.03):
    e=1+a*np.exp(-np.arange(len(x))/(d*SR)); return x*e
def norm(x,p=.95): return x/abs(x).max()*p
def sat(x,g): return np.tanh(x*g)/np.tanh(g)
rng=np.random.default_rng(4)
ir=rng.normal(size=int(.45*SR))*np.exp(-np.arange(int(.45*SR))/(.085*SR)); ir=filt(ir,[250,7500],'band'); ir/=np.sqrt((ir**2).sum())
def room(x,w): y=np.concatenate([x,np.zeros(len(ir))]); return norm(y+w*fftconvolve(y,ir)[:len(y)])
# slot -> (file, max sec)
A={'kick':(M+'Bass Drum 1/BDrumNew_hit_v7_rr1_Sum',.9),'kick2':(M+'Bass Drum 1/BDrumNew_hit_v5_rr1_Sum',.7),'snare':(M+'Snare Drum, Modern 1/Snare2_HitSN_v6_rr1_Mid',.7),
'snare2':(M+'Snare Drum, Modern 2/Snare3M_HitSN_v5_rr1_Mid',.7),'rim':(M+'Snare Drum, Modern 2/Snare3M_Xstick_v2_rr1_Mid',.4),'clap':(I+'Claps/Clap_rr1',.6),
'hat':(I+'Hi-Hat Cymbal/HiHat_HitC_v3_rr1_Mid',.25),'ohat':(I+'Hi-Hat Cymbal/HiHat_HitO_rr1_Mid',1.1),'phat':(I+'Hi-Hat Cymbal/HiHat_Close_rr1_Mid',.3),
'tomL':(M+'Tom 2/Stick/TomL_HitS_v4_rr1_Mid',1.0),'tomH':(M+'Tom 1/Stick/TomH_HitS_v4_rr1_Mid',.9),'crash':(I+'Suspended Cymbal 1/susCymb1_hit_stick_f1',2.8),
'ride':(I+'Suspended Cymbal 2/susCymb2_hit_stick_mf1',1.8),'perc':(I+'Cowbells/Cowbell1_Normal_v3_rr1_Mid',.6),'tamb':(I+'Tambourine 1/Tamb1_Hit_v2_rr1_Mid',.5),'shaker':(I+'Shaker, Small/Mid_ShakerDouble_Down_rr1',.3)}
W={'kick':(M+'Conga/Conga_HitN_v3_rr1_Sum',.8),'kick2':(M+'Bass Drum 2/bassdrum_hit_f',1.6),'snare':(M+'Conga/Quinto_HitN_v2_rr1_Sum',.6),'snare2':(M+'Conga/Quinto_HitFM1_v2_rr1_Sum',.4),
'rim':(I+'Claves/Claves1_Hit_v3_rr1_Mid',.4),'clap':(I+'Claps/SoloClap_vl4',.4),'hat':(I+'Shaker, Small/Mid_ShakerHighFaster_Down_rr1',.25),'ohat':(I+'Tambourine 1/Tamb1_Shake_rr1_Mid',.6),
'phat':(I+'Cabasa/*',.4),'tomL':(M+'Darbuka/Darbuka_1_hit_vl2_rr1',.8),'tomH':(M+'Bongos/BongoH_Hit1_v3_rr1_Mid',.5),'crash':(I+'Gong 1/*',3),
'ride':(I+'Triangles/Triangle1_Hit_v2_rr1_Mid',2.2),'perc':(I+'Agogo Bells/Agogo_High_v3_rr1_Mid',.7),'tamb':(I+'Guiro/*',.6),'shaker':(I+'Sleigh Bells/*',.6)}
C={'kick':(I+'Cajon/Cajon_hit1_fff_rr1',.6),'kick2':(I+'Cajon/Cajon_hit1_f_rr1',.6),'snare':(I+'Cajon/Cajon_hit2_f_rr1',.5),'snare2':(I+'Cajon/Cajon_hit3_f_rr1',.5),
'rim':(I+'Woodblock/wood_click_ff',.3),'clap':(I+'Claps/Clap_rr3',.5),'hat':(I+'Shaker, Small/Mid_ShakerDouble_Up_rr1',.25),'ohat':(I+'Shaker, Small/Mid_ShakerDouble_Down_rr2',.35),'phat':(I+'Shaker, Large/*',.4),
'tomL':(M+'Bongos/BongoL_Hit1_v3_rr1_Mid',.5),'tomH':(M+'Bongos/BongoH_Hit1_v3_rr2_Mid',.5),'crash':(I+'Suspended Cymbal 2/susCymb2_hit_mp1',2.6),'ride':(I+'Finger Cymbals/*',1.8),
'perc':(I+'Cowbells/Cowbell2_Muted_v3_rr1_Mid',.4),'tamb':(I+'Tambourine 2/*',.5),'shaker':(I+'Shaker, Small/Mid_ShakerLowFaster_Down_rr1',.3)}
tree=sh('git','-C',SRC+'/VCSL','ls-tree','-r','--name-only','-z','HEAD').decode().split('\0')
def res(p):
    if p+'.wav' in tree: return p
    d=p.rsplit('/',1)[0]+'/'; c=[t for t in tree if t.startswith(d) and t.endswith('.wav') and '/' not in t[len(d):]]
    if not p.endswith('*'): print('sub',p)
    h=[t for t in c if 'oll' not in t] or c; return h[len(h)//2][:-4]
raw={n:{k:load(res(f),m) for k,(f,m) in K.items()} for n,K in dict(A=A,W=W,C=C).items()}
def vinyl(n): return filt(rng.normal(size=n)*.006+(rng.random(n)>.9997)*rng.normal(size=n)*.25,[400,6000],'band')
def lofi(k,x):
    x=pitch(x,.86 if k!='hat' else .8); x=sat(punch(x,.6),2.4); x=np.round(x*48)/48; x=filt(filt(x,6800,'low'),45,'high'); return norm(x+vinyl(len(x))*np.linspace(1,0,len(x)))
def boom(k,x):
    if k.startswith('kick'): t=np.arange(int(.38*SR))/SR; s=np.sin(2*np.pi*(52*t+5*(1-np.exp(-t*38))))*np.exp(-t*8.5); n=min(len(x),len(s)); y=x[:n]*.55+s[:n]
    elif k.startswith('snare'): x=pitch(x,.92); y=room(x,.25)[:int(.42*SR)]; y[-4000:]*=np.linspace(1,0,4000)
    else: y=x
    y=sat(punch(y,1.1,.015),2.8); y=np.round(y*300)/300; return norm(filt(y,11000,'low'))
def phonk(k,x):
    if k.startswith('kick'): t=np.arange(int(.6*SR))/SR; y=np.sin(2*np.pi*(46*t+7*(1-np.exp(-t*30))))*np.exp(-t*5); y[:len(x)]+=x[:len(y)]*.4
    elif k=='perc':
        t=np.arange(int(.5*SR))/SR; y=(np.sign(np.sin(2*np.pi*587*t))+np.sign(np.sin(2*np.pi*845*t)))*np.exp(-t*9); y=filt(y,[500,5000],'band')
    else: y=pitch(x,.94)
    return norm(filt(sat(y,5),30,'high'))
def dub(k,x): return norm(sat(room(pitch(x,.9),.7),1.6))
P={
'live-room':('Live Room Kit','Real studio kit. Big and open.','Drums','#ff9d3c',{k:norm(sat(punch(room(x,.16 if k in('kick','snare','snare2','tomL','tomH','clap') else .05),.5 if 'k' in k else .15),1.3)) for k,x in raw['A'].items()}),
'dusty-breaks':('Dusty Breaks','Boom bap hits. Hard knock, old tape.','Hip hop','#c98b5a',{k:boom(k,x) for k,x in raw['A'].items()}),
'tape-lofi':('Tape Lofi','Soft, slow, warm. Hiss on top.','Lofi','#8fb39a',{k:lofi(k,x) for k,x in raw['A'].items()}),
'night-phonk':('Night Phonk','Loud drums. Cowbell. Clip.','Phonk','#b85cff',{k:phonk(k,x) for k,x in raw['A'].items()}),
'world-hands':('World Hands','Congas, darbuka, bells, shakers.','World','#ffcf4a',{k:norm(room(x,.12)) for k,x in raw['W'].items()}),
'cajon-session':('Cajon Session','Unplugged groove kit.','Acoustic','#d9764a',{k:norm(room(punch(x,.4),.1)) for k,x in raw['C'].items()}),
'dub-chamber':('Dub Chamber','Wet, deep, dark hits.','Dub','#3fb7a5',{k:dub(k,x) for k,x in raw['W'].items()}),
}
os.makedirs(OUT,exist_ok=True)
meta=[]
for pid,(name,desc,tag,col,kit) in P.items():
    b=io.BytesIO(); s={}
    for k,x in kit.items(): d=enc(x); s[k]=[b.tell(),len(d)]; b.write(d)
    open(f'{OUT}/{pid}.bin','wb').write(b.getvalue()); meta.append(dict(id=pid,kind='kit',name=name,desc=desc,tag=tag,color=col,size=b.tell(),files=s,lic='CC0')); print(pid,b.tell()//1024,'KB')
json.dump(meta,open(OUT+'/kits.json','w'),separators=(',',':'))
