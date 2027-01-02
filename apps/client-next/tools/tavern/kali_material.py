"""Create packed Blender materials from the resident's own BC1 atlases."""
from pathlib import Path
import bpy
import numpy as np
import struct


def unpack_bc1(raw, start):
    w,h,codec = struct.unpack_from("<II4s",raw,start+4)
    assert codec == b"DXT1"
    blocks = np.frombuffer(raw,"<u2",w*h//4,start+20).reshape(-1,4)
    a,b = blocks[:,:2].T
    def rgb(x):
        return np.stack((x>>11,(x>>5)&63,x&31,np.ones_like(x)),axis=1)/[31,63,31,1]
    lo,hi = rgb(a),rgb(b)
    opaque = (a>b)[:,None]
    palette = np.stack((lo,hi,np.where(opaque,(lo*2+hi)/3,(lo+hi)/2),
                        np.where(opaque,(hi*2+lo)/3,0)),axis=1)
    bits = blocks[:,2].astype("uint32") | (blocks[:,3].astype("uint32")<<16)
    ix = (bits[:,None]>>(2*np.arange(16)))&3
    return palette[np.arange(len(ix))[:,None],ix].reshape(h//4,w//4,4,4,4).transpose(0,2,1,3,4).reshape(h,w,4)


def cubic(a,axis):
    # Bounded Catmull-Rom reconstruction keeps dark lashes and fine gold trim.
    x = (np.arange(a.shape[axis]*4)+.5)/4-.5
    i = np.floor(x).astype(int)
    t = (x-i).reshape((-1,1,1) if axis==0 else (1,-1,1))
    p,q,r,s = (np.take(a,i+k,axis=axis,mode="clip") for k in (-1,0,1,2))
    value = q+.5*t*(r-p+t*(2*p-5*q+4*r-s+t*(3*(q-r)+s-p)))
    return np.clip(value,np.minimum(q,r)-.012,np.maximum(q,r)+.012)


def material(raw,doc,end,index,folder):
    view = doc["bufferViews"][doc["images"][index]["bufferView"]]
    src = unpack_bc1(raw,end+8+view.get("byteOffset",0))
    # Smooth low-contrast BC1 steps without blurring painted edges.
    rgb = src[:,:,:3]
    for axis in (0,1):
        for d in (-1,1):
            delta = np.roll(rgb,d,axis=axis)-rgb
            rgb += .17*delta*np.exp(-np.sum(delta**2,axis=2,keepdims=True)/.004)
    dst = cubic(cubic(src,0),1)
    h,w = dst.shape[:2]
    y,x = (np.indices((h,w))+.5)/4
    rgb = dst[:,:,:3]
    detail = rgb-sum(np.roll(rgb,d,axis=a) for a in (0,1) for d in (-3,3))*.25
    rgb += .37*detail
    if index:
        hair = (x<131)&(y<120)&((x>56+13*np.cos((y-60)*.036))|(y<18))
        angle = np.arctan2(y-43,x-82)
        fibers = np.sin(185*angle+.14*np.hypot(y-43,x-82))*.024
        textile = ((x>328)&(x<495))|((x>212)&(x<324)&(y>102)&(y<206)&
                   ((x<253)|(y>158)))
        weave = .021*np.cos(8*x+.18*np.sin(y))+.018*np.sin(7*y+.5*np.cos(x))
        sheen = .029*np.sin(.34*x+.67*np.sin(.13*y))
        rgb *= (1+hair*fibers+textile*(weave+sheen))[:,:,None]
        # Preserve eye shape and colour. Catch light on the painted iris.
        rgb += .34*np.exp(-((x-25.7)**2+(y-55.6)**2)/.39)[:,:,None]
    else:
        hair = (x<106)|(y<84)
        rgb *= (1+.036*hair*np.sin(7*x+.016*(y-42)**2+.8*np.sin(.7*x)))[:,:,None]
    name = "Kali - " + ("Embroidered silk" if index else "Hair")
    image = bpy.data.images.new(name,width=w,height=h,alpha=True)
    image.alpha_mode = "STRAIGHT"
    image.pixels.foreach_set(np.ascontiguousarray(dst[::-1].clip(0,1),dtype=np.float32).ravel())
    image.filepath_raw = str(folder/("kali-"+str(index)+".png"))
    image.file_format = "PNG"
    image.save()
    image.pack()
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.location = (-460,250)
    shader = nodes.get("Principled BSDF")
    for a,b in (("Color","Base Color"),("Alpha","Alpha")):
        mat.node_tree.links.new(tex.outputs[a],shader.inputs[b])
    return mat,Path(image.filepath_raw).read_bytes()


def textures(raw,doc,end,folder,stream):
    for index in range(2):
        mat,png = material(raw,doc,end,index,folder)
        for part,m in enumerate(doc["meshes"]):
            material_id = m["primitives"][0]["material"]
            tex = doc["materials"][material_id]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
            if doc["textures"][tex]["source"] == index:
                bpy.data.objects["Kali - "+str(part)].data.materials.append(mat)
        stream.write(struct.pack("<I",len(png)))
        stream.write(png)
