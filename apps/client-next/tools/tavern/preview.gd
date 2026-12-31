# ===========================================================================
# preview.gd - import the tavern, place the lantern lights and save a playable Godot scene.
# ===========================================================================
extends SceneTree

func _initialize():
    var folder = OS.get_cmdline_user_args()[0]
    var document = GLTFDocument.new()
    var state = GLTFState.new()
    if document.append_from_file(folder.path_join("Gull.glb"), state) != OK:
        quit(1)
        return
    var inn = document.generate_scene(state)
    root.add_child(inn)
    var parts = inn.find_children("*", "MeshInstance3D", true, false)
    if parts.is_empty():
        quit(1)
        return
    for x in [-45,-27,-9,9,27,45]:
        var lantern = OmniLight3D.new()
        inn.add_child(lantern)
        lantern.owner = inn
        lantern.position = Vector3(x,9,26.4)
        lantern.light_color = Color("ff9c49")
        lantern.omni_range = 38
        lantern.light_energy = 2
    for part in ["taproom","loft"]:
        var room_state = GLTFState.new()
        if document.append_from_file(folder.path_join(part+".glb"), room_state) != OK:
            quit(1)
            return
        var room = document.generate_scene(room_state)
        var scene = PackedScene.new()
        if scene.pack(room) != OK or ResourceSaver.save(scene,folder.path_join(part+".scn")) != OK:
            quit(1)
            return
        room.free()
    var camera = Camera3D.new()
    inn.add_child(camera)
    camera.owner = inn
    camera.position = Vector3(98,85,269)
    camera.look_at_from_position(camera.position, Vector3(0,18,0))
    camera.fov = 34
    var light = DirectionalLight3D.new()
    inn.add_child(light)
    light.owner = inn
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
    config.set_value("application","config/name","The Black Gull")
    config.set_value("application","run/main_scene","res://Gull.scn")
    config.set_value("rendering","renderer/rendering_method","gl_compatibility")
    config.set_value("display","window/size/viewport_width",1200)
    config.set_value("display","window/size/viewport_height",850)
    if config.save(preview.path_join("project.godot")) != OK:
        quit(1)
        return
    var packed = PackedScene.new()
    if packed.pack(inn) != OK or ResourceSaver.save(packed, preview.path_join("Gull.scn")) != OK:
        quit(1)
        return
    quit()
