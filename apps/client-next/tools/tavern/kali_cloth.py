"""Bake two pinned textile panels into a small local-space displacement cache."""
import bpy
import math
import struct
import numpy as np


def simulate(stream):
    scene = bpy.context.scene
    fps, frames = 24, 265
    scene.render.fps = fps
    scene.frame_end = frames
    scene.gravity = (0, 0, -2.4)
    cols, rows = 17, 13
    panels = []
    for skirt in (False, True):
        # Metres. The gathered edge travels down from the two hand contacts.
        # The second panel swings from its waistband with the weight shift.
        width, height = (.51, .56) if skirt else (.26, .265)
        def panel_point(i, j):
            u, v = i/(cols-1), j/(rows-1)
            pleat = .003 * math.sin(u * math.pi * 8 + v * 1.4)
            return (int(skirt) + (u-.5)*width, pleat, height*v)
        vertices = [panel_point(i,j) for j in range(rows) for i in range(cols)]
        faces = [(a,a+1,a+1+cols,a+cols) for a in range(cols*(rows-1)) if a%cols != cols-1]
        name = "Skirt fall" if skirt else "Gathered silk"
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name,mesh)
        scene.collection.objects.link(obj)
        obj.location = (3,0,1)
        obj.hide_render = True
        pin = obj.vertex_groups.new(name="Stitches")
        pin.add(list(range(cols*(rows-1),cols*rows)), 1, "REPLACE")
        if not skirt:
            pin.add(list(range(cols)), 1, "REPLACE")
        obj.shape_key_add(name="Rest")
        for side in (-1,1):
            key = obj.shape_key_add(name="Left" if side<0 else "Right")
            key.slider_min = -1
            for i,(x,y,z) in enumerate(vertices):
                weight = (.5+side*((i%cols)/(cols-1)-.5))*z/height
                key.data[i].co = (x + (.019 if skirt else -.006*side)*weight,
                                  y + (.012 if skirt else .017)*weight,
                                  z - (.006*side if skirt else .226)*weight)
            for frame in range(1,frames+1,2):
                t = (frame-1)/fps - (.18 if side<0 else 0)
                def ease(start,duration):
                    f = min(1,max(0,(t-start)/duration))
                    return f*f*(3-2*f)
                pull = .2*ease(2.18,1.12)+.8*ease(2.75,2.45)
                key.value = (.42*math.sin(math.pi*t/2)+.55*math.sin(math.pi*pull)) if skirt else pull
                key.keyframe_insert("value",frame=frame)
        mod = obj.modifiers.new("Silk inertia", "CLOTH")
        mod.settings.quality = 7
        mod.settings.vertex_group_mass = pin.name
        mod.settings.mass = .14
        mod.settings.bending_stiffness = .14 if skirt else .035
        mod.settings.air_damping = 3
        mod.collision_settings.use_collision = False
        mod.point_cache.frame_end = frames
        panels.append((obj,np.array(vertices)))
    samples = []
    for frame in range(1,frames+1):
        scene.frame_set(frame)
        graph = bpy.context.evaluated_depsgraph_get()
        pair = []
        for obj,rest in panels:
            xyz = np.array([v.co[:] for v in obj.evaluated_get(graph).data.vertices])
            # Subtract the imposed motion. The game supplies its own curved
            # body envelope and skeletal transform, only the wrinkles transfer.
            delta = (xyz-rest).reshape(rows,cols,3)
            v = np.linspace(0,1,rows)[:,None,None]
            delta -= v*delta[-1:]
            pair.append(delta)
        samples.append(pair)
    samples = np.array(samples)
    assert np.isfinite(samples).all()
    # Seamless four-second idle after the hands release.
    for i in range(fps+1):
        f = i/fps
        samples[-fps-1+i] += (samples[6*fps+i]-samples[-fps-1+i])*(f*f*(3-2*f))
    print("Cloth RMS metres",np.sqrt(np.mean(samples**2,axis=(0,2,3))))
    stream.write(struct.pack("<4s4H",b"CLT1",cols,rows,frames,fps))
    stream.write(np.round(127*np.tanh(samples/.042)).astype("i1").tobytes())
    scene.frame_set(1)
