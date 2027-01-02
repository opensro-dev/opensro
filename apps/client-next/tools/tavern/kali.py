"""Blender background bake for the Black Gull resident. Never overwrite the shared NPC."""
import bpy
import json
import struct
import sys
from pathlib import Path
from mathutils import Vector

source, output, project = map(Path, sys.argv[sys.argv.index("--")+1:])
raw = source.read_bytes()
end = 20 + struct.unpack_from("<I",raw,12)[0]
doc = json.loads(raw[20:end])
bpy.ops.wm.read_factory_settings(use_empty=True)

def read(index):
    a=doc["accessors"][index]
    view=doc["bufferViews"][a["bufferView"]]
    fmt="<"+{"SCALAR":"1","VEC3":"3","VEC2":"2","VEC4":"4"}[a["type"]]+{5126:"f",5125:"I",5123:"H",5121:"B"}[a["componentType"]]
    begin=end+8+view.get("byteOffset",0)+a.get("byteOffset",0)
    return list(struct.iter_unpack(fmt,raw[begin:begin+struct.calcsize(fmt)*a["count"]]))

def midpoint_weights(left,right):
    merged={}
    for v in (left,right):
        for j,w in v.items(): merged[j]=merged.get(j,0)+w*.5
    best=sorted(merged.items(),key=lambda p:-p[1])[:4]
    total=sum(w for _,w in best)
    return {j:w/total for j,w in best if w}

def xyz(p):return (p.x,-p.z,p.y)
def cage(points,faces):
    mesh=bpy.data.meshes.new("Kali")
    mesh.from_pydata([xyz(p) for p in points],[],faces)
    mesh.update()
    return mesh

def bake(part,stream):
    primitive=doc["meshes"][part]["primitives"][0]
    def attr(name):return read(primitive["attributes"][name])
    points=list(map(Vector,attr("POSITION")))
    uv=list(map(Vector,attr("TEXCOORD_0")))
    weights=[dict((j,w) for j,w in zip(js,ws) if w) for js,ws in zip(attr("JOINTS_0"),attr("WEIGHTS_0"))]
    indices=[i for i, in read(primitive["indices"])]
    faces=[indices[i:i+3] for i in range(0,len(indices),3)]
    n=len(points)
    assert n==[32,73,396,343][part]
    parents=[]
    # Interpolating subdivision: keep every authored vertex, even on the
    # eyelids. Bend new samples toward the two Blender tangent planes.
    for depth in range(2):
        mesh=cage(points,faces)
        # Match UV seam curvature by averaging normals at coincident points.
        normals={}
        def key(i):return tuple(round(c,5) for c in points[i])
        for v in mesh.vertices:
            a,b,c=v.normal
            k=key(v.index)
            normals[k]=normals.get(k,Vector((0,0,0)))+Vector((a,c,-b))
        for v in normals.values():v.normalize()
        edges={}
        for edge in mesh.edges:
            a,b=sorted(edge.vertices)
            pa,pb=points[a],points[b]
            mid=(pa+pb)*.5
            na,nb=normals[key(a)],normals[key(b)]
            # Keep the flat eye cards, embroidery and held prop sharp.
            if part>=2 and mid.z>-2 and na.dot(nb)>.12:
                offset=(na*(pa-mid).dot(na)+nb*(pb-mid).dot(nb))*.25
                limit=.014 if mid.y>14.45 else .029
                if offset.length>limit:offset.length=limit
                mid+=offset
            edges[a,b]=len(points)
            parents.append((a,b))
            points.append(mid)
            weights.append(midpoint_weights(weights[a],weights[b]))
            uv.append((uv[a]+uv[b])*.5)
        refined=[]
        for a,b,c in faces:
            ab,bc,ca=[edges[tuple(sorted(pair))] for pair in [(a,b),(b,c),(c,a)]]
            refined.extend([(a,ab,ca),(ab,b,bc),(ca,bc,c),(ab,bc,ca)])
        faces=refined
        bpy.data.meshes.remove(mesh)
    mesh=cage(points,faces)
    if part in (1,3):
        lo,hi=(49,68) if part==1 else (176,195)
        prop=mesh.attributes.new("Old prop","INT","FACE")
        for face in mesh.polygons:
            prop.data[face.index].value=int(lo<=indices[(face.index//16)*3]<=hi)
    obj=bpy.data.objects.new("Kali - "+str(part),mesh)
    bpy.context.collection.objects.link(obj)
    uv_layer=mesh.uv_layers.new(name="Native atlas")
    for loop in mesh.loops:
        u,v=uv[loop.vertex_index]
        uv_layer.data[loop.index].uv=(u,1-v)
    groups=[obj.vertex_groups.new(name=doc["nodes"][j]["name"]) for j in doc["skins"][0]["joints"]]
    for i,values in enumerate(weights):
        for j,w in values.items():groups[j].add([i],w,"REPLACE")
    for f in mesh.polygons:f.use_smooth=True
    # Only new positions and topology go to the client. The live NPC
    # supplies the original skin palette, UVs and material animation.
    stream.write(struct.pack("<III",n,len(parents),len(faces)*3))
    for (a,b),p in zip(parents,points[n:]):stream.write(struct.pack("<HHfff",a,b,*p))
    for face in faces:stream.write(struct.pack("<HHH",*face))
    print("Kali",part,len(points),"vertices",len(faces),"triangles")

with output.open("wb") as stream:
    stream.write(b"KAL1")
    for part in range(4):bake(part,stream)
    sys.path.insert(0,str(Path(__file__).parent))
    from kali_cloth import simulate
    simulate(stream)
    from kali_material import textures
    textures(raw,doc,end,project.parent,stream)
    from kali_hands import hands
    hands(raw,doc,end,stream)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(project))
from kali_pipa import bake as pipa
pipa(doc,output.with_name("black-gull-pipa.bin"))
bpy.ops.wm.save_as_mainfile(filepath=str(project.with_name("Kali-Pipa.blend")))
