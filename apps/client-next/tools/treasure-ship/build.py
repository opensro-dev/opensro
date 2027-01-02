# ===========================================================================
# build.py - Blender authoring and SRO export for the five-masted treasure junk.
# Local coordinates throughout are starboard, height and distance toward bow.
# ===========================================================================
import bpy
import math
import random
import struct
import sys
from pathlib import Path
from math import cos, sin, pi
from mathutils import Vector
from mathutils.bvhtree import BVHTree

out, asset = map(Path, sys.argv[sys.argv.index("--") + 1:])
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.frame_end = 144
scene.render.fps = 24
bpy.context.preferences.filepaths.save_version = 0
rng = random.Random(1421)
oak, teak, ebony, pitch = 0x874325, 0xb57040, 0x4d2216, 0x211916
brass, gold, red, hemp = 0xcb8242, 0xffcb71, 0xb61e12, 0x39271f
tile, ivory, canvas = 0x313039, 0xffedc4, 0xe9aa68
groups = {}
frames = [(-200,45),(-160,54),(-90,59),(0,60),(90,56),(145,48),(185,32),(210,17),(230,1)]
masts = [(-191,185,107,54),(-69,246,74,90),(12,286,73,108),(95,238,71,86),(184,180,76,62)]


def width(z):
    for (a,w),(b,v) in zip(frames,frames[1:]):
        if z <= b:
            return w+(v-w)*(z-a)/(b-a)
    return 19


def height(z):
    return 28+max(0,min(32,-z-93))+max(0,min(19,(z-135)*.42))


def shade(color,factor):
    return sum(max(0,min(255,round(((color>>i)&255)*factor)))<<i for i in [0,8,16])


def face(col,*pts,wind=None):
    verts,faces,colors,flow = groups.setdefault(group,([],[],[],[]))
    faces.append(tuple(range(len(verts),len(verts)+len(pts))))
    verts.extend(pts)
    colors.append(col)
    flow.extend(wind or [(0,0,0)]*len(pts))


def box(x,y,z,w,h,d,col):
    a,b=x-w/2,x+w/2
    c,e=z-d/2,z+d/2
    t=y+h
    face(col,(a,t,c),(a,t,e),(b,t,e),(b,t,c))
    face(col,(a,y,c),(b,y,c),(b,y,e),(a,y,e))
    for u in [a,b]:
        face(col,(u,y,c),(u,t,c),(u,t,e),(u,y,e))
    for v in [c,e]:
        face(col,(a,y,v),(b,y,v),(b,t,v),(a,t,v))


def rod(a,b,r,col,n=6,end=None):
    a,b=Vector(a),Vector(b)
    axis=(b-a).normalized()
    u=axis.orthogonal().normalized()
    v=axis.cross(u)
    rings=[]
    for p,radius in [(a,r),(b,end if end is not None else r)]:
        rings.append([tuple(p+radius*(u*cos(i*2*pi/n)+v*sin(i*2*pi/n))) for i in range(n)])
    lo,hi=rings
    for i in range(n):
        face(col,lo[i-1],lo[i],hi[i],hi[i-1])
    if r>.55:
        face(col,*lo[::-1])
        face(col,*hi)


def rope(a,b,r=.25):
    rod(a,b,r,hemp,4)


def hull_point(z,s,t):
    # Rounded floor, slight tumblehome and a rising sheer at both ends.
    y=height(z)
    keel=-32+24*(abs(z)/230)**4
    return (s*width(z)*(.19+.85*sin(t*pi*.59)),keel+(y-keel)*t,z-max(0,z-180)*.32*(1-t))


