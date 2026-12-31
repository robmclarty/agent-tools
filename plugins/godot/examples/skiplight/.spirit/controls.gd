extends SceneTree
## Optional base for external drivers. Send events through the engine and inspect
## the game's own consequences. Keep assertions and reset policy in the driver.

var failures := 0


func send(event: InputEvent) -> void:
	Input.parse_input_event(event)
	Input.flush_buffered_events()


func key(code: Key, pressed: bool, echo := false) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.physical_keycode = code
	event.pressed = pressed
	event.echo = echo
	send(event)


func tap(code: Key) -> void:
	key(code, true)
	key(code, false)


func button(device: int, code: JoyButton, pressed: bool) -> void:
	var event := InputEventJoypadButton.new()
	event.device = device
	event.button_index = code
	event.pressed = pressed
	send(event)


func axis(device: int, code: JoyAxis, value: float) -> void:
	var event := InputEventJoypadMotion.new()
	event.device = device
	event.axis = code
	event.axis_value = value
	send(event)


func steps(count: int) -> void:
	for i in count:
		await physics_frame


func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		printerr("FAILED ", what)


func sample_timing(tick: int, hit: bool) -> void:
	print(
		"GODOT TIMING ", Engine.physics_ticks_per_second, " ", tick, " ", "hit" if hit else "miss"
	)


func finish(marker: String) -> void:
	if not failures:
		print(marker)
	quit(int(failures > 0))
