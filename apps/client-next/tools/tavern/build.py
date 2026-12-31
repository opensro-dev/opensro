# The Black Gull, front faces the river. Model coordinates are right, up, forward.
import bpy, sys, random, struct
from math import sin, cos, pi, sqrt
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree
out,asset=map(Path,sys.argv[sys.argv.index("--")+1:])
out.mkdir(parents=True,exist_ok=True)
asset.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
rng=random.Random(606)
oak,trim,wood,dark=0x863e2a,0xc17e44,0x742a20,0x401f1a
slate,stone,iron,linen=0x3e5152,0x968473,0x302b32,0xffdb94
gold,red,glass,lit=0xe6a43b,0x982e27,0x23726a,0xffae38
verts,faces,tints=[],[],[]
def shade(c,k):
    return sum(min(255,round(((c>>i)&255)*k))<<i for i in (0,8,16))
def face(c,*points):
    faces.append(tuple(range(len(verts),len(verts)+len(points))))
    verts.extend((x,-z,y) for x,y,z in points)
    tints.append(c)
def box(x,y,z,w,h,d,c):
    a,b=x-w/2,x+w/2
    l,r=z-d/2,z+d/2
    for v in (y,y+h):
        face(c,(a,v,l),(a,v,r),(b,v,r),(b,v,l))
    for u in (a,b):
        face(c,(u,y,l),(u,y+h,l),(u,y+h,r),(u,y,r))
    for v in (l,r):
        face(c,(a,y,v),(a,y+h,v),(b,y+h,v),(b,y,v))
def rod(a,b,r,c,n=8,end=None):
    a,b=Vector(a),Vector(b)
    axis=(b-a).normalized()
    u=axis.orthogonal().normalized()
    v=axis.cross(u)
    rings=[[p+k*(u*cos(i*2*pi/n)+v*sin(i*2*pi/n)) for i in range(n)] for p,k in [(a,r),(b,end if end!=None else r)]]
    lo,hi=rings
    for i in range(n):
        face(c,lo[i-1],lo[i],hi[i],hi[i-1])
    face(c,*lo[::-1])
    face(c,*hi)
def post(x,y,z,r,h,c,n=10,end=None):
    rod((x,y,z),(x,y+h,z),r,c,n,end)
def line(a,b,r=.75,c=dark):
    rod(a,b,r,c,6)
def barrel(x,y,z,r=4):
    for h,k,b in [(0,.87,1),(1,1,.87)]:
        post(x,y+h*r*1.25,z,r*k,1.25*r,oak,14,r*b)
    for h in [.15,.62,1.88,2.35]:
        post(x,y+h*r,z,r*(1.045-.10*abs(h-1.25)),.52,iron,14)
    post(x,y+2.5*r,z,.74*r,.12,trim)
    post(x+r*.36,y+2.5*r,z,.54,.27,dark)
def wheel(x,y,z,r):
    for i in range(10):
        def p(j,k):
            a=j*pi/5
            return (x+sin(a)*k*r,y+cos(a)*k*r,z)
        line(p(i,1),p(i+1,1),.68,trim)
        line(p(i,0),p(i,1.24),.4,oak)
        line(p(i,1.13),p(i,1.3),.65,gold)
    rod((x,y,z-1),(x,y,z+1),1.65,gold)
def skull(x,y,z,k):
    def p(a,b,d=0): return (x+a*k,y+b*k,z+d*k)
    for s in [-1,1]:
        line(p(-5,4*s),p(5,-4*s),.49*k,linen)
        for u in [-1,1]:
            rod(p(5*u,-4*s*u,-.2),p(5*u,-4*s*u,.2),.9*k,linen)
    rod(p(0,1,.25),p(0,1,.55),3.7*k,linen,12)
    for s in [-1,1]:
        rod(p(s*1.55,1,.55),p(s*1.55,1,.77),1.08*k,iron,9)
        box(x+s*k,y-3.1*k,z+.62*k,1.6*k,2*k,.3*k,linen)
    face(iron,p(0,.35,.8),p(-.6,-1,.8),p(.6,-1,.8))
# Pack four original surface maps into one atlas for the game's single draw.
import numpy as np
def surface_map():
    randoms=np.random.default_rng(413)
    y,x=np.mgrid[:512,:512]/512
    def noise(w,h):
        a=randoms.normal(size=(h+1,w+1))
        u,v=x*w,y*h
        j,i=v.astype(int),u.astype(int)
        s,t=u-i,v-j
        return (a[j,i]*(1-s)+a[j,i+1]*s)*(1-t)+(a[j+1,i]*(1-s)+a[j+1,i+1]*s)*t
    dust=noise(512,512)
    age=noise(8,8)
    warp=y+.014*noise(4,7)+.003*noise(21,27)
    knots=0
    for u,v in ((.22,.65),(.71,.34)):
        d=np.sqrt((x-u)**2*80+(y-v)**2*180)
        warp+=.047*np.exp(-d*d)
        knots+=(.17+.11*np.sin(41*d))*np.exp(-7*d*d)
    def tint(value,rgb):
        return value[:,:,None]*np.asarray(rgb)
    # Broken lacquer, long pores and darker latewood at the edges of rings.
    phase=250*warp+noise(4,29)
    pores=noise(9,201)
    grain=np.sin(phase)
    timber=.86+.054*pores+.029*dust+.055*grain-.15*np.maximum(grain,0)**9+.047*age+.058*noise(3,34)-knots
    timber+=.038*np.cos(phase*3+pores)-.14*np.maximum(0,-pores-1.25)
    timber=tint(timber,(1.04,.985,.94))+tint(np.maximum(0,pores-1.05),(.045,.065,.09))
    # Mineral seams and small chips in the dressed courtyard stone.
    seam=noise(6,5)+.24*noise(27,24)+.06*noise(100,91)
    rock=.84+.075*age+.066*noise(24,24)+.052*noise(72,72)+.047*dust-.15*(noise(140,140)>1.25)
    rock+=.068*np.exp(-45*seam**2)-.14*np.exp(-190*(seam-.11)**2)
    rock=tint(rock,(.98,.995,1.02))+tint(age,(.028,.01,-.02))
    # Woven lozenges with an eight-petal flower in each brocade repeat.
    u=(x*6+.5)%1-.5
    v=(y*6+.5)%1-.5
    radius=np.hypot(u,v)
    petal=.21+.072*np.cos(8*np.arctan2(v,u))
    flower=np.exp(-((radius-petal)/.025)**2)+np.exp(-(radius/.075)**2)
    diamonds=np.exp(-((abs(u)+abs(v)-.5)/.022)**2)
    silk=.862+.034*age+.058*np.sin(x*814)*np.cos(y*814)+.035*dust+.047*np.cos(y*175)
    silk=tint(silk,(1,.977,.956))+tint(flower+diamonds,(.115,.08,.019))-tint((radius<petal),(.045,.058,.068))
    # Keep brass and iron out of the painted half of the glaze tile.
    shine=.89+.038*age+.02*dust+.065*np.cos(x*26)+.035*noise(4,63)
    shine+=.11*np.exp(-((x-.76)*26)**2)
    glaze=tint(shine,(.98,1,1))
    # Cobalt scallops with a narrow second brush stroke under each arc.
    a=x*8
    b=y*6+.018*noise(17,11)
    arc=(b+.31*np.cos(2*pi*a))%1
    pigment=np.exp(-((arc-.42)/.081)**2)+.68*np.exp(-((arc-.57)/.035)**2)
    glaze-=tint(pigment*(x<.5),(.43,.29,.098))
    field=np.concatenate((np.concatenate((timber,rock),1),np.concatenate((silk,glaze),1)),0)
    pixels=np.ones((1024,1024,4),dtype=np.float32)
    pixels[:,:,:3]=np.clip(field,.18,1)**2.2
    return pixels
atlas=surface_map()
def texture_image():
    image=bpy.data.images.new("Black Gull | timber, stone, silk, glaze",atlas.shape[1],atlas.shape[0],alpha=False)
    image.pixels.foreach_set(atlas.ravel())
    image.filepath_raw=str(asset.with_name("black-gull-surfaces.png"))
    image.file_format='PNG'
    image.save()
    image.pack()
    return image