def hull():
    global group
    group="Keel and carvel planking"
    for s in [-1,1]:
        for i in range(24):
            t=i/24
            base=shade(oak if t>.35 else ebony,rng.uniform(.82,1.15))
            for j in range(43):
                z=-200+j*10
                for a,b,col in [(0,.08,ebony),(.08,1,base)]:
                    face(shade(col,rng.uniform(.96,1.04)),*[hull_point(z+offset,s,t+f/24) for offset,f in [(0,a),(10,a),(10,b),(0,b)]])
        for z in range(-200,230,5):
            for t,r,c in [(.42,1.1,ebony),(.47,.48,brass),(.65,1,ebony),(.94,1.1,ebony),(1,1.3,teak)]:
                rod(hull_point(z,s,t),hull_point(z+5,s,t),r,c,5)
    for z in [-200,230]:
        for i in range(24):
            face(shade(oak,.78+.18*(i%2)),*[hull_point(z,s,t/24) for s,t in [(-1,i),(1,i),(1,i+1),(-1,i+1)]])
    # Raked stem with a slim bronze shoe and a raised prow cap.
    foot=hull_point(230,0,0)
    tip=hull_point(230,0,1)
    rod(foot,tip,1.8,ebony,8,2.1)
    rod(tip,(0,62,235),2.1,teak,8,1.2)
    rod((0,60,234.4),(0,63,235.4),1.65,brass,8,1.25)
    for sign in [-1,1]:
        rod((sign*width(210),58,210),(0,61,234),1.1,teak)
    box(0,-29,-204,4,68,12,ebony)
    for i in range(4):
        box(0,-24+i*12,-210,6,2,18,pitch)
    group="Bronze gunports and bow eyes"
    for s in [-1,1]:
        for z in list(range(-180,156,32))+[-175,-145]:
            t=.80 if z%2==0 else .56
            # Fit a rigid, bevelled frame to the local rake and tumblehome.
            # The back is buried inside the planking, including at the stern.
            center=Vector(hull_point(z,s,t))
            along=(Vector(hull_point(z+1,s,t))-Vector(hull_point(z-1,s,t))).normalized()
            up=Vector(hull_point(z,s,t+.01))-Vector(hull_point(z,s,t-.01))
            normal=up.cross(along).normalized()*s
            up=along.cross(normal)*s
            def port(a,b,d):
                return tuple(center+along*a+up*b+normal*d)
            def rim(w,d):
                return [port(a*w,b*w,d) for a,b in [(-1,-1),(-1,1),(1,1),(1,-1)]]
            back=rim(6,-4)
            for w,d,c in [(6,.55,ebony),(5.5,1.05,oak),(5.15,1.05,ebony),(5,1.25,brass)]:
                front=rim(w,d)
                for i in range(4):
                    face(c,back[i-1],back[i],front[i],front[i-1])
                back=front
            face(brass,*back)
            for u,v in [(-1,-1),(-1,1),(1,1),(1,-1)]:
                rod(port(u*4,v*4,1.2),port(u*4,v*4,1.72),.48,gold)
            rod(port(0,0,1.2),port(0,0,1.66),3.7,ebony,16)
            rod(port(0,0,1.62),port(0,0,1.8),3.25,pitch,16)
        eye=Vector(hull_point(203,s,.78))
        normal=Vector((s,0,.65)).normalized()
        for d,r,c in [(1,6.6,ebony),(2,5.8,ivory),(3,3.3,pitch)]:
            rod(eye-normal*3,eye+normal*d,r,c,18)
    group="Iron anchor"
    x=width(214)+6
    rod((width(214)-1,46,214),(x,46,214),.9,ebony)
    for j in range(12):
        rod((x,46-2*j,214),(x,44-2*j,214),.58 if j%2 else .86,pitch)
    rod((x,25,214),(x,-1,214),1.25,pitch)
    rod((x,20,206),(x,20,222),1.1,pitch)
    for s in [-1,1]:
        rod((x,0,214),(x,3,214+s*7),1,pitch)
        rod((x,3,214+s*7),(x,9,214+s*10),2,pitch,5,.1)


