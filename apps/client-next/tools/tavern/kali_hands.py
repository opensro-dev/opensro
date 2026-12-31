"""Hand-local lofts. Export the same five independently keyed digits used in Blender."""
import bpy
import bmesh
import math
import struct
from mathutils import Vector, Matrix

NAMES = ("Thumb", "Index", "Middle", "Ring", "Little")
SIDES = 12


def loft(digit, curl):
    # Rings are perpendicular to each phalanx. Ease the radius over each joint.
    if digit == 0:
        rings = [(-.09,0,.033,.225,.124), (.08,0,.03,.263,.159),
                 (.26,0,.026,.284,.162), (.53,-.01,.018,.333,.166),
                 (.75,.014,.025,.365,.146), (.865,.012,.02,.36,.119),
                 (.927,.0,.017,.32,.086), (.955,0,.015,.25,.033)]
        for x,y,z,w,h in rings:
            yield Vector((x,y,z)), Vector((0,w,0)), Vector((0,0,h))
        return
    if digit == 1:
        # Thumb rotates across the palm to meet the curled index pad.
        pos = Vector((.37,-.185,-.014))
        lengths = (.334,.29,.28)
        pitches = (.26+.12*curl,.32+.14*curl,.19+.22*curl)
        spreads = (-.59+.40*curl,-.31+.52*curl,.04+.26*curl)
        radius = .099
    else:
        i = digit-2
        pos = Vector(((.83,.849,.832,.795)[i],(-.242,-.069,.106,.267)[i],.023))
        length = (.854,.919,.852,.717)[i]
        lengths = (length*.446,length*.303,length*.251)
        pitches = (.08+.48*curl,.19+1.26*curl,.31+1.92*curl)
        spreads = [(-.105,-.027,.049,.16)[i]*(1-.93*curl)]*3
        radius = (.081,.084,.079,.069)[i]
    for joint,(length,pitch,yaw) in enumerate(zip(lengths,pitches,spreads)):
        frame = Matrix.Rotation(yaw,3,'Z') @ Matrix.Rotation(pitch,3,'Y')
        rings = [(0,1.0),(.24,.965),(.71,.91),(.87,.97)]
        if joint == 2:
            rings = [(0,.96),(.22,.91),(.57,.872),(.80,.76),(.94,.5),(1,.19)]
        for t,r in rings:
            f = frame
            if joint and t == 0:
                f = Matrix.Rotation((yaw+spreads[joint-1])/2,3,'Z') @ Matrix.Rotation((pitch+pitches[joint-1])/2,3,'Y')
            size = radius*r*(1.16 if joint==0 and digit==1 else 1)
            if joint==0 and digit==1:
                size *= .35 if t==0 else (1.19 if t<.5 else 1)
            if joint==0 and digit>1 and t==0:
                size *= .65
            yield pos + frame @ Vector((length*t,0,0)), f @ Vector((0,size,0)), f @ Vector((0,0,size*.94))
        pos += frame @ Vector((length,0,0))


def hands(raw,doc,end,stream):
    skin = doc["skins"][0]
    acc = doc["accessors"][skin["inverseBindMatrices"]]
    view = doc["bufferViews"][acc["bufferView"]]
    stream.write(b"HND1")
    for part,side,sign in [(2,"R",-1),(3,"L",1)]:
        bone = "Bip01 "+side+" Hand"
        joint = next(i for i,j in enumerate(skin["joints"]) if doc["nodes"][j]["name"]==bone)
        off = end+8+view.get("byteOffset",0)+acc.get("byteOffset",0)+64*joint
        inv = Matrix(list(struct.iter_unpack("<4f",raw[off:off+64]))).transposed()
        bind = inv.inverted()
        rot = Matrix.Rotation(math.pi/2,4,'X')
        obj = bpy.data.objects["Kali - "+str(part)]
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.verts.index_update()
        remove = []
        for v in bm.verts:
            x,y,z = inv @ rot.inverted() @ v.co
            if .156<x<1.95 and abs(y)<.7 and abs(z)<.8:
                remove.append(v)
        mask = [v.index for v in remove]
        bmesh.ops.delete(bm,geom=remove,context="VERTS")
        bm.to_mesh(obj.data)
        bm.free()
        poses = [[] for _ in range(5)]
        faces, labels, uv = [],[],[]
        for digit in range(6):
            start = len(labels)
            for k,pose in enumerate(poses):
                for ring,(center,w,h) in enumerate(loft(digit,k/4)):
                    for a in range(SIDES):
                        angle = math.tau*a/SIDES
                        v = center+w*math.cos(angle)+h*math.sin(angle)
                        v.y *= sign
                        pose.append(bind @ v)
                        if k: continue
                        labels.append(digit)
                        uv.append(((165+v.y*20)/512,(150-10*v.x)/256))
                        if ring:
                            b = start+ring*SIDES
                            i,j = b+a,b+(a+1)%SIDES
                            faces.append((i-SIDES,j-SIDES,j,i))
            faces.extend([tuple(reversed(range(start,start+SIDES))),tuple(range(len(labels)-SIDES,len(labels)))])
        if sign<0: faces=[face[::-1] for face in faces]
        mesh = bpy.data.meshes.new(bone)
        mesh.from_pydata([rot @ p for p in poses[0]],[],faces)
        mesh.update()
        hand = bpy.data.objects.new(bone,mesh)
        bpy.context.collection.objects.link(hand)
        hand.vertex_groups.new(name=bone).add(list(range(len(labels))),1,"REPLACE")
        hand.data.materials.append(obj.data.materials[0])
        layer = mesh.uv_layers.new(name="Native atlas")
        for loop in mesh.loops:
            u,v = uv[loop.vertex_index]
            layer.data[loop.index].uv=(u,1-v)
        for f in mesh.polygons: f.use_smooth=True
        hand.shape_key_add(name="Rest")
        for digit,name in enumerate(NAMES,1):
            for k in range(1,5):
                key=hand.shape_key_add(name=f"{name} {k*25}%",from_mix=False)
                for i,label in enumerate(labels):
                    if digit==label:key.data[i].co=rot @ poses[k][i]
                delay=(.055,0,.035,.075,.12)[digit-1]+(.18 if sign<0 else 0)
                for t,c in [(1.74+.09*i,i) for i in range(5)]+[(5.22+.087*i,4-i) for i in range(5)]:
                    key.value=float(c==k)
                    key.keyframe_insert("value",frame=1+round((t+delay)*24))
                key.value=0
        mesh.calc_loop_triangles()
        stream.write(struct.pack("<4H",joint,len(mask),len(labels),len(mesh.loop_triangles)*3))
        stream.write(struct.pack(f"<{len(mask)}H",*mask))
        for i,v in enumerate(mesh.vertices):
            normal=rot.inverted().to_3x3() @ v.normal
            stream.write(struct.pack("<I20f",labels[i],*uv[i],*normal,*(x for pose in poses for x in pose[i])))
        for f in mesh.loop_triangles:stream.write(struct.pack("<3H",*f.vertices))
        print(bone,len(mask),"old vertices replaced by",len(labels))
    bpy.context.scene.frame_set(1)