def panel_uv(f,c):
    # Project along the face's longest edge so posts and planks follow the grain.
    pts=[verts[i] for i in f.vertices]
    if f.index in tread_grain:
        # A tread is a single board split for lighting. Both halves sample
        # the same grain at the midpoint, including the brass edge.
        a,origin=tread_grain[f.index]
        return [(.012+(z-36)*.476/12,origin+(x-a)*.0476) for x,z,_ in pts]
    axes=sorted(range(3),key=lambda j:max(p[j] for p in pts)-min(p[j] for p in pts),reverse=True)
    kind=2 if c in (red,lit,linen,silk,paper,scarlet) else 3 if c in (jade,gold,iron,glass,china,indigo) else 1 if c in mineral else 0
    bounds=[]
    for axis,corner in zip(axes[:2],(kind%2,kind//2)):
        a=min(p[axis] for p in pts)
        size=max(p[axis] for p in pts)-a
        ceramic=c in (china,jade,indigo)
        narrow=kind==3 and not bounds
        extent=.226 if narrow else .476
        origin=corner*.5+.012+(.25 if narrow and not ceramic else 0)
        scale=min(extent/max(size,.001),.476/(10 if kind==0 else 2.8 if ceramic else 6))
        bounds.append((axis,origin+rng.random()*(extent-size*scale)-a*scale,scale))
    return [(u+x*p[i],v+y*p[j]) for p in pts for (i,u,x),(j,v,y) in [bounds]]

# Tea house joinery, warm rice paper and cinnabar silk.
oak,trim,wood,dark=0x9b6240,0xc3894e,0x71402d,0x432524
paper,silk,scarlet,jade,china,indigo=0xffe6ae,0xa21c21,0xf34319,0x497c67,0xede8cf,0x264b69
slate,red,lit=0x3e5253,0x931c1b,0xffbb5c
mineral={stone,slate,0x526566,0x303d40}
lamps=[]
tread_grain={}
def tiles(x,y,z,n,m,w,d):
    box(x,y-.34,z,n*w,.24,m*d,iron)
    for i in range(n):
        for j in range(m):
            c=shade(0xac9277,rng.uniform(.8,1.14))
            mineral.add(c)
            box(x+(i-(n-1)/2)*w,y-.16,z+(j-(m-1)/2)*d,w-.048,.16,d-.048,c)
def lantern(x,y,z,r=1,white=False,hook=None):
    # Mount at the actual cap and beam, even on the curved eaves.
    lamps.append((x,-z,y,(10+6*r)**2))
    line((x,y+r*1.72,z),(x,hook if hook is not None else y+r*4.5,z),.052,dark)
    for j in range(10):
        def radius(k):return r*(.77+.38*sin(pi*k/10)**.55)
        a,b=radius(j),radius(j+1)
        h=y+r*(j-5)*.32
        post(x,h,z,a,.32*r,paper if white else (lit if j in (4,5) else scarlet),12,b)
        post(x,h,z,a+.015,.039*r,trim if white else red,12)
    for s in (-1,1):
        post(x,y+s*1.63*r-.12*r,z,.84*r,.25*r,dark)
        post(x,y+s*1.63*r-.03*r,z,.86*r,.065*r,gold)
    post(x,y-2.1*r,z,.17*r,.45*r,gold)
    post(x,y-3.1*r,z,.15*r,r,red,8,.27*r)
def pillar(x,z,y,h):
    post(x,y,z,1.18,.52,stone)
    post(x,y+.52,z,.98,.46,dark)
    post(x,y+.98,z,.83,h-.98,red,16,.73)
    for v in (1,1.28,h-2,h-.8):post(x,y+v,z,.8,.14,gold)
    for j in range(3):box(x,y+h-1.56+j*.52,z,2.4+j*1.6,.52,2+j*.64,(wood,trim,dark)[j])
def screen(x,y,z,w=8,h=8):
    box(x,y,z,w+.45,h,.53,dark)
    box(x,y+.32,z+.33,w-.36,h-.64,.13,paper)
    for a in [-1,1]:
        for d in (0,.55):
            box(x+a*(w*.5-d),y,z+.48,.17,h,.23,wood)
            box(x,y+d if a<0 else y+h-d,z+.48,w,.17,.23,wood)
    for i in (-1,0,1):
        for j in (-1,0,1):
            u,v=x+i*w*.29,y+h*(.5+j*.29)
            for s in (-1,1):
                box(u+s*w*.096,v-h*.096,z+.53,.135,h*.192,.16,dark)
                box(u,v+s*h*.096,z+.53,w*.21,.135,.16,dark)
            if i<1:box(u+w*.145,v,z+.53,w*.1,.14,.16,dark)
            if j<1:box(u,v+h*.097,z+.53,.14,h*.1,.16,dark)
def swag(a,b,h,z):
    for i in range(18):
        def point(k,v):return (a+(b-a)*k/18,h-2.6*sin(pi*k/18)+v,z+.15*sin(k*2))
        for j in range(4):
            face((red,silk,scarlet,gold)[j],point(i,j*.28),point(i+1,j*.28),point(i+1,(j+1)*.28),point(i,(j+1)*.28))
    for j in range(10):
        rod((a,h,z),(a+1.15*cos(j*.628),h+1.15*sin(j*.628),z+.53),.43,red if j%2 else scarlet)
    for s in (-1,1):line((a,h,z),(a+s*.65,h-3.8,z+.3),.25,red)
def balcony(a,b,y,z):
    box((a+b)/2,y-1,z-3,b-a,1,7,wood)
    for h in (-.87,.35,2.68):box((a+b)/2,y+h,z,b-a,.24,.52,trim)
    n=round((b-a)/3)
    for i in range(n+1):
        x=a+(b-a)*i/n
        post(x,y,z,.21,3,dark)
        if i%3==0:post(x,y+3,z,.29,.39,gold)
        if i<n:
            for s in (-1,1):
                box(x+1.5+s*.76,y+.68,z,.15,1.68,.22,wood)
                box(x+1.5,y+1.52+s*.81,z,1.64,.15,.22,wood)
def jug(x,y,z,r=1,c=jade):
    for a,b,w,q in [(0,.25,.6,.84),(.25,1.2,.84,.91),(1.2,1.65,.91,.38),(1.65,1.87,.38,.38)]:
        post(x,y+a*r,z,w*r,(b-a)*r,c,12,q*r)
    post(x,y+1.87*r,z,.5*r,.12*r,trim)
    post(x,y+1.99*r,z,.34*r,.025*r,iron)
    for a in (.37,1.05):post(x,y+a*r,z,(.85+a*.065)*r,.08*r,china)
def setting(x,y,z):
    # Two diners face each other across the teapot. Leave the far corners
    # clear so the server can set down an order at either end of the bench.
    for i in range(2):
        u,v=x+1.93*(-1)**i,z
        post(u,y,v,.33,.41,china,12,.7)
        post(u,y+.41,v,.71,.065,indigo)
        post(u,y+.48,v,.62,.03,0xb96c31 if i%2 else 0xe9ca83)
        for j in range(5):
            post(u+.34*sin(j*2.4),y+.51,v+.34*cos(j*2.4),.103,.064,(jade,red,china)[j%3],5)
        for k in (0,.14):line((u-.84,y+.52,v+k+.06),(u+.84,y+.52,v+k+.24),.036,wood)
    # A red lacquer tray, two mandarins and a pair of fluted tea cups.
    post(x,y,z+1.33,.58,.08,red)
    for s in (-1,1):
        u=x+s*.28
        post(u,y+.08,z+1.33,.17,.22,0xff8828,8,.27)
        post(u,y+.3,z+1.33,.27,.19,0xfeb631,8,.14)
        post(u,y+.49,z+1.33,.06,.045,jade,6)
        post(x+s*.36,y,z-1.29,.184,.41,china,9,.29)
        post(x+s*.36,y+.41,z-1.29,.24,.02,wood,9)
    jug(x,y,z,.67,china)
    rod((x+.22,y+.4,z),(x+1,y+.91,z),.13,indigo,8,.08)
    post(x,y+1.34,z,.19,.10,indigo)
def table(x,z,y=0):
    post(x,y,z,.84,1.7,wood)
    for h,r,c in [(0,1.43,dark),(1.43,2.84,wood),(1.7,3.2,trim),(1.85,3.18,oak)]:post(x,y+h,z,r,.2,c,24)
    setting(x,y+2.05,z)
    for j in range(4):
        a=j*pi/2+.24
        u,v=x+4.4*cos(a),z+4.4*sin(a)
        for s in (-1,1):box(u+s*.64,y,v,.22,1.04,1.06,wood)
        box(u,y+1,v,2.1,.24,1.34,oak)
def cabinet(x,y,z):
    box(x,y,z-.66,14,7,.5,dark)
    for j in range(3):
        box(x,y+j*2.35,z+.84,14,.21,2.62,trim)
        for i in range(6):
            jug(x-5.7+i*2.3,y+j*2.35+.21,z+1.03,rng.uniform(.63,.98),rng.choice((jade,china,indigo,oak)))
    for i in (-7,0,7):box(x+i,y,z+1,.32,7.3,2,wood)
    box(x,y+7,z+.61,14.68,.45,3.3,trim)
# Concave tile courses, lifted hips and gilt finials.
def roof(x,z,y,width,depth,rise,across):
    def p(a,b,h):
        return (x+a,y+h,z+b) if across else (x+b,y+h,z+a)
    def tile(s,t,u,lip=0):
        lift=(3+6*t**3)*(abs(u)/depth)**5
        return p(s*t*width,u,rise*(1-t)+lift-3.1*sin(pi*t)+lip)
    for s in [-1,1]:
        for j in range(10):
            lo=j/10
            hi=(j+1)/10
            for i in range(32):
                a,b=-depth+2*depth*i/32,-depth+2*depth*(i+1)/32
                face(shade(slate,rng.uniform(.8,1.18)),tile(s,lo,a),tile(s,lo,b),tile(s,hi,b,.43),tile(s,hi,a,.43))
                face(iron,tile(s,hi,a),tile(s,hi,b),tile(s,hi,b,.43),tile(s,hi,a,.43))
                line(tile(s,lo,a,.4),tile(s,hi,a,.4),.53,0x526566)
                if j==9:
                    mid=(a+b)/2
                    line(tile(s,.976,mid,.39),tile(s,1.022,mid,.39),.72,slate)
                    line(tile(s,1.02,mid,.39),tile(s,1.025,mid,.39),.49,trim)
                if j==9: line(tile(s,1,a),tile(s,1,b),1.25,wood)
            for d in [-depth,depth]:
                line(tile(s,lo,d),tile(s,hi,d),1.36,0x303d40)
                line(tile(s,lo,d,-1.25),tile(s,hi,d,-1.25),.47,trim)
        for d in [-depth,depth]:
            line(tile(s,1,d),tile(s,1.14,d,8),1.5,slate)
            line(tile(s,1.14,d,8),tile(s,1.19,d,13),.85,gold)
    for i in range(32):
        a,b=-depth+2*depth*i/32,-depth+2*depth*(i+1)/32
        line(tile(1,0,a,.8),tile(1,0,b,.8),1.7,slate)
    for s in [-1,1]:
        line(tile(1,0,s*depth),p(0,s*(depth+4),rise+8),1.36,slate)
        line(p(0,s*(depth+4),rise+8),p(0,s*(depth+3),rise+11),.91,gold)
    # Infill each gable to the same curved tile section. A straight
    # triangle would leave a hole at the tip and poke through the valley.
    for end in (-55,55):
        for sign in (-1,1):
            for j in range(10):
                a,b=j/10,(j+1)/10
                top,foot=tile(sign,a,end),tile(sign,b,end)
                face(wood,top,foot,p(sign*b*width,end,-.08),p(sign*a*width,end,-.08))
                line(top,foot,.42,dark)
                if j%2==0:line(top,p(sign*a*width,end,-.08),.27,red)

def dartboard(x,y,z):
    # One inn unit is half a metre. Match the 47 cm rim and 34 cm beds
    # in dart-scene.ts, with the live face just ahead of the bull.
    # Octagonal catch plate with a narrow brass lip and recessed fasteners.
    # Seat the mount inside both backboards without projecting into the aisle.
    rod((x,y,z-.5),(x,y,z-.18),.78,dark,8)
    rod((x,y,z-.18),(x,y,z-.16),.735,trim,8)
    rod((x,y,z-.16),(x,y,z-.12),.696,wood,8)
    for i in range(8):
        a=i*pi/4
        u,v=x+.604*cos(a),y+.604*sin(a)
        rod((u,v,z-.12),(u,v,z-.087),.033,gold,8)
    rod((x,y,z-.12),(x,y,z),.47,dark,60)
    rod((x,y,z),(x,y,z+.01),.461,gold,60)
    rod((x,y,z+.01),(x,y,z+.02),.445,iron,60)
    for i in range(20):
        def hit(j,r):return (x-r*sin((i+j)*pi/10),y+r*cos((i+j)*pi/10),z+.03)
        for a,b,ring in [(.0318,.198,False),(.198,.214,True),(.214,.324,False),(.324,.34,True)]:
            face(((jade if i%2 else red) if ring else (linen if i%2 else iron)),hit(-.5,a),hit(.5,a),hit(.5,b),hit(-.5,b))
    rod((x,y,z+.02),(x,y,z+.04),.032,jade)
    rod((x,y,z+.04),(x,y,z+.05),.0127,scarlet)

def sea_panel(x,y,z,w,h):
    # Original lacquer relief. The little junk echoes the player's sail plan.
    box(x,y,z,w,h,.44,dark)
    box(x,y+.21,z+.23,w-.42,h-.42,.08,gold)
    box(x,y+.32,z+.29,w-.64,h-.64,.06,0x183644)
    def at(u,v,d=0):
        return (x+u*w*.44,y+h*(.12+.76*v),z+.34+d)
    rod(at(-.48,.65),at(-.48,.65,.045),h*.188,lit,28)
    for n,c in enumerate((0x497373,0x25525a)):
        for j in range(32):
            def hill(k):
                a=k/16-1
                return at(a,.22+.39*abs(a)**2+.08*sin(k*1.39+n*2)-.14*n,.06+.02*n)
            face(c,hill(j),hill(j+1),at((j+1)/16-1,0,.06+.02*n),at(j/16-1,0,.06+.02*n))
    for i in range(24):
        a=((i*7)%24)/13-.98
        v=(i%5)*.043
        line(at(a,v,.11),at(a+.17,v,.11),.029,trim if a<-.26 else jade)
    face(dark,at(-.29,.29,.16),at(.68,.32,.16),at(.52,.14,.16),at(-.15,.14,.16))
    line(at(-.29,.29,.19),at(.68,.32,.19),.064,gold)
    for i in range(5):
        u=.56-i*.18
        height=.31-.055*abs(i-2)
        line(at(u,.28,.19),at(u,.35+2*height,.19),.04,oak)
        for j in range(6):
            def sail(k,offset):
                return at(u-offset*(1-k*k*.022),.34+height*k/3,.21)
            face(red if j%2 else scarlet,sail(j,0),sail(j,.155),sail(j+.94,.155),sail(j+.94,0))
    for i in range(3):
        a,b=-.81+i*.173,.77+.15*sin(i*1.8)
        for s in (-1,1):line(at(a,b,.24),at(a+.068*s,b+.056,.24),.036,dark)

def candle(x,y,z):
    # Flame tips are animated by the transparent teaSteam pass.
    post(x,y,z,.41,.09,gold)
    post(x,y+.09,z,.21,.76,paper)
    post(x,y+.85,z,.044,.18,iron,6)
    lamps.append((x,-z,y+1.14,24))

def net(x,y,z):
    # Diamond knotted fishing net, shell floats and brass sinkers.
    def knot(i,j):
        return (x+i*.67,y-.72*j-1.21*cos(i*pi/16),z+.26*cos(j))
    for j in range(7):
        for i in range(-8+j%2,9,2):
            for s in (-1,1):
                if abs(i+s)<=8:line(knot(i,j),knot(i+s,j+1),.052,trim)
            if j==0:post(*knot(i,j),.22,.34,china)
            if j==6:post(*knot(i,j),.1,.19,iron)

# Riverside wine house. The positive Z frontage looks down the existing pier.
slate,wood,oak,trim,dark=0x465269,0x652e22,0x89502d,0xbc8040,0x361b19
mineral.update((slate,0x596882,0x343e50))
def jar(x,y,z,r=1):
    jug(x,y,z,r,0x502e24)
    post(x,y+r*1.72,z,.64*r,.36*r,silk,10,.39*r)
    post(x,y+r*1.91,z,.53*r,.07*r,gold)
    post(x,y+r*2.08,z,.31*r,.22*r,red,8,.47*r)
def rail(x,z,u,v,y=0):
    count=max(1,round(abs(u-x+v-z)/3))
    for h in (.24,1.96,2.4):line((x,y+h,z),(u,y+h,v),.13 if h<2 else .21,trim if h<2 else wood)
    for i in range(count+1):
        a,b=x+(u-x)*i/count,z+(v-z)*i/count
        post(a,y,b,.19,2.64,wood,6)
        if i%2==0:post(a,y+2.64,b,.26,.27,gold,6,.12)
        if i<count:
            dx,dz=(u-x)/count,(v-z)/count
            for j in (.24,.76):post(a+dx*j,y+.25,b+dz*j,.094,1.7,wood,5)
            line((a+dx*.24,y+1,b+dz*.24),(a+dx*.76,y+1,b+dz*.76),.09,wood)
def rotate_since(start,x,z,angle):
    for i in range(start,len(verts)):
        a,b,h=verts[i]
        a,b=a-x,-b-z
        verts[i]=(x+a*cos(angle)-b*sin(angle),-z-b*cos(angle)-a*sin(angle),h)
def script(x,y,z,r,second=False):
    # Brush strokes read right-to-left on the facade in the mirrored game camera.
    wine=["09 17","06 14","01 23","39 99","58 55 46 45","78 75 85","37 31 91 97 37","34 94"]
    shop=["49 19 18 48 46 16 15 45 42 21","04 53","79 70","58 98 96 56","57 97","55 95","53 93"]
    for row in (shop if second else wine):
        pts=[(x+(4.5-int(p[0]))*r,y+(int(p[1])-5)*r,z) for p in row.split()]
        for a,b in zip(pts,pts[1:]):rod(a,b,.55*r,gold,6,.41*r)
def gate(x,z):
    start=len(verts)
    for side in (-1,1):
        a=x+side*7
        foot=max(0,2-.95*side*7)/5
        post(a,foot-6,z,1.22,6,stone)
        pillar(a,z,foot,13-foot)
        box(a,12.22,z+1.26,.42,.45,2.7,dark)
        lantern(a,9,z+2,.84,hook=12.3)
        box(a+side*2,4,z,3.8,7.8,.22,silk)
        script(a+side*2,8,z+.22,.31)
    box(x,12,z,20,.86,2,wood)
    box(x,10,z+.99,9,4.2,.35,gold)
    box(x,10.22,z+1.23,8.6,3.76,.17,dark)
    script(x+2,12,z+1.47,.31)
    script(x-2,12,z+1.47,.31,True)
    for i in range(-21,22):
        a=x+i*.52
        lift=2*(abs(i)/21)**4
        for s in (-1,1):line((a,16+lift,z),(a,13+lift,z+4*s),.39,slate)
    for i in range(-21,21):
        def crest(t):return (x+t*.52,16+2*(abs(t)/21)**4,z)
        line(crest(i),crest(i+1),.53,iron)
    for s in (-1,1):
        line((x+10.92*s,18,z),(x+11.9*s,19.5,z),.43,slate)
        post(x+11.9*s,19.35,z,.37,1,gold,8,.1)
    rotate_since(start,x,z,pi/2)
def willow(x,z):
    # A stone planting trough cantilevered off the veranda's east sill.
    if x>0:
        for u in (x-4,x+4):
            for v in (z-3,z+3):
                post(u,-54,v,.84,52.4,dark)
                post(u,-3.6,v,.95,.46,iron)
            box(u,-2.62,z,1.9,1.16,9,wood)
        for v in (z-3,z+3):
            box(x-1,-1.47,v,13,.83,1.16,wood)
            line((x-4,-10,v),(x+4,-2,v),.52,oak)
            line((x+4,-10,v),(x-4,-2,v),.52,oak)
        box(x,-.68,z,10,.65,9,0x657053)
        for s in (-1,1):
            box(x+4.75*s,-.69,z,.5,.88,9,stone)
            box(x,-.69,z+4.25*s,9,.88,.5,stone)
        post(x+.49,-.1,z,1.42,.97,wood,9,1.18)
    else:
        post(x,-16,z,2.28,12,wood,9,1.24)
    for j in range(1 if x>0 else 0,5):
        line((x+j*.7,j*4-4,z),(x+(j+1)*.7,j*4,z),1.24-.13*j,dark)
    for i in range(13):
        a=i*2.4
        u,v=x+3+10*cos(a),z+9*sin(a)
        h=19+4*sin(3*a)
        line((x+3,15,z),(u,h,v),.39,wood)
        for k in range(10):
            b=u+rng.uniform(-3,3)
            c=v+rng.uniform(-3,3)
            length=rng.uniform(6,17)
            line((u,h,v),(b,h-1,c),.14,0x57613b)
            for j in range(6):
                def pt(t,w):return (b+w+sin(a+t)*.62,h-1-length*t,c+t*1.1)
                face(rng.choice((0x657944,0x8c9a50,0x495d37)),pt(j/6,-.34),pt(j/6,.34),pt((j+1)/6,.1),pt((j+1)/6,-.18))
def sampan(x,z):
    # A shallow, covered tender tied to two quay piles. Water is y=-36.
    def hull(i,s,w=1,h=0):
        t=(i-8)/8
        return (x+12*t,-35.4+1.56*t**4+h,z+s*w*3.1*(1-.82*t**4))
    for j in range(16):
        for s in (-1,1):
            face(wood,hull(j,s),hull(j+1,s),hull(j+1,s,.65,-2.5),hull(j,s,.65,-2.5))
            line(hull(j,s),hull(j+1,s),.16,trim)
        face(shade(oak,.92+.08*(j%2)),hull(j,-1),hull(j,1),hull(j+1,1),hull(j+1,-1))
        face(dark,hull(j,-1,.65,-2.5),hull(j,1,.65,-2.5),hull(j+1,1,.65,-2.5),hull(j+1,-1,.65,-2.5))
    for i in (0,16):
        face(wood,hull(i,-1),hull(i,1),hull(i,1,.65,-2.5),hull(i,-1,.65,-2.5))
    for i in range(14):
        def hood(k,u):return (x+u,-35.42+3.42*sin(k*pi/14),z+2.8*cos(k*pi/14))
        for j in range(-5,5):
            face(0xb78a52 if i%2 else 0xcda169,hood(i,j),hood(i,j+1),hood(i+1,j+1),hood(i+1,j))
        for j in (-5,-2,2,5):line(hood(i,j),hood(i+1,j),.105,dark)
    for s in (-1,1):
        a,b,c=hull(8+s*6,1)
        u=x+s*8
        post(u,-85,110.55,.45,55.8,wood)
        post(u,-29.4,110.55,.53,.2,iron)
        mid=((a+u)/2,(b-29.7)/2-.8,(c+110.55)/2)
        line((a,b,c),mid,.09,trim)
        line(mid,(u,-29.7,110.55),.09,trim)
        for k in range(3):post(u,-30.12+.17*k,110.55,.5,.15,trim)
    # Oar on the aft gunwale and a suspended lamp on the canopy bow.
    a,b,c=hull(14,-1)
    line((a-1,b+1,c+2),(a+2,b-1,c-4),.14,oak)
    line((a+1.6,b-.72,c-3.2),(a+2.5,b-1.36,c-5),.26,wood)
    line(hood(7,-5),(x-6,-31.98,z),.11,dark)

    lantern(x-6,-33.5,z,.34,hook=-31.98)

def stairs():
    # The crown follows the continuous 1:0.38 collision grade. Bevelled
    # stone nosings replace the old 0.76-high floating stair blocks.
    for i in range(56):
        z=32+i
        for a,b,col in [(z,z+.89,stone if i%2 else 0x8a8279),(z+.89,z+1,0xbcaa8e)]:
            mineral.add(col)
            pier_slab(6,22,a,b,1.3,col)
        for x in (4,22):
            pier_slab(x,x+2,z,z+1,3.2,0x666961,1.1)
    for a in (5,23):
        line((a,1.5,32),(a,pier_y(88)+1.5,88),.61,stone)
        for j in range(32,89,14):
            y=pier_y(j)
            post(a,-85,j,1.03,85+y+2.7,stone,8)
            post(a,y+2.7,j,1.11,.65,trim,8,.28)
            if j<88:
                line((a,y-2,j),(a,pier_y(j+14)-9,j+14),.52,wood)
                line((a,y-9,j),(a,pier_y(j+14)-2,j+14),.52,wood)
            if a==5:
                line((5,y-1.54,j),(23,y-1.54,j),.61,dark)
                line((5,y-8,j),(14,y-1.54,j),.51,oak)
                line((23,y-8,j),(14,y-1.54,j),.51,oak)

def square(x,z,y=0,river=False):
    for s in (-1,1):
        for t in (-1,1):box(x+2.21*s,y,z+1.98*t,.46,1.26,.46,wood)
        a=x+s*3.86
        box(a,y+.70,z,1.26,.22,2.2 if river else 4.66,oak)
        for t in (-1,1):box(a,y,z+t*(.74 if river else 1.65),1,.70,.33,dark)
    box(x,y+1.26,z,5.1,.24,4.6,wood)
    box(x,y+1.50,z,5.8,.12,5.5,trim)
    box(x,y+1.62,z,5.7,.12,5.4,oak)
    setting(x,y+1.74,z)

def veranda_board():
    # Keep the second lane at the coordinates used by the shared dart session.
    box(32,0,-2.62,5.1,7,.6,wood)
    box(32,6.8,-2.54,5.6,.25,.9,trim)
    dartboard(32,3.46,-2)
    box(32,.03,2.74,4,.035,.15,trim)

exec(Path(__file__).with_name("street.py").read_text(encoding="utf-8"))
def courtyard():
    first=len(tints)
    street_ramp()
    mineral.update(tints[first:])
    mineral.add(0xe3ceae)
    gate(-76,-17)
    for z in (-26,-8):
        box(-70,-12,z,30,18,1.3,0xe3ceae)
        box(-70,6,z,30,.56,2,slate)
        for j in range(30):line((-84.5+j,6.6,z-1),(-84.5+j,6.6,z+1),.23,slate)

def banquet(x,z):
    """Eight river seats and a long elm board on three trestles."""
    for dz in (-6.22,0,6.22):
        for side in (-1,1):
            u=x+side*2.15
            box(u,0,z+dz,.55,.13,.55,dark)
            box(u,.13,z+dz,.43,1.14,.43,wood)
            box(u,.23,z+dz,.45,.08,.45,trim)
        box(x,.34,z+dz,3.88,.18,.22,wood)
        box(x,1.27,z+dz,5.08,.22,.38,dark)
    box(x,1.49,z,5.8,.11,14,trim)
    box(x,1.60,z,5.8,.14,14,oak)
    # Silk with two fine gold selvages and eight-petal lozenges.
    # The strips at ±.92 remain bare elm for delivered meals.
    box(x,1.74,z,1.22,.025,13.94,silk)
    for side in (-1,1):
        box(x+side*.54,1.765,z,.045,.015,13.88,gold)
        box(x+side*2.51,1.08,z,.27,.41,13.35,wood)
        box(x+side*2.51,1.08,z,.31,.06,13.45,red)
        for j in range(-4,5):
            a=x+side*2.645
            rod((a,1.31,z+j*1.52),(a+side*.046,1.31,z+j*1.52),.105,gold,8)
    for dz in (-6.36,-3.5,0,3.5,6.36):
        for j in range(8):
            a=j*pi/4
            post(x+.25*cos(a),1.765,z+dz+.25*sin(a),.095,.015,trim,5)
        post(x,1.765,z+dz,.13,.015,gold,8)
    for j in range(4):
        v=z+(j-1.5)*3.5
        for side in (-1,1):
            u=x+side*3.86
            for d in (-1,1):
                box(u,0,v+d*.74,1,.70,.33,dark)
            box(u,.23,v,.21,.17,1.18,wood)
            box(u,.7,v,1.26,.08,2.2,trim)
            box(u,.78,v,1.26,.14,2.2,oak)
            # Separate blue-rimmed bowls, celadon teacups and chopsticks.
            b=x+side*2
            post(b,1.74,v,.26,.09,indigo)
            post(b,1.83,v,.26,.27,china,12,.49)
            post(b,2.10,v,.49,.055,indigo,12,.5)
            post(b,2.155,v,.44,.015,paper,12)
            post(b,2.17,v,.36,.10,linen,9,.21)
            for k in (-1,0,1):
                post(b+.14*k,2.27,v,.061,.05,jade if k else red,6)
            post(b,1.74,v+side*.92,.17,.34,jade,10,.23)
            post(b,2.08,v+side*.92,.18,.016,wood,10)
            for k in (.76,.91):
                line((b-.62,1.775,v-side*k),(b+.62,1.775,v-side*k),.036,dark)
        if j in (0,3):
            jug(x,1.765,v,.52,china if j==0 else jade)
        elif j==1:
            # Nested bamboo steamers with folded dumplings.
            for k in range(2):
                h=1.765+k*.30
                post(x,h,v,.53,.30,oak,14)
                post(x,h+.22,v,.55,.065,trim,14)
            for k in range(4):
                a=k*pi/2
                b,w=x+.29*cos(a),v+.29*sin(a)
                post(b,2.365,w,.17,.12,paper,8,.185)
                post(b,2.485,w,.185,.12,linen,8,.055)
        else:
            post(x,1.765,v,.35,.19,red,12,.55)
            for k in range(5):
                a=k*2*pi/5
                b,w=x+.32*cos(a),v+.32*sin(a)
                post(b,1.955,w,.12,.19,0xf78828,8,.18)
                post(b,2.145,w,.18,.12,0xffb335,8,.10)
                post(b,2.265,w,.045,.05,jade,6)
    box(x,12.96,z,.45,.45,8.2,wood)
    box(-9,12.96,z-3.5,18,.45,.45,wood)
    for s in (-1,1):
        lantern(x,8.65,z+s*3.5,.58,s>0,hook=13.12)

def terrace():
    banquet(-5,14.5)
    for x in (-40,-20,42):
        square(x,18,0,True)
        lantern(x,6.1,18,.58,True,hook=13.25)
    rail(-55,31,5,31)
    rail(23,31,55,31)
    for x in (-55,55):rail(x,0,x,31)
    for x in (-67,61):willow(x,14)
    row=(-54,-36,-18,0,25,36,54)
    for x in row:
        pillar(x,25,0,13)
        for s in (-1,1):
            line((x,9.5,25),(x+3*s,13,25),.24,wood)
    for a,b in zip(row,row[1:]):
        if a!=0:lantern((a+b)/2,8.85,26.2,.92,hook=13)
    box(0,13,18,111,.42,.6,dark)
    box(0,13,25,114,.93,3,dark)
    for x in row:box(x,13,11.5,.76,.95,26,wood)
    # A bracketed plaque beneath the tiled roof.
    for x in (9,19):box(x,11.7,26.64,.35,1.82,.38,wood)
    box(14,7.44,26.6,13,4.8,.48,gold)
    box(14,7.74,26.95,12.4,4.2,.32,dark)
    script(16.6,9.84,27.28,.37)
    script(11.4,9.84,27.28,.37,True)

# Recess both doorways and keep the street threshold level.
box(0,-38,-28.75,112,37.46,51.5,stone)
box(0,-.54,-28.75,112,.54,51.5,wood)
box(0,0,-38,110,29,32,wood)
for x,w in [(-15,42),(38.5,33)]:box(x,0,-12,w,14,16,wood)
box(-45.5,0,-8,19,14,8,wood)
box(0,14,-12,110,15,16,dark)
box(55,0,-21,.6,29,2.2,wood)
box(-21.8,0,-21,56.4,13,2.1,dark)
box(38.5,0,-21,33,13,2.06,wood)
box(14,0,-21,16,13,2.2,dark)
for x in (9,14,19):screen(x,1.25,-19.94,4.35,7.32)
box(14,8.68,-19.82,16,.47,1.12,trim)
for x in (9,19):lantern(x,5.94,-18.95,.58,hook=8.91)
box(14,8.68,-18.99,13,.4,.77,wood)
box(14,0,-9,7,.035,11,0x762727)
for s in [-1,1]:box(14+s*3.24,.035,-9,.14,.012,11,trim)
terrace()
for x in range(-54,55,18):
    if x!=18:pillar(x,-2,0,13)
    pillar(x,-2,14,15)
    pillar(x,9,14,14)
    if x==54:continue
    for j in (0,1):
        if j or x!=0:
            for a in (4.6,13.4):
                if j==0 and x==18 and a<9:continue
                screen(x+a,2+j*14,-3.9,8.28,8.7)
    lantern(x+9,23,10,.79,True,hook=28)
for y,z in [(28,9)]:
    box(0,y,z,114,1.3,3,dark)
    for i in range(-54,55,3):
        box(i,y-.7,z,1.13,.91,4.55,wood)
        box(i,y-.62,z+2.34,.9,.76,.14,trim)
for x in (-55,55):
    # Recessed west vestibule, with matching lattice windows on the upper storey.
    for z in (-53,-38,-22,-12,-4):
        pillar(x,z,0,29)
    for z in (-45,-30,-17,-8):
        for y in (2,16):
            if y==2 and z==-17 and x<0:continue
            start=len(verts)
            screen(x,y,z,6 if z==-8 else 8,8.7)
            rotate_since(start,x,z,-pi/2 if x>0 else pi/2)
    for y in (0,12,14,27):
        if y==0 and x<0:
            for a,b in [(-54,-21),(-13,-4)]:box(x,y,(a+b)/2,1.52,1,b-a,wood)
            continue
        box(x,y,-29,1.52,1,50,trim if y==14 else wood)
box(-45.5,.01,-17,19,.025,8,oak)
for z in (-21,-13):
    box(-52,0,z,6,12,.5,wood)
    for y in (1,5,9):
        box(-52,y,z,6.1,.4,.7,trim)
    box(-55.6,11.73,z,2.64,.45,.54,wood)
    lantern(-56,8,z,.66,hook=12)
box(-47,0,-20.3,.6,5.72,1.56,wood)
box(0,13,-1,112,1,23,wood)
box(0,12.35,-3,112,.68,2.1,trim)
balcony(-55,55,14,10)
roof(0,-21,29,38,62,17,False)
# Separate flared, ribbed veranda eave, with a run of half-round tile ends.
box(0,13.71,10.48,112,.7,.44,dark)
def skirt(a,b):return (-62+a*124/89,14.4-.32*b-.2*sin(b*pi)+4.2*(abs(a/44.5-1)**5)*b,10.36+b*19.64)
for a in (0,89):
    line(skirt(a,0),skirt(a,1),.43,wood)
    line(skirt(a,0),(-54 if a==0 else 54,13.07,10.46),.42,wood)
    line(skirt(a,1),(-54 if a==0 else 54,13.4,25),.42,wood)
for i in range(89):
    for j in range(6):
        a,b=j/6,(j+1)/6
        face(slate,skirt(i,a),skirt(i+1,a),skirt(i+1,b),skirt(i,b))
        line(skirt(i,a),skirt(i,b),.25,0x596882)
    line(skirt(i,1),skirt(i+1,1),.59,wood)
    line(skirt(i,.974),skirt(i,1.012),.32,slate)
    line(skirt(i,1.012),skirt(i,1.014),.24,trim)
for x in (6,22):
    pillar(x,-3,0,13)
    for j in range(3):box(x+(.3 if x==6 else -.3)*j,0,-4-j*2,.4,10,2.2,dark)
veranda_board()
courtyard()
for j in range(10):
    for a in [-52,-44,-36,-28,-20,-12,-4,1,27,35,43,51]:
        box(a+j%2*.5,-34+j*3.4,32,8,3.38,4,0x657053 if (a+j)%5==0 else 0x777770)

# Timber promenade. Local model units are five world units. The last span
# bridges the gap between the fender piles and the starboard rail.
def pier_y(z):
    return -30.4*max(0,min(1,(z-32)/80))

def pier_slab(left,right,a,b,depth,col,lift=0):
    # The same plane for both plank edges, with a sealed underside.
    y,h=pier_y(a)+lift,pier_y(b)+lift
    top=[(left,y,a),(right,y,a),(right,h,b),(left,h,b)]
    base=[(x,u-depth,z) for x,u,z in top]
    face(col,*top)
    face(dark,*base)
    for j in range(4):face(col,top[j-1],top[j],base[j],base[j-1])

def pier_span(x,w,start,end):
    for i in range(start,end):
        pier_slab(x-w/2,x+w/2,i,i+.97,.62,shade(0x996543,rng.uniform(.8,1.14)))
        pier_slab(x-w/2,x+w/2,i+.97,i+1,.62,dark)
        if w==16:
            for s in (-1,1):
                post(x+s*(w/2-.65),pier_y(i+.5)-.04,i+.5,.09,.11,iron,6)
    if w!=16:return
    for s in (-1,1):
        a=x+s*7.9
        line((a,pier_y(start)-.85,start),(a,pier_y(end)-.85,end),.58,wood)
        for z in range(start,end+1,8):
            h=pier_y(z)
            if z!=start:
                post(a,-85,z,.62,h+88,wood)
                for dy in (-1,2.4):post(a,h+dy,z,.72,.28,iron)
                post(a,h+3,z,.72,.2,trim)
                if z==104:
                    post(a,h+3,z,.31,4,wood)
                    post(a,h+7,z,.98,2,lit,10)
                    lamps.append((a,-z,h+8,177))
                    post(a,h+9,z,1.35,.75,slate,8,.35)
            if z==end:continue
            u=x+s*9 if z==start else a
            line((u,h-1,z),(a,pier_y(z+8)-7,z+8),.32,oak)
            for dy in (1,2.35):
                def knot(t):return (u+(a-u)*t/8,pier_y(z+t)+dy-.42*sin(pi*t/8),z+t)
                for j in range(4):line(knot(2*j),knot(2*j+2),.11,trim)

def pier_and_docks(veranda_only=False):
    for z in (0,15,30):
        for x in range(-54,55,18):
            post(x,-54,z,1.28,53.8,wood)
            if x<54:
                for y in (-2,-18,-34):
                    box(x+9,y,z,18,1.35,1.65,dark)
                    line((x,y,z),(x+18,y-16,z),.7,oak)
                    line((x+18,y,z),(x,y-16,z),.7,oak)
    pier_span(0,112,-3,32)
    stairs()
    pier_span(14,16,88,112)
    if veranda_only:return
    sampan(36,105)
    exec(Path(__file__).with_name("harbour.py").read_text(encoding="utf-8"),globals())

pier_and_docks()

def curtain(x,y,z,s,h=9):
    for i in range(12):
        def p(j,k):
            t=k/16
            u=j/12
            width=1.1+2.7*(abs(t-.39)*1.6)**1.5
            return (x+s*(u*width-.61),y+h*t,z+.25*cos(u*19)+.23*sin(t*7))
        for j in range(16):
            face(gold if i==11 else (silk,red,0x781727)[i%3],p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1))
    post(x,y+.39*h,z,.92,.3,gold)
    line((x,y+.39*h,z+.78),(x+s*.43,y+.39*h-1.6,z+.8),.07,trim)
def cushion(x,z,y,c=silk):
    box(x,y,z,2.4,.15,2,dark)
    box(x,y+.15,z,2.32,.08,1.94,gold)
    box(x,y+.23,z,2.25,.25,1.9,c)
    post(x,y+.48,z,.12,.02,trim)
def stage():
    for y,r,h,c in [(0,7,.22,dark),(.22,6.8,.12,trim),(.34,6.5,.34,wood),(.68,6.55,.07,gold),(.75,6.48,.05,oak)]:
        post(39,y,-19,r,h,c,8)
    post(39,.8,-19,5.4,.025,silk,8)
    post(39,.825,-19,5.23,.02,trim,8)
    post(39,.845,-19,5.11,.02,0x81252b,8)
    box(39,0,-24.25,12.4,1.02,.64,wood)
    sea_panel(39,1,-24.24,12,7)
    for s in (-1,1):
        a=39+s*5.7
        post(a,0,-16,.38,10.8,red)
        for h in (1,9.7,10.5):post(a,h,-16,.45,.17,gold)
        curtain(a,.8,-16,-s,10)
        line((a,10.69,-16),(a-s*1.25,10.69,-20),.19,dark)
        line((a-s*1.25,10.69,-20),(a-s*1.25,7.88,-24.25),.15,trim)
        lantern(a-s*1.25,8,-20,.67,hook=10.69)
        cushion(39+s*3.4,-20,.87)
        x=39+s*4.8
        for y,r,h,r2 in [(0,.72,.23,.47),(.23,.36,.91,.35),(1.14,.36,.55,1),(1.69,1,.59,.79),(2.28,.88,.62,.18)]:
            post(x,y,-12.5,r,h,0x9a6a37,12,r2)
        for a1 in (-1,1):line((x+.86*a1,1.73,-12.5),(x+1.23*a1,2.54,-12.5),.09,trim)
    box(39,10.52,-16,13,.64,.65,dark)
    swag(33.3,44.7,10.35,-16)
def kitchen():
    box(45,0,-32.8,20,8,.6,dark)
    # Put the kitchen opening beside the stage backdrop. Tables can be
    # served without cutting across the performance platform.
    for a,w in [(39.9,9.8),(52.5,5)]:
        box(a,0,-25.5,w,4,.4,wood)
        screen(a,3.8,-25.5,w-.5,3.4)
    box(35,0,-29,.5,7.3,7,wood)
    box(45,7.1,-25.5,20,.43,.72,wood)
    for j in range(4):
        for i in range(6):box(36.76+i*1.34+.31*(j%2),j*.49,-30.68,1.31,.47,3,stone)
    for a in (38,42):
        box(a,.21,-29.13,1.4,1.04,.16,iron)
        for i in (-.39,0,.39):post(a+i,.29,-29,.29,.72,lit,6,.04)
        post(a,1.94,-30.7,.61,.84,iron,16,1.32)
        post(a,2.78,-30.7,1.28,.05,0xb66023,16)
        line((a+.8,2.61,-30.7),(a+1.8,3,-30.7),.12,dark)
    box(47,1.69,-31,5,.25,2.6,oak)
    for i in (45,49):
        for j in (-31.8,-30.2):box(i,0,j,.25,1.7,.25,wood)
    for i in range(3):
        post(45.20+i*.98,1.94,-31,.32,.36,china,9,.45)
        jar(51.5,0,-31+i*2.15,1.08)
        post(54,0,-31+i*2.15,.88,1.95,0xb99464,9,.62)
        post(54,1.95,-31+i*2.15,.24,.31,trim,7,.5)
    box(47.4,7.1,-29,.5,.31,7.5,dark)
    lantern(47.4,5.8,-28,.56,True,hook=7.21)
    for x in (44.8,50):
        post(x,0,-25.5,.18,7.2,red)
        curtain(x,3.8,-25.5,1 if x<47 else -1,3.3)

def runner(x,z,y,width,length,color):
    # Narrow woven bands mark the public aisles and both stair landings.
    box(x,y,z,width,.031,length,color)
    for sign in (-1,1):
        for offset,w,c in [(.18,.13,trim),(.42,.06,paper)]:
            box(x+sign*(width/2-offset),y+.031,z,w,.012,length,c)
        for k in range(2):
            box(x,y+.044,z+sign*(length/2-.23-k*.25),width-.68,.012,.09,trim)
        for k in range(-2,3):
            post(x+k*.61,y+.048,z+sign*(length/2-1),.23,.014,trim,4)
def hall():
    # Fold back the street screen against the counter. A direct line at
    # z=-17 now leads from the vestibule to the central service aisle.
    start=len(verts)
    screen(-47,0,-20.3,1.18,5.64)
    rotate_since(start,-47,-20.3,-pi/2)
    runner(14,-9,0,7,11,0x762727)
    runner(-51.5,-16.9,0,4.8,6,indigo)
    runner(-42,-37.4,0,7,9,indigo)
    for x,z in [(-44,-10),(-30,-10),(-15,-10),(-1,-10),(-7,-23)]:
        square(x,z)
        # Keep the low trailing tassels away from the bar camera sightline.
        box(x,12.08,z+1.06,.37,.45,2.52,wood)
        lantern(x,9.12,z+2.18,.54,hook=12.3)
    # L counter, open at the west end for staff.
    box(-34.75,0,-22.3,32.5,1.84,2,wood)
    box(-34.77,1.84,-22.3,32.9,.22,2.4,oak)
    box(-19.5,0,-25.34,2,1.84,4.08,wood)
    box(-19.5,1.84,-25.5,2.36,.22,4,oak)
    for x in (-48,-42,-36,-30,-24):
        box(x,.15,-21.27,5.56,1.5,.1,trim)
        box(x,.25,-21.19,5.3,1.31,.1,wood)
        rod((x,.96,-21.12),(x,.96,-21.04),.47,gold,8)
        candle(-39.25 if x==-42 else x+1.6,2.06,-22.3)
    for x in (-45,-33,-21):
        jar(x,2.06,-22.51,.7)
        lantern(x,6.8,-23,.63,hook=12.3)
    for x in (-44,-29):
        cabinet(x,0,-27.92)
        for i in range(4):jar(x-5+i*3,7.45,-27.38,.58)
        for s in (-1,1):
            post(x+s*6.6,7.45,-28.5,.16,4.35,wood)
        box(x,11.58,-28.5,14.4,.48,.68,trim)
    for x in (-33.5,-29,-24.5):
        box(x,8.94,-28.52,4.43,2.64,.24,dark)
        box(x,9.15,-28.36,4,2.2,.12,paper)
        for u in (-1.71,1.71):
            box(x+u,9.15,-28.24,.11,2.2,.12,wood)
        for y in (9.5,11):
            box(x,y,-28.24,4,.09,.12,wood)
        for s in (-1,1):
            line((x+s*.82,10.3,-28.18),(x,9.52,-28.18),.08,red)
            line((x+s*.82,10.3,-28.18),(x,11.08,-28.18),.08,red)
    for i in range(5):post(-38.1,2.06+i*.16,-22.38,.35,.16,china,12,.51)
    line((-37,2.18,-22.9),(-35,2.18,-22),.079,gold)
    post(-37,2.06,-22.9,.44,.28,trim,12,.58)
    box(-26,2.06,-22.34,2.35,.11,1.49,dark)
    for j in range(8):
        x=-27+j*.28
        line((x,2.22,-23),(x,2.22,-21.7),.033,gold)
        for b in (-.55,-.36,.15,.36,.55):post(x,2.18,-22.34+b,.108,.13,trim,6)
    kitchen()
    stage()
    # Close the void under the landing behind the throwing line.
    box(23.5,-.4,-33,23,13.4,.4,dark)
    for x in (15.5,22.5):
        box(x,0,-32.73,6.83,2.4,.14,wood)
        screen(x,2.4,-32.58,6.46,5.6)
        box(x,8.05,-32.65,7,.25,.36,trim)
    for x in (12.3,19,26):
        post(x,0,-32.66,.26,12.7,wood)
    box(30,0,-32.55,7,8,.42,wood)
    dartboard(30,3.46,-32)
    box(30,.03,-27.26,4,.035,.15,trim)
    for x in (-24,9):
        for z in (-24,-4):
            base=2.06 if x<0 and z==-24 else 0
            if base:box(x,0,z,2.45,base,2.38,wood)
            pillar(x,z,base,13-base)
            box(x+1.6,12.32,z,3.54,.49,.5,dark)
            lantern(x+3.1,8.5,z,.72,hook=12.5)
def gallery_rails():
    for a,b in [(-55,-24),(9,55)]:rail(a,-3,b,-3,13)
    for x in (-24,9):rail(x,-24,x,-3,13)
    rail(-24,-24,9,-24,13)
    # Guards across the stair well, leaving the east landing open.
    rail(-55,-33,12,-33,13)
    rail(-55,-52,-55,-3,13)
    rail(55,-52,55,-3,13)

def loft():
    runner(37,-37.4,13,7,9,indigo)
    runner(18,-16.5,13,5,21,0x762727)
    # Close the linen store with matching lattice doors instead of an
    # invisible wall in front of the shelves.
    for x in (-48,-42,-36):
        screen(x,13,-5.7,5.8,6.6)
    box(-42,19.6,-5.7,18.3,.32,.5,wood)
    for x in (-51,-33):
        post(x,13,-5.7,.24,7,red)
        box(x,19.62,-6.05,.38,.28,1.15,wood)
        lantern(x,18.1,-6.5,.5,True,hook=19.74)
    for x,z in [(47,-21),(47,-10),(-37,-22)]:
        # A paired screen with an open centre lets the server reach the mat.
        box(x,19,z-3.86,12,.54,.67,wood)
        for s in (-1,1):
            curtain(x+s*5.5,13,z+3.3,-s,6.8)
            post(x+s*5.65,13,z+3.3,.22,7,wood)
            screen(x+s*3.94,13,z-3.86,3.8,6)
            box(x+s*4.5,19.54,z-.28,.48,.42,7.57,wood)
            lantern(x+s*4.5,18.1,z,.48,hook=19.68)
            cushion(x+s*3.78,z,13)
        box(x,19.65,z+3.3,12,.44,.41,wood)
        box(x,13,z,5.2,.92,3.6,wood)
        box(x,13.92,z,5.6,.23,4,oak)
        jug(x,14.15,z,.57,china)
        candle(x+1.95,14.15,z)
    cabinet(-43,13,-12)
    for j in range(5):
        jar(-49+j*2.8,13,-7,1)
        box(-35,13+j*.43,-10,3.68,.41,2.8,china if j%2 else indigo)
def rooms(upper):
    def boards(a,b,c,d,h):
        box((a+b)/2,h-.6,(c+d)/2,b-a,.55,d-c,dark)
        # Stagger the short lengths. Full-width boards stretch the grain
        # and miss a whole row of baked lantern pools.
        for j in range(c,d,2):
            p=a
            while p<b:
                q=min(b,p+(9 if p==a and j%4<2 else 16))
                if b-q<4:q=b
                box((p+q)/2,h-.28,j+min(2,d-j)/2,q-p-.018,.28,min(2,d-j)-.036,shade(oak,rng.uniform(.83,1.08)))
                p=q
    box(0,-38,-28.75,112,37.4,51.5,stone)
    # Street paving ends at -55. Keep the sill flush without coplanar faces.
    boards(-55,56,-33,-3,0)
    boards(-56,-14,-54,-33,0)
    boards(12,56,-54,-33,13)
    # Retain the outdoor threshold and river tables in the cutaway.
    pier_and_docks(veranda_only=True)
    veranda_board()
    terrace()
    courtyard()
    # The upper cutaway includes the real hall below the three-sided gallery.
    hall()
    gallery_rails()
    for x in (-24,9):
        box(x,11.8,-13.5,1.1,1.2,21,wood)
        box(x,12.6,-13.5,1.2,.17,21,trim)
    box(-7.5,11.8,-24,33,1.2,1.05,wood)
    box(-7.5,12.6,-24,33,.17,1.2,trim)
    for x in (-55,55):
        for z in (-10,-23):
            pillar(x,z,0,13)
        box(x,12.1,-16.5,1.32,.9,15,wood)
    for z in (-10,-23):
        box(0,12.1,z,110,.9,.72,wood)
        for x in (-24,9):
            for d in (-1,1):
                line((x,10,z),(x+d*3,12.2,z),.26,trim)
    for a,b in [(-55,-24),(9,55)]:
        box((a+b)/2,11.8,-3,b-a,1.2,1.14,wood)
        box((a+b)/2,11.8,-33,b-a,1.2,.96,wood)
    for x in (-55,55):
        box(x,11.8,-27.5,1,1.2,49,wood)
        for z in (-52,-33):pillar(x,z,0,13)
    box(-7.5,11.8,-33,33,1.2,.96,wood)
    for a,b in [(-55,6),(22,55)]:
        box((a+b)/2,0,-3.15,b-a,2.1,.42,dark)
    for x in (6,22):pillar(x,-3,0,13)
    box(14,12.15,-3,16,.85,.82,wood)
    if upper:
        for a,b,c,d in [(-56,-24,-33,-3),(9,56,-33,-3),(-24,9,-33,-24)]:
            boards(a,b,c,d,13)
        loft()
    else:
        # Show the balcony rim, keeping the camera opening over the tables.
        for a,b,c,d in [(-56,-54,-53,-3),(54,56,-33,-3),(-54,12,-33,-31),
                        (-54,-24,-5,-3),(9,54,-5,-3),(-26,-24,-24,-5),
                        (9,11,-24,-5),(-26,11,-26,-24)]:
            boards(a,b,c,d,13)
    for y in [0]:
        for a,b in [(-55,6),(22,55)]:
            rail(a,-3,b,-3,y)
        for a,b in [(-52,-21),(-13,-3)] if y==0 else [(-52,-3)]:
            rail(-55,a,-55,b,y)
        rail(55,-52,55,-3,y)
    # Match the continuous walking grade (rise 13 in 26). Brass nosings
    # and end stringers mark the courses without protruding through feet.
    for j in range(26):
        a=-14+j
        def slope(u,z):return (a+u,(j+u)*.5,z)
        grain=.012+.42*((j*17)%29)/29
        for z in (-48,-42):
            for u,v,c in ((0,.145,trim),(.145,.97,shade(oak,.96+.05*(j%3))),(.97,1,dark)):
                tread_grain[len(faces)]=(a,grain)
                face(c,slope(u,z),slope(u,z+6),slope(v,z+6),slope(v,z))
        # Recessed side aprons close the old opening beneath the narrower run.
        for start,end in ((-53,-48),(-36,-33)):
            face(dark,slope(0,start),slope(0,end),slope(1,end),slope(1,start))
        for z in (-53,-33):
            face(wood,(a,-1,z),(a+1,-1,z),slope(1,z),slope(0,z))
    for z in (-53,-33):
        line((-14,-.37,z),(12,12.63,z),.32,trim)
    box(34,-.6,-43.05,44,13,20.1,dark)
    # Both landings stay open. Shoes and capped newels end at the grade breaks.
    for z in (-48,-36):
        for offset,radius,color in ((.09,.22,dark),(.29,.084,trim),(2.2,.26,trim)):
            line((-14,offset,z),(12,13+offset,z),radius,color)
        for x in range(-14,13,2):
            h=(x+14)*.5
            if x in (-14,12):
                post(x,h,z,.25,2.45,wood,8)
                post(x,h+2.45,z,.3,.22,trim,8,.17)
            else:
                post(x,h,z,.115,2.27,wood)
    box(0,-.56,-54,111.8,25.56,1.5,wood)
    for x in range(-50,51,10):
        h=max(0,min(13,(x+14)*.5))
        screen(x,h+2,-53,8,6)
        if x%20==0:
            box(x,h+9,-51,.64,.41,5,wood)
            line((x,h+7.82,-53.6),(x,h+9.1,-50.68),.16,trim)
            lantern(x,h+7,-49,.67,True,hook=h+9.1)

def export(name,asset):
    mesh=bpy.data.meshes.new("Black Gull")
    mesh.from_pydata(verts,[],faces)
    mesh.update()
    obj=bpy.data.objects.new("The Black Gull",mesh)
    bpy.context.scene.collection.objects.link(obj)
    tree=BVHTree.FromPolygons(verts,faces)
    pigment=mesh.color_attributes.new(name="Pigment",type="BYTE_COLOR",domain="POINT")
    sun=Vector((.45,-.62,.76)).normalized()
    rays=[Vector(d).normalized() for d in [(1,0,.7),(-1,0,.7),(0,1,.7),(0,-1,.7),(0,0,1)]]
    data=bytearray()

    uvs=mesh.uv_layers.new(name="Surface")
    uvdata=[0.]*(2*len(mesh.loops))
    # Integrate pools of warm light at vertices. Long boards and table tops
    # then transition smoothly across light boundaries without bright seams.
    points=np.array(verts,dtype=np.float32)
    warmth=np.zeros(len(points),dtype=np.float32)
    for u,v,w,r2 in lamps:
        distance=np.sum((points-np.array([u,v,w],dtype=np.float32))**2,axis=1)
        warmth+=np.maximum(0,1-distance/r2)**2
    warmth=np.minimum(warmth,1.22).tolist()
    for f,c in zip(mesh.polygons,tints):
        light=.79+.33*abs(f.normal.dot(sun))
        center=f.center.copy()
        if f.index in tread_grain:
            # Use one ambient sample per board as well. The warmer lamp
            # contribution is still interpolated at each vertex.
            center.y=43
        light-=.17*(tree.ray_cast(center+sun*.07,sun,150)[0]!=None)
        light-=.055*sum(tree.ray_cast(center+d*.07,d,10)[0]!=None for d in rays)
        bright=c in (lit,scarlet,paper,linen)
        base=1.14 if bright else max(.4,light)+.06
        rgb0=[((c>>j)&255)*base for j in (16,8,0)]
        delta=[(0 if bright else ((c>>j)&255)*k)+boost for j,k,boost in ((16,.88,19),(8,.52,8),(0,.22,2))]
        for i,loop,(u,v) in zip(f.vertices,f.loop_indices,panel_uv(f,c)):
            rgb=tuple(min(255,round(rgb0[j]+delta[j]*warmth[i])) for j in range(3))
            uvdata[2*loop:2*loop+2]=u,v
            pigment.data[i].color_srgb=tuple(q/255 for q in rgb)+(1,)
            x,z,y=verts[i]
            data.extend(struct.pack("<hhhBBBxHHxx",round(x*100),round(y*100),round(-z*100),*rgb,round(u*65535),round((1-v)*65535)))
    uvs.data.foreach_set("uv",uvdata)
    with asset.open('wb') as stream:
        stream.write(struct.pack("<4sII",b'GUL2',len(verts),len(mesh.loop_triangles)*3))
        stream.write(data)
        for tri in mesh.loop_triangles:stream.write(struct.pack("<III",*tri.vertices))
    mat=bpy.data.materials.new("Weathered wood and canvas")
    mat.use_nodes=True
    mat.use_backface_culling=False
    attr=mat.node_tree.nodes.new('ShaderNodeVertexColor')
    attr.layer_name="Pigment"
    tex=mat.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image=texture_image()
    mix=mat.node_tree.nodes.new('ShaderNodeMixRGB')
    mix.blend_type='MULTIPLY'
    mix.inputs[0].default_value=1
    links=mat.node_tree.links
    links.new(attr.outputs["Color"],mix.inputs[1])
    links.new(tex.outputs["Color"],mix.inputs[2])
    links.new(mix.outputs[0],mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"])
    mesh.materials.append(mat)
    bpy.ops.export_scene.gltf(filepath=str(out/(name+".glb")),export_format='GLB',export_yup=True,export_vertex_color='ACTIVE')
    bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+".blend")))
    print("Black Gull",len(mesh.loop_triangles),"triangles")


export("Gull",asset)
for upper,part in [(False,"taproom"),(True,"loft")]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    verts,faces,tints=[],[],[]
    lamps.clear()
    tread_grain.clear()
    rooms(upper)
    exec(Path(__file__).with_name("props.py").read_text(encoding="utf-8"))
    export(part,asset.with_name("black-gull-"+part+".bin"))