def deck():
    global group
    group="Teak decks"
    for start,stop in [(-200,-125),(-125,135),(135,181),(181,230)]:
        def plank(x,z):
            return (max(-width(z),min(width(z),x)),28 if start==-125 else height(z),z)
        for i in range(-15,15):
            z=start
            while z<stop:
                end=min(stop,z+rng.randint(30,75))
                col=shade(teak,rng.uniform(.78,1.05))
                for a,b,k in [(0,.12,.48),(.12,.25,1.16),(.25,1.5,1.01),(1.5,4,.98)]:
                    # Split each strip exactly where either edge meets the rail.
                    # Clamping only the two ends fans long boards across the bow.
                    left,right=i*4+a,i*4+b
                    cuts={z,end}
                    for (p,w),(q,v) in zip(frames,frames[1:]):
                        if z<p<end:
                            cuts.add(p)
                        for x in [abs(left),abs(right)]:
                            crossing=p+(q-p)*(x-w)/(v-w)
                            if p<crossing<q and z<crossing<end:
                                cuts.add(crossing)
                    ordered=sorted(cuts)
                    for lo,hi in zip(ordered,ordered[1:]):
                        if min(abs(left),abs(right))>=width((lo+hi)/2):
                            continue
                        corners=[plank(left,lo),plank(left,hi),plank(right,hi),plank(right,lo)]
                        unique=list(dict.fromkeys(tuple(round(a,5) for a in p) for p in corners))
                        if len(unique)>=3:
                            face(shade(col,k),*unique)
                z=end
    group="Quarterdeck and twin stairs"
    box(0,27,-126,112,33,2,ebony)
    for i in range(10):
        box(0,28+i*3,-124.9,108,2.85,.7,shade(oak,.92+.09*(i%2)))
    for i in range(-2,3):
        box(i*10,28,-124,1.3,32,1.6,ebony)
    for s in [-1,1]:
        for i in range(16):
            box(s*35,28+i*2,-94-2*i,18,1.9,2.2,oak)
            box(s*35,29.6+i*2,-93-2*i,18,.45,.6,teak)
        for x in [s*26,s*44]:
            for y in [28,39]:
                rod((x,y,-93),(x,y+32,-125),1,oak)
            for k in range(0,33,8):
                rod((x,28+k,-93-k),(x,40+k,-93-k),.78,ebony)
                rod((x,40+k,-93-k),(x,41+k,-93-k),1.1,gold)
        for a,b in [(0,25),(45,55)]:
            for y in [63,70]:
                rod((s*a,y,-125),(s*b,y,-125),.85,teak)
            for x in range(a,b+1,5):
                box(s*x,60,-125,1.4,11,1.4,oak)
    group="Lattice bulwarks"
    for s in [-1,1]:
        def edge(z,h):
            return (s*(width(z)-1),height(z)+h,z)
        for i in range(43):
            z=i*10-200
            # Starboard boarding gate opposite the Black Gull gangway.
            if s==1 and -10<=z<10:
                if z==-10: rod(edge(z,0),edge(z,13),1.25,brass)
                continue
            for y,r,c in [(1,1.6,oak),(4,.55,teak),(8,.6,oak),(11,1.05,teak)]:
                rod(edge(z,y),edge(z+10,y),r,c,5)
            rod(edge(z,0),edge(z,12),1.22,ebony)
            rod(edge(z,12),edge(z,13.4),1.35,brass,8,.95)
            for j in [3,7]:
                rod(edge(z+j,4),edge(z+j,8),.54,oak,4)
        for z in [-200,230]:
            for h in [2,6,11]:
                rod(edge(z,h),(0,height(z)+h,z),1,oak)
            for x in range(0,int(width(z)),8):
                box(x*s,height(z),z,1.4,12,1.4,ebony)
    group="Capstan and grated hatches"
    for z in [53,-27]:
        box(0,28,z,26,.36,20,pitch)
        for i in range(-6,7):
            box(i*2,28.36,z,.69,.55,20,oak)
        for i in range(-5,6):
            box(0,28.36,z+i*2,26,.58,.68,oak)
        for s in [-1,1]:
            box(13*s,28,z,1.3,1.1,22,brass)
            box(0,28,z+s*10,26,1.1,1.3,teak)
    # Irregular fine streaks give the long teak boards a grain at deck height.
    group="Teak grain"
    for i in range(920):
        z=rng.uniform(-198,218)
        end=min(z+rng.uniform(3,18),229)
        if z < -125 < end or z < 135 < end or z < 180.25 < end:
            continue
        w=min(width(z),width(end))-2
        x=rng.uniform(-w,w)
        def streak(x,z):
            return (x,(28 if -125<=z<135 else height(z))+.035,z)
        face(shade(teak,rng.uniform(.66,.93)),streak(x,z),streak(x+.13,(z+end)*.5),streak(x,end),streak(x-.04,(z+end)*.5))
    group="Mooring posts"
    for z in [122,-26]:
        for x in [-39,39]:
            for y,r,c in [(0,6,ebony),(1,5,oak),(9,5.5,teak),(10,4.2,ebony)]:
                rod((x,28+y,z),(x,29+y if y!=1 else 37,z),r,c,12)
            for y in [30,32,34,36]:
                rod((x,y,z),(x,y+.56,z),5.18,brass,12)
    group="Helm"
    for x in [-2.6,2.6]:
        box(x,60,-131,1.8,12,3,ebony)
        box(x,70,-131,2,1.2,3.2,brass)
    box(0,60,-132,14,1.2,6,oak)
    rod((0,70,-134),(0,70,-128),1.25,brass,10)


