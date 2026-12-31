extends SceneTree
## Smoke test only. Author a separate driver for a player decision.


func _initialize() -> void:
	_check.call_deferred()


func _check() -> void:
	var scene_path := str(ProjectSettings.get_setting("application/run/main_scene", ""))
	if scene_path.is_empty() or not ResourceLoader.exists(scene_path, "PackedScene"):
		printerr("FAIL: missing main scene")
		quit(1)
		return
	var scene := load(scene_path) as PackedScene
	if not scene or not scene.can_instantiate():
		printerr("FAIL: invalid main scene")
		quit(1)
		return
	var main := scene.instantiate()
	root.add_child(main)
	current_scene = main
	await process_frame
	await process_frame
	if not is_instance_valid(current_scene) or not current_scene.is_inside_tree():
		printerr("FAIL: main scene did not stay in the tree")
		quit(1)
		return
	print("BOOT COMPLETE errors=0")
	quit(0)
