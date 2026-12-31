extends "res://.spirit/controls.gd"


func _initialize() -> void:
	run.call_deferred()


func run() -> void:
	var game := load("res://main.tscn").instantiate() as Node
	root.add_child(game)
	current_scene = game
	await physics_frame
	key(KEY_SPACE, true)
	await steps(41)
	check(game.charge == 41 and not game.on_target(), "one tick short")
	key(KEY_SPACE, false)
	await steps(36)
	check(game.phase == game.Phase.MISS, "miss is visible")

	# Recovery. Freeze a held action, then check the first live step before releasing.
	key(KEY_SPACE, true)
	await steps(24)
	tap(KEY_ESCAPE)
	await steps(12)
	check(game.paused and game.charge == 24, "frozen during pause")
	tap(KEY_ESCAPE)
	await steps(1)
	check(game.phase == game.Phase.CHARGE and game.charge == 25, "held across pause")
	await steps(29)
	check(game.charge == 54 and game.on_target(), "landing cue on retry")
	key(KEY_SPACE, false)
	await steps(1)
	check(game.phase == game.Phase.JUMP, "release commits jump")
	key(KEY_SPACE, true)
	await steps(35)
	check(game.phase == game.Phase.WIN, "held across win")
	tap(KEY_RIGHT)
	key(KEY_SPACE, true, true)
	await steps(2)
	check(game.phase == game.Phase.WIN, "unrelated key and echo must not restart")
	key(KEY_SPACE, false)
	check(game.phase == game.Phase.WIN, "release alone must not restart")
	key(KEY_SPACE, true)
	await steps(8)
	check(game.phase == game.Phase.CHARGE and game.charge == 8, "fresh replay")
	tap(KEY_ESCAPE)
	key(KEY_SPACE, false)
	tap(KEY_ESCAPE)
	await steps(2)
	check(game.phase == game.Phase.READY and game.charge == 0, "paused release cancels")
	finish("JUMP COMPLETE")