def cabin():
    global group
    group="Pavilion shutters"
    box(0,60,-167,52,2,36,ebony)
    box(0,62,-167,48,22,32,0x331915)
    for s in [-1,1]:
        for x in range(-24,25,8):
            box(x,61,-167+s*16.5,1.3,24,1.6,teak)
            if x<24:
                box(x+4,69,-167+s*16.1,6,10,.5,0xb96c2d)
                for k in [2,4,6]:
                    box(x+k,68,-167+s*16.6,.48,12,.62,ebony)
        for h in [64,68,71,75,79,82]:
            box(0,h,-167+s*16.8,50,.72,1,oak)
            box(s*24.4,h,-167,1,.72,33,teak)
        for z in range(-183,-150,4):
            box(s*24.4,62,z,1.2,22,1.2,oak)
        for z in [-184,-150]:
            rod((s*25,60,z),(s*25,85,z),1.7,oak,10)
            for h in [61,80,82]:
                rod((s*25,h,z),(s*25,h+1,z),1.9,brass,10)
    group="Swept tile roof"
    def roof(i,t):
        x,z=[(-32,-23),(32,-23),(32,23),(-32,23)][i%4]
        return (x*(1-t),84+15*t*t+6*(1-t)**5,-167+z*(1-t))
    def tile_point(i,t,u):
        a,b=Vector(roof(i,t)),Vector(roof(i+1,t))
        p=a.lerp(b,u)
        p.y-=5*(1-t)**4*sin(pi*u)
        return tuple(p)
    for side in range(4):
        for j in range(8):
            t,v=j/8,(j+1)/8
            for k in range(22):
                u,w=k/22,(k+1)/22
                a,b,c,d=[tile_point(side,r,q) for r,q in [(t,u),(t,w),(v,w),(v,u)]]
                face(shade(tile,.9+.14*(k%2)),a,b,c,d)
                rod(a,d,.42 if k else 1.15,0x59483e if k else teak,5,.36 if k else 1)
                if j==0:
                    rod(a,b,1.1,teak)
        a=roof(side,0)
        rod(a,(a[0]*1.09,94,-167+(a[2]+167)*1.12),1.5,brass,6,.22)
    rod((0,98,-167),(0,106,-167),2.3,brass,10,.35)
    rod((0,102,-167),(0,104,-167),2,gold,10)


