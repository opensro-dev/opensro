# ===========================================================================
# preview.gd - import the Blender rig into Godot and verify its wind cycle.
# ===========================================================================
extends SceneTree

func _initialize():
    var folder = OS.get_cmdline_user_args()[0]
    var document = GLTFDocument.new()
    var state = GLTFState.new()
    if document.append_from_file(folder.path_join("Treasure.glb"), state) != OK:
        quit(1)
        return
    var ship = document.generate_scene(state)
    root.add_child(ship)
    var rigged = 0
    var triangles = 0
    for part in ship.find_children("*", "MeshInstance3D", true, false):
        var mesh = part.mesh
        if mesh.get_blend_shape_count() in [2,24]:
            rigged += 1
        for i in mesh.get_surface_count():
            triangles += mesh.surface_get_array_index_len(i) / 3
    var player = ship.find_child("AnimationPlayer", true, false)
    if rigged != 6 or not player or not player.get_animation_list().size():
        printerr("Missing sails or animation ", rigged)
        quit(1)
        return
    print("Morphed meshes ",rigged," triangles ",triangles," animations ",player.get_animation_list())
    var wind = Animation.new()
    wind.length = 6.0
    wind.loop_mode = Animation.LOOP_LINEAR
    for name in player.get_animation_list():
        var anim = player.get_animation(name)
        for i in anim.get_track_count():
            anim.copy_track(i,wind)
    if wind.get_track_count() != 122:
        quit(1)
        return
    player.get_animation_library("").add_animation("Wind",wind)
    player.autoplay = "Wind"
    var camera = Camera3D.new()
    ship.add_child(camera)
    camera.owner = ship
    camera.position = Vector3(-710,320,215)
    camera.look_at_from_position(camera.position, Vector3(0,122,0))
    camera.fov = 34
    var light = DirectionalLight3D.new()
    ship.add_child(light)
    light.owner = ship
    light.rotation_degrees = Vector3(-46,-48,0)
    light.shadow_enabled = true
    var env = Environment.new()
    env.background_mode = Environment.BG_COLOR
    env.background_color = Color("bed0d2")
    env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
    env.ambient_light_color = Color.WHITE
    env.ambient_light_energy = .6
    camera.environment = env
    var preview = folder.path_join("Godot")
    DirAccess.make_dir_recursive_absolute(preview)
    var config = ConfigFile.new()
    config.set_value("application","config/name","Treasure ship")
    config.set_value("application","run/main_scene","res://Treasure.scn")
    config.set_value("rendering","renderer/rendering_method","gl_compatibility")
    config.set_value("display","window/size/viewport_width",1200)
    config.set_value("display","window/size/viewport_height",850)
    if config.save(preview.path_join("project.godot")) != OK:
        quit(1)
        return
    var packed = PackedScene.new()
    if packed.pack(ship) != OK or ResourceSaver.save(packed, preview.path_join("Treasure.scn")) != OK:
        quit(1)
        return
    quit()
