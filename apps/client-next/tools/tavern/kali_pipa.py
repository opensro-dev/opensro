"""Author a seated action on the resident's bind skeleton and key the ten lofted digits."""
import bpy, struct, wave
import numpy as np
from math import sin, cos, pi, tau, exp, sqrt
from mathutils import Matrix, Vector, Quaternion

FPS=24
DURATION=12
V=Vector
B=Matrix.Rotation(pi/2,4,'X')
def notes(path):
    # Positive spectral flux picks up fresh string attacks even under a ringing note.
    with wave.open(str(path)) as f:
        rate=f.getframerate()
        samples=np.frombuffer(f.readframes(f.getnframes()),dtype='<i2').reshape(-1,f.getnchannels()).mean(1)
    window=np.hanning(1024)
    spectra=np.abs(np.fft.rfft(np.lib.stride_tricks.sliding_window_view(samples,1024)[::192]*window))
    flux=np.maximum(0,np.diff(np.sqrt(spectra),axis=0)).sum(1)
    hits=[]
    for i in np.argsort(-flux):
        t=(i*192+512)/rate
        if flux[i]<.18*flux.max() or len(hits)>=26:break
        if all(abs(t-a)>.115 for a in hits):hits.append(float(t))
    return sorted(hits)

def instrument():
    positions,indices,colors=[],[],[]
    def ring(rows,color,n=20):
        start=len(positions)
        for k,(x,y,z,rx,rz) in enumerate(rows):
            for j in range(n):
                a=tau*j/n
                positions.append((x+rx*cos(a),y,z+rz*sin(a)))
                light=.79+.2*sin(a+.45)
                colors.append([((color>>i)&255)*light/255 for i in (16,8,0)]+[1])
                if k:
                    p=start+k*n+j
                    q=start+k*n+(j+1)%n
                    indices.extend([p-n,p,q,q,q-n,p-n])
        top=start+(len(rows)-1)*n
        for i in range(1,n-1):indices.extend([start,start+i,start+i+1,top,top+i+1,top+i])
    # Round stool, red brocade seat and turned legs.
    for x in (-1.12,1.12):
        for z in (-1.16,.65):
            ring([(x,y,z,r,r) for y,r in [(0,.18),(.4,.14),(3.8,.21),(4.1,.25)]],0x773424,10)
    ring([(0,y,-.25,r,r) for y,r in [(3.88,1.8),(4.12,2),(4.32,2)]],0x692917,32)
    ring([(0,4.32,-.25,2,2),(0,4.4,-.25,2,2)],0xffc258,32)
    ring([(0,4.4,-.25,1.93,1.93),(0,4.69,-.25,1.74,1.74)],0xc32724,32)
    def mid(y):return -.42+.26*(y-7.9)
    profile=[(6.39,.22),(6.55,.91),(6.95,1.32),(7.54,1.52),(8.05,1.46),(8.66,1.19),(9.42,.66),(9.95,.36),(12.95,.22)]
    ring([(mid(y),y,1.93,r,.48 if y<9.5 else .22) for y,r in profile],0x76361f,36)
    ring([(mid(y),y,2.38,r*.94,.102) for y,r in profile],0xffcc75,40)
    for i in range(16):
        y=8.5+i*.27
        w=max(.235,.58-.04*i)
        ring([(mid(y),y,2.5,w,.045),(mid(y+.061),y+.061,2.5,w,.045)],0x99501d,8)
    ring([(mid(y),y,2.5,.63,.104) for y in (6.97,7.23)],0x54211b,12)
    for j in range(4):
        dx=(j-1.5)*.117
        ring([(mid(y)+dx,y,2.59,.019,.019) for y in (7.12,12.92)],0xfffce4,6)
        y=12.52+j*.29
        ring([(mid(y)+(-1)**j*.39,y,1.94,.39,.116),(mid(y)+(-1)**j*.39,y+.149,1.94,.39,.12)],0xf2bb56,10)
    ring([(mid(y),y,z,r,r) for y,z,r in [(12.42,1.97,.29),(13.52,1.75,.34),(13.9,1.52,.47),(14.16,1.42,.23)]],0xa7471e)
    mesh=bpy.data.meshes.new("Pipa and stool")
    mesh.from_pydata([B@V(p) for p in positions],[],[indices[i:i+3] for i in range(0,len(indices),3)])
    mesh.update()
    obj=bpy.data.objects.new(mesh.name,mesh)
    bpy.context.collection.objects.link(obj)
    attr=mesh.color_attributes.new(name="Lacquer",type="FLOAT_COLOR",domain="POINT")
    for a,c in zip(attr.data,colors):a.color=c
    return dict(positions=[v for p in positions for v in p],indices=indices,colors=[v for c in colors for v in c])