def rig(index,z,top,bottom,span):
    global group
    group="Mast %d and shrouds"%index
    h=height(z)
    rod((0,h,z),(0,top,z),3.3,oak,14,1.3)
    for y in [h,h+3,h+8,bottom-5,top-18,top-14]:
        r=4 if y<bottom else 2
        rod((0,y,z),(0,y+2,z),r,ebony,12)
        rod((0,y+2,z),(0,y+2.55,z),r+.15,brass,12)
    rod((0,top,z),(0,top+3,z),2.6,brass,10,1.8)
    rod((0,top+3,z),(0,top+4,z),1.8,gold,10,.65)
    for s in [-1,1]:
        for j in [-1,0,1]:
            q=min(226,max(-199,z+j*17))
            x=(width(q)-3)*s
            box(x,height(q),q,3,13,3,ebony)
            rod((x,height(q)+11,q),(x,height(q)+13,q),2.1,teak)
            # On the sail side use short stays beneath the boom. A high
            # shroud from that rail would cut straight through the linen.
            attach=top-19-abs(j)*11 if s>0 else bottom-6-abs(j)*3
            rope((x,height(q)+12,q),(0,attach,z),.31)
        rope((0,bottom-5,z),(s*(width(z)-2),h+9,z),.37)
    if index==0:
        rod((0,top-12,z),(19,top-27,z),.66,ebony)
        rope((19,top-27,z),(19,top-83,z))
        for k in range(4):
            y=top-34-13*k
            for dy,r,rr,c in [(-6,2,2,gold),(-5,2,4,red),(-3,4,4.5,0xe53015),(0,4.5,4,red),(3,4,2,red),(5,2,2,gold)]:
                rod((19,y+dy,z),(19,y+dy+(1 if abs(dy)>4 else 3 if dy in [-3,0] else 2),z),r,c,10,rr)
    if index in [1,2,3]:
        group="Pennants"
        for i in range(18):
            def flag(t,v):
                return (3*t*sin(7*t),top-2-6*t-10*(1-t)*v,z-30*t)
            uv=[(i/18,0),((i+1)/18,0),((i+1)/18,1),(i/18,1)]
            face(0x962325,*[flag(t,v) for t,v in uv],wind=[(4*t,9*t+index,3) for t,v in uv])
    group="Split bamboo %d"%index
    # The sails are sheeted obliquely to show their profile from the beam.
    def cloth(t,u):
        w=span*(1-.12*t-.39*t**4)
        along=(u-.54)*w
        camber=3.9+span*.082*sin(pi*u)*sin(pi*t)+1.55*abs(sin(t*pi*6))
        return (-.60*along-.8*camber,bottom+(top-bottom-16)*t+(u-.5)*(6+span*.46*t),z-.8*along+.60*camber)
    for j in range(7):
        if j==0:
            rope(cloth(0,1),(4-width(z),h+10,z),.3)
        t=j/6
        for k in range(8):
            a,b=cloth(t,k/8),cloth(t,(k+1)/8)
            rod(a,b,.98 if j in [0,6] else .69,teak,6)
        for u in [0,1]:
            a=cloth(t,u)
            rod(a,(a[0],a[1]+1.5,a[2]),1.16,ebony,6)
            if j:
                rope(a,cloth((j-1)/6,u),.39)
            if u==0 and j<6:
                rope(a,(0,bottom-5,z),.19)
    rope(cloth(1,1),(0,top-5,z),.35)
    group="Ochre linen %d"%index
    for j in range(36):
        for k in range(20):
            uv=[(j/36,k/20),(j/36,(k+1)/20),((j+1)/36,(k+1)/20),((j+1)/36,k/20)]
            def wind(t,u):
                # Sewn edges and all six batten seams stay pinned.
                return (sin(pi*u)*abs(sin(t*pi*6))*(1.9+span*.014),t*5+u*2+index*.8,1)
            light=(.87+.13*sin(pi*(j%6+.5)/6))*(.85 if k in [0,19] else 1)
            face(shade(canvas,light*rng.uniform(.995,1.005)),*[cloth(t,u) for t,u in uv],wind=[wind(t,u) for t,u in uv])


def handwheel():
    # The game instantiates a turning wheel separately. Keep this matching
    # wheel in Blender and the Godot preview so the model is self-contained.
    global group
    group="Steering wheel"
    def rim(a,r,z=-133):
        return (r*sin(a),70+r*cos(a),z)
    for i in range(48):
        a,b=i*pi/24,(i+1)*pi/24
        rod(rim(a,5),rim(b,5),.62,oak)
        for r in [4.6,5.4]:
            rod(rim(a,r,-133.46),rim(b,r,-133.46),.13,gold,4)
        if i%6==0:
            rod(rim(a,0),rim(a,6.1),.31,brass)
            rod(rim(a,5.8),rim(a,7.3),.47,ebony)
            rod(rim(a,7.2),rim(a,7.6),.5,gold)
    rod((0,70,-134.5),(0,70,-132),1.6,brass,12)


def material():
    mat=bpy.data.materials.new("Hand rubbed timber and cloth")
    mat.use_nodes=True
    mat.use_backface_culling=False
    nodes=mat.node_tree.nodes
    color=nodes.new("ShaderNodeVertexColor")
    color.layer_name="Pigment"
    shader=nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value=.61
    mat.node_tree.links.new(color.outputs["Color"],shader.inputs["Base Color"])
    return mat


# Weld per-face render corners before solving. In simulation units the
# mainsail is about 10 metres wide. The battens supply fixed pin rows.
SAMPLES = 24
cloth_ids = {}
cache = []


