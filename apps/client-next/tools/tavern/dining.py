"""Blender motion controls and tabletop props. Distances are in the player's decimetre frame."""
import bpy, math, sys, struct
from mathutils import Vector
from pathlib import Path
out,asset=map(Path,sys.argv[sys.argv.index("--")+1:])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.fps=24
scene.frame_start=1
scene.frame_end=217
def control(name,keys):
    obj=bpy.data.objects.new(name,None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_type='SPHERE'
    obj.empty_display_size=.18
    for t,x,y,z,angle in keys:
        obj.location=(x,-z,y)
        obj.rotation_euler.x=math.radians(angle)
        obj.keyframe_insert("location",frame=1+24*t)
        obj.keyframe_insert("rotation_euler",frame=1+24*t)
    return obj

# Wrist paths are measured from the seated mouth. Pause to gather the
# food, take one bite, chew and return the spoon. Tip the cup only at the lips.
rest=(-2.1,-3.38,1.94,0)
hand=control("Right wrist",[
    (0,-2.36,-6,.12,0),(.46,-2.44,-4.76,1,0),(1,*rest),
    (1.34,-1.47,-2.62,3.37,5),(1.54,-1.16,-2.88,3.64,-12),
    (1.75,-1.02,-2.49,3.42,-3),(2.09,-1.14,-1.14,2.52,3),
    (2.43,-.82,-.36,1.59,6),(2.62,-.82,-.32,1.53,7),
    (2.83,-1.03,-.68,2.18,4),(3.36,-1.53,-2.7,3.34,6),(3.85,*rest),
    (4,*rest),(4.45,-1.68,-2.63,3.45,0),(4.68,-1.39,-2.55,3.39,0),
    (5.14,-1.02,-1.34,1.85,4),(5.47,-.76,-.24,.62,12),
    (5.85,-.79,.16,.91,43),(6.09,-.79,.21,.92,48),
    (6.34,-.88,-1.1,1.87,8),(6.71,-1.52,-2.57,3.42,0),(7,*rest),
    (8,-2.05,-3.29,1.93,2),(9,*rest)])
body=control("Seat depth and head pitch",[
    (0,0,0,0,0),(.38,.27,0,0,14),(.83,1,0,0,8),(1,1,0,0,4),
    (1.5,1,0,0,13),(2.42,1,0,0,9),(2.62,1,0,0,6),
    (2.83,1,0,0,2),(2.98,1,0,0,5),(3.11,1,0,0,2),
    (3.3,1,0,0,6),(3.85,1,0,0,4),(4,1,0,0,4),(4.49,1,0,0,12),
    (5.36,1,0,0,0),(5.99,1,0,0,-13),(6.3,1,0,0,-4),
    (6.75,1,0,0,9),(7,1,0,0,4),(8,1,0,0,1),(9,1,0,0,4)])
def mesh(name,parts):
    verts,colors,indices=[],[],[]
    for rgb,rings in parts:
        n=20
        start=len(verts)
        for k,(x,y,z,rx,rz) in enumerate(rings):
            for j in range(n):
                a=j*math.tau/n
                verts.append((x+rx*math.cos(a),y,z+rz*math.sin(a)))
                colors.append([((rgb>>i)&255)/255*(.83+.17*math.sin(a)) for i in [16,8,0]]+[1])
                if k:
                    p=start+k*n+j
                    q=start+k*n+(j+1)%n
                    indices.extend((p-n,p,q,q,q-n,p-n))
        top=start+(len(rings)-1)*n
        for i in range(1,n-1):indices.extend((start,start+i+1,start+i,top,top+i,top+i+1))
    data=bpy.data.meshes.new(name)
    data.from_pydata([(x,-z,y) for x,y,z in verts],[],[indices[k:k+3] for k in range(0,len(indices),3)])
    obj=bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(obj)
    pigment=data.color_attributes.new(name="Glaze",type="FLOAT_COLOR",domain="POINT")
    for a,c in zip(pigment.data,colors):a.color=c
    obj.parent=hand
    return obj,verts,colors,indices
def glaze(col,*rings):
    return (col,[(.94,y+.17,-.16,r,r) for y,r in rings])
cup=mesh("Jade tea cup",[
    glaze(0x134455,(-.42,.26),(-.32,.27),(-.24,.39)),
    glaze(0x499a94,(-.24,.39),(.25,.55),(.39,.55)),
    glaze(0xffcb70,(.39,.56),(.46,.56),(.46,.49)),
    glaze(0x82381c,(.44,.49),(.457,.49))])
spoon=mesh("Porcelain soup spoon",[
    (0xe2c799,[(.82,.09,-.49,.12,1.01),(.82,.22,-.49,.106,1.01)]),
    (0x164262,[(.82,.024,-1.2,.18,.28),(.82,.22,-1.2,.36,.48)]),
    (0xffe6ad,[(.82,.22,-1.2,.35,.47),(.82,.31,-1.2,.34,.45)])])
bite=mesh("Steamed dumpling",[(0xffcf83,[(.82,.3,-1.2,.23,.33),(.82,.44,-1.2,.29,.35),(.82,.65,-1.2,.14,.19),(.82,.71,-1.2,.06,.12)])])
for (obj,*_),lo,hi in [(cup,4.4,6.8),(spoon,1.27,3.5),(bite,1.65,2.52)]:
    for t,hidden in [(0,True),(lo,False),(hi+.022,True)]:
        obj.hide_viewport=obj.hide_render=hidden
        for attr in ('hide_viewport','hide_render'):obj.keyframe_insert(attr,frame=1+round(t*24))
with asset.open('wb') as f:
    f.write(b'DIN1')
    for frame in range(1,218):
        scene.frame_set(frame)
        x,z,y=hand.location
        f.write(struct.pack('<6f',x,y,-z,hand.rotation_euler.x,body.location.x,body.rotation_euler.x))
    for _,v,c,i in (cup,spoon,bite):
        f.write(struct.pack('<II',len(v),len(i)))
        for rows in (v,c):
            for row in rows:f.write(struct.pack('<%df'%len(row),*row))
        f.write(struct.pack('<%dI'%len(i),*i))
scene.frame_set(143)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'Dining.blend'))