def bake(doc,output):
    scene=bpy.context.scene
    scene.render.fps=FPS
    scene.frame_start=1
    scene.frame_end=DURATION*FPS
    nodes=doc["nodes"][:36]
    parent={j:i for i,n in enumerate(nodes) for j in n.get("children",[])}
    rest=[]
    for i,n in enumerate(nodes):
        x,y,z,w=n.get("rotation",[0,0,0,1])
        m=Matrix.Translation(n.get("translation",[0,0,0]))@Quaternion((w,x,y,z)).to_matrix().to_4x4()
        rest.append(rest[parent[i]]@m if i else m)
    rig=bpy.data.armatures.new("Kali seated")
    obj=bpy.data.objects.new(rig.name,rig)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    bpy.ops.object.mode_set(mode='EDIT')
    bones=[]
    for i,m in enumerate(rest):
        bone=rig.edit_bones.new(nodes[i]["name"])
        bone.head=B@m.translation
        bone.tail=bone.head+V((0,0,.4))
        if i:bone.parent=bones[parent[i]]
        bones.append(bone)
    bpy.ops.object.mode_set(mode='OBJECT')
    hands=[bpy.data.objects["Bip01 "+s+" Hand"] for s in ("R","L")]
    for mesh in [*hands]+[bpy.data.objects["Kali - "+str(i)] for i in range(4)]:
        mesh.modifiers.new("Pipa","ARMATURE").object=obj
        if mesh.data.shape_keys:mesh.data.shape_keys.animation_data_clear()
    # Hide the old handheld accessory from the Blender performance preview.
    for p in (1,3):
        import bmesh
        mesh=bpy.data.objects["Kali - "+str(p)].data
        bm=bmesh.new()
        bm.from_mesh(mesh)
        layer=bm.faces.layers.int["Old prop"]
        bmesh.ops.delete(bm,geom=[f for f in bm.faces if f[layer]],context='FACES')
        bm.to_mesh(mesh)
        bm.free()
    audio=output.parent/'audio/sfx/prim/snd/skill2'
    attacks=[]
    for start,name in [(0,'battle'),(6,'dance')]:
        path=audio/('usk_bard_ready_'+name+'_a.wav')
        attacks.extend(start+t for t in notes(path))
        (scene.sequence_editor or scene.sequence_editor_create()).strips.new_sound(name,str(path),1,1+start*FPS)
    print("Pipa attacks",len(attacks))
    channels={}
    fingers=[]
    def pulse(t,d):return sum(exp(-((t-a-d)/.064)**2) for a in attacks)
    def orient(i,d):return (rest[i+1].translation-rest[i].translation).rotation_difference(V(d))@rest[i].to_quaternion()
    for frame in range(1,scene.frame_end+2):
        t=((frame-1)/FPS)%DURATION
        dip=pulse(t,.015)
        sway=sin(t*pi/3)
        shift=V((0,5.48,0))-rest[1].translation
        absolute={}
        for i in (28,32):
            s=1 if i==28 else -1
            absolute[i]=orient(i,(s*.21,-.105,1))
            absolute[i+1]=orient(i+1,(-s*.08,-1,-.15))
            absolute[i+2]=rest[i+2].to_quaternion()
        absolute[7]=Quaternion((0,1,0),-.18+.126*sway)@Quaternion((1,0,0),.24+.055*cos(t*pi)+.026*dip)@rest[7].to_quaternion()
        curls=[]
        for h,(i,s) in enumerate([(19,-1),(9,1)]):
            y=(10.68+.54*sway+.17*cos(t*pi)) if h else (7.74+.12*sway-.14*dip)
            x=-.42+.26*(y-7.9)
            # Fingertip lands on the front plane of the four strings.
            palm=Quaternion((0,0,1),(pi+.16 if h else -.18)+.067*dip)@Quaternion((0,1,0),.08)
            target=V((x,y,2.99 if h else 3.13-.14*dip))-palm@V((1.51,0,0))
            arm=target-(rest[i].translation+shift)
            a,b=[(rest[k+1].translation-rest[k].translation).length for k in (i,i+1)]
            d=min(arm.length,a+b-.001)
            u=arm.normalized()
            pole=V((s,-1.7 if h else -.79,-.55))
            along=(a*a-b*b+d*d)/(2*d)
            elbow=u*along+(pole-u*pole.dot(u)).normalized()*sqrt(max(0,a*a-along*along))
            absolute[i]=orient(i,elbow)
            absolute[i+1]=orient(i+1,u*d-elbow)
            absolute[i+2]=palm
            for digit,name in enumerate(("Thumb","Index","Middle","Ring","Little")):
                c=(.61+.083*sway+.039*dip if digit==0 else .19+.24*(.5+.5*cos(t*pi*2-digit*1.6))) if h else (.16+.042*digit+.32*pulse(t,[.048,-.03,.004,.031,.064][digit]))
                c=min(.94,c)
                curls.append(c)
                for k in range(1,5):
                    key=hands[h].data.shape_keys.key_blocks[f"{name} {k*25}%"]
                    key.value=max(0,1-abs(4*c-k))
                    key.keyframe_insert("value",frame=frame)
        fingers.extend(curls)
        solved=[]
        for i,n in enumerate(nodes):
            p=solved[parent[i]] if i else Matrix.Identity(4)
            local=rest[parent[i]].inverted()@rest[i] if i else rest[i].copy()
            if i==0:local.translation+=shift
            if i in absolute:
                q=p.to_quaternion().inverted()@absolute[i]
                local=Matrix.Translation(local.translation)@q.to_matrix().to_4x4()
            solved.append(p@local)
            if i not in absolute and i!=0:continue
            key=n["name"]
            values=channels.setdefault(key,[])
            q=local.to_quaternion()
            row=[q.x,q.y,q.z,q.w] if i else list(local.translation)
            if i and values and sum(a*b for a,b in zip(row,values[-4:]))<0:row=[-x for x in row]
            values.extend(row)
            pose=obj.pose.bones[key]
            # Edit bones point along Blender Z. Convert the solved world
            # deformation to the local rest frame of each pose bone.
            world=B@solved[i]@rest[i].inverted()@B.inverted()@pose.bone.matrix_local
            if i:
                pp=obj.pose.bones[nodes[parent[i]]["name"]]
                par=B@solved[parent[i]]@rest[parent[i]].inverted()@B.inverted()@pp.bone.matrix_local
                world=(pp.bone.matrix_local.inverted()@pose.bone.matrix_local).inverted()@par.inverted()@world
            else:world=pose.bone.matrix_local.inverted()@world
            pose.matrix_basis=world
            pose.keyframe_insert("rotation_quaternion" if i else "location",frame=frame)
    prop=instrument()
    with output.open("wb") as stream:
        stream.write(struct.pack("<4sIII",b"PIP1",len(channels),len(prop["positions"])//3,len(prop["indices"])))
        for key,values in channels.items():
            stream.write(struct.pack("<32s",key.encode()))
            stream.write(np.asarray(values,dtype="<f4").tobytes())
        for values in (fingers,prop["positions"],prop["colors"],prop["indices"]):
            stream.write(np.asarray(values,dtype="<u4" if values is prop["indices"] else "<f4").tobytes())
    scene.render.use_sequencer=False
    scene.frame_set(1)