def simulate():
    points, faces, pins = [], [], set()
    for name,(verts,quads,_,flow) in groups.items():
        if not name.startswith("Ochre"):
            continue
        welded = {}
        ids = []
        for (x,y,z),(weight,_,_) in zip(verts,flow):
            key = (x,y,z)
            if key not in welded:
                welded[key] = len(points)
                points.append(Vector((x,-z,y))*.1)
            ids.append(welded[key])
            if weight < .00001:
                pins.add(ids[-1])
        cloth_ids[name] = ids
        faces.extend(tuple(ids[i] for i in quad) for quad in quads)
    mesh = bpy.data.meshes.new("Welded linen")
    mesh.from_pydata(points,[],faces)
    mesh.update()
    obj = bpy.data.objects.new("Cloth solver",mesh)
    scene.collection.objects.link(obj)
    group = obj.vertex_groups.new(name="Battens")
    group.add(list(pins),1.0,"REPLACE")
    mod = obj.modifiers.new("Wind load","CLOTH")
    settings = mod.settings
    settings.quality = 6
    settings.mass = .22
    settings.vertex_group_mass = group.name
    settings.tension_stiffness = 12
    settings.shrink_min = -.035
    settings.compression_stiffness = 12
    settings.shear_stiffness = 8
    settings.bending_stiffness = .035
    settings.air_damping = 2
    settings.effector_weights.gravity = .18
    mod.collision_settings.use_collision = False
    mod.point_cache.frame_end = 210
    bpy.ops.object.effector_add(type="WIND",location=(30,25,0))
    wind = bpy.context.object
    wind.rotation_euler = Vector((-.8,-.6,.06)).to_track_quat("Z","Y").to_euler()
    for frame,strength in [(1,340),(30,115),(65,720),(96,190),(122,490),(153,80),(180,600),(210,260)]:
        wind.field.strength = strength*16
        wind.field.keyframe_insert("strength",frame=frame)
    samples = []
    scene.frame_end = 210
    for frame in range(1,205):
        scene.frame_set(frame)
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        if frame>=36 and frame%6==0:
            samples.append([Vector() if i in pins else (v.co-points[i])*10 for i,v in enumerate(evaluated.data.vertices)])
    # Crossfade the last second into the run-in for a continuous six-second cycle.
    for i in range(SAMPLES):
        mix = min(1,i/4)
        mix = mix*mix*(3-2*mix)
        if i<4:
            cache.append([a.lerp(b,mix) for a,b in zip(samples[i+SAMPLES],samples[i])])
        else:
            cache.append(samples[i])
    peak = max(v.length for row in cache for v in row)
    travel = max((a-b).length for a,b in zip(cache[0],cache[6]))
    print("Cloth bake",len(points),"vertices, peak",peak,"travel",travel,flush=True)
    if not (.01<travel and peak<30):
        raise ValueError("Cloth bake is stationary or unstable")
    bpy.data.objects.remove(obj,do_unlink=True)
    bpy.data.objects.remove(wind,do_unlink=True)
    scene.frame_end = 144
    scene.frame_set(1)


def cloth_keys(obj):
    obj.shape_key_add(name="Basis")
    for frame,row in enumerate(cache):
        key = obj.shape_key_add(name="Wind %02d"%frame)
        for p,index in zip(key.data,cloth_ids[obj.name]):
            p.co += row[index]
        for j in sorted({0,frame-1,frame,frame+1,SAMPLES-1,SAMPLES}):
            if j<0:
                continue
            key.value = 1 if j%SAMPLES==frame else 0
            key.keyframe_insert("value",frame=1+6*j)


def morph(obj,weights):
    obj.shape_key_add(name="Basis")
    for mode in [sin,cos]:
        key=obj.shape_key_add(name="Gust "+mode.__name__)
        key.slider_min=-1
        for p,(amp,phase,rate) in zip(key.data,weights):
            p.co.x+=amp*mode(phase)
            if rate==1:
                p.co.y+=.75*amp*mode(phase)
        for frame in range(1,146,3):
            angle=2*pi*(frame-1)/144*weights[0][2]
            key.value=cos(angle) if mode==sin else sin(angle)
            key.keyframe_insert("value",frame=frame)


