extends "res://.spirit/controls.gd"


func _initialize() -> void:
	run.call_deferred()


func run() -> void:
	var scene := load("res://main.tscn") as PackedScene
	await physics_frame
	for hold in range(34, 75):
		var game := scene.instantiate()
		root.add_child(game)
		current_scene = game
		key(KEY_SPACE, true)
		await steps(hold)
		check(game.charge == hold, "charge duration")
		var predicted: bool = game.on_target()
		key(KEY_SPACE, false)
		await steps(36)
		check(game.phase in [game.Phase.WIN, game.Phase.MISS], "jump resolved")
		var landed: bool = game.phase == game.Phase.WIN
		check(landed == predicted, "preview matched landing")
		sample_timing(hold, landed)
		game.free()
	finish("RELEASE COMPLETE")