def build_meshes():
    mat=material()
    for name,(verts,faces,colors,flow) in groups.items():
        mesh=bpy.data.meshes.new(name)
        mesh.from_pydata([(x,-z,y) for x,y,z in verts],[],faces)
        mesh.update()
        obj=bpy.data.objects.new(name,mesh)
        scene.collection.objects.link(obj)
        mesh.materials.append(mat)
        attr=mesh.color_attributes.new(name="Pigment",type="BYTE_COLOR",domain="POINT")
        for f,c in zip(faces,colors):
            value=tuple(((c>>i)&255)/255 for i in [16,8,0])+(1,)
            for idx in f:
                attr.data[idx].color_srgb=value
        if name in cloth_ids:
            cloth_keys(obj)
        elif any(w[0] for w in flow):
            morph(obj,flow)
        yield obj,flow


def bake(items):
    # Precompute contact shadows and sun occlusion for SRO's unlit mesh.
    vertices=[]
    polygons=[]
    for obj,flow in items:
        if obj.data.shape_keys:
            continue
        base=len(vertices)
        vertices.extend(v.co.copy() for v in obj.data.vertices)
        polygons.extend(tuple(base+i for i in p.vertices) for p in obj.data.polygons)
    tree=BVHTree.FromPolygons(vertices,polygons)
    sun=Vector((.45,.32,1)).normalized()
    with asset.open("wb") as file:
        file.write(b"JNK2")
        # Static geometry first, followed by the dynamic wind stream.
        for dynamic in [False,True]:
            data,indices=bytearray(),bytearray()
            for obj,flow in items:
                mesh=obj.data
                if bool(mesh.shape_keys)!=dynamic:
                    continue
                attr=mesh.color_attributes["Pigment"].data
                start=len(data)//(16 if dynamic else 12)
                for f in mesh.polygons:
                    normal=f.normal
                    # Both faces of a plank or linen panel are visible.
                    light=.64+.25*abs(normal.z)+.16*abs(normal.dot(sun))
                    if dynamic:
                        light=.91+.06*abs(normal.dot(sun))
                    else:
                        center=f.center
                        if tree.ray_cast(center+sun*.16,sun,130)[0] is not None:
                            light*=.76
                        hits=sum(tree.ray_cast(center+d*.16,d,14)[0] is not None for d in ambient)
                        light*=1-.065*hits
                    for i in f.vertices:
                        x,z,y=mesh.vertices[i].co
                        rgb=[max(0,min(255,round(a*light*255))) for a in attr[i].color_srgb[:3]]
                        data.extend(struct.pack("<hhhBBBxxx",round(x*100),round(y*100),round(-z*100),*rgb))
                        if dynamic:
                            amp,phase,rate=flow[i]
                            if obj.name in cloth_ids:
                                data.extend(struct.pack("<HBB",cloth_ids[obj.name][i],0,0))
                            else:
                                data.extend(struct.pack("<BBBx",round(amp*50),round(phase*18),rate))
                for tri in mesh.loop_triangles:
                    indices.extend(struct.pack("<III",*(start+i for i in tri.vertices)))
            file.write(struct.pack("<II",len(data)//(16 if dynamic else 12),len(indices)//4))
            file.write(data)
            file.write(indices)
        file.write(struct.pack("<II",SAMPLES,len(cache[0])))
        for row in cache:
            for v in row:
                file.write(struct.pack("<hhh",round(v.x*1000),round(v.z*1000),round(-v.y*1000)))


ambient=[Vector(d).normalized() for d in [(1,0,.4),(-1,0,.4),(0,1,.4),(0,-1,.4),(0,0,1)]]
hull()
deck()
cabin()
for i,params in enumerate(masts):
    rig(i,*params)
handwheel()
simulate()
items=list(build_meshes())
bake([(obj,flow) for obj,flow in items if obj.name!="Steering wheel"])
scene.frame_set(1)
bpy.ops.export_scene.gltf(filepath=str(out/"Treasure.glb"),export_format="GLB",export_morph=True,export_animations=True,export_yup=True)
for area in bpy.context.screen.areas:
    if area.type=="VIEW_3D":
        area.spaces.active.region_3d.view_distance=610
        area.spaces.active.region_3d.view_location=(0,0,115)
        area.spaces.active.shading.color_type="VERTEX"
        area.spaces.active.overlay.show_overlays=False
bpy.ops.wm.save_as_mainfile(filepath=str(out/"Treasure.blend"))
