extends Node2D

enum Phase { READY, CHARGE, JUMP, MISS, WIN }

const START := Vector2(180, 340)
const LAND := 624.0
const RADIUS := 72
const AIR_TICKS := 36
const INK := Color("142346")
const LIGHT := Color("fff4cd")
const MINT := Color("68ffd4")
const GOLD := Color("ffca61")

var phase := Phase.READY
var charge := 0
var paused := false
var space_down := false
var flight := 0
var tick := 0
var demo := "--demo" in OS.get_cmdline_user_args()


func destination() -> float:
	return START.x + 120 + 6 * charge


func on_target() -> bool:
	return absf(destination() - LAND) <= RADIUS


func _input(event: InputEvent) -> void:
	if not event is InputEventKey or event.echo:
		return
	var key: Key = event.keycode if event.keycode else event.physical_keycode
	if key == KEY_ESCAPE and event.pressed:
		paused = not paused
	if key != KEY_SPACE or space_down == event.pressed:
		return
	space_down = event.pressed
	if space_down and not paused and phase in [Phase.READY, Phase.MISS, Phase.WIN]:
		charge = 0
		phase = Phase.CHARGE
	elif not space_down and phase == Phase.CHARGE:
		flight = 0
		if paused:
			charge = 0
			phase = Phase.READY
		else:
			phase = Phase.JUMP


func _demo_key(down: bool) -> void:
	var event := InputEventKey.new()
	event.keycode = KEY_SPACE
	event.pressed = down
	Input.parse_input_event(event)
	Input.flush_buffered_events()


func _physics_process(_delta: float) -> void:
	queue_redraw()
	if paused:
		return
	tick += 1
	if demo:
		match tick:
			20, 100:
				_demo_key(true)
			40, 154:
				_demo_key(false)
			230:
				get_tree().quit(0 if phase == Phase.WIN else 1)
	if phase == Phase.CHARGE:
		charge = mini(90, charge + 1)
	elif phase == Phase.JUMP:
		flight += 1
		if flight == AIR_TICKS:
			phase = Phase.WIN if on_target() else Phase.MISS
			if demo:
				print("SKIPLIGHT LANDED" if phase == Phase.WIN else "SKIPLIGHT MISS")


func _label(y: int, text: String, size: int, color: Color = LIGHT) -> void:
	draw_string(
		ThemeDB.fallback_font, Vector2(0, y), text, HORIZONTAL_ALIGNMENT_CENTER, 960, size, color
	)


func _bay() -> void:
	for i in 90:
		var color := INK.lerp(Color("ce617b"), pow(i / 89.0, 2))
		draw_rect(Rect2(0, i * 4, 960, 4), color)
	for i in 62:
		var glow := 0.45 + 0.3 * sin(tick * 0.05 + i)
		draw_circle(Vector2(i * 283 % 960, i * 73 % 228), 1.3, Color(LIGHT, glow))
	var sun := Vector2(798, 248)
	for i in [4, 3, 2, 1]:
		draw_circle(sun, 50 + i * 14, Color(GOLD, 0.07))
	draw_circle(sun, 50, GOLD, true, -1, true)
	for i in 2:
		var points := PackedVector2Array([Vector2(0, 360)])
		for x in range(0, 961, 12):
			var y := 286 + 36 * i + 26 * sin(x * 0.013 + i) + 9 * cos(x * 0.04)
			points.append(Vector2(x, y))
		points.append(Vector2(960, 360))
		draw_colored_polygon(points, [Color("623863"), INK][i])
	draw_rect(Rect2(0, 360, 960, 180), Color("112a4c"))
	for i in 62:
		var p := Vector2(i * 73 % 960 + 4 * sin(i + tick * 0.05), 364 + i * 43 % 83)
		draw_line(p, p + Vector2(16, 0), Color(MINT, 0.15), 2)
	for i in 14:
		var p := Vector2(sun.x + 21 * sin(i * 7.4 + tick * 0.04), 365 + i * 5)
		var d := Vector2(40 - 2 * i, 0)
		draw_line(p - d, p + d, Color(GOLD, 0.56 - i * 0.03), 3)


func _island(x: float, color: Color) -> void:
	var rock := Rect2(x - RADIUS, START.y, 2 * RADIUS, 52)
	draw_rect(rock, Color("0b1b35"))
	for i in 6:
		var p := rock.position + Vector2(6 + i * 24, 5)
		draw_line(p, p + Vector2(0, 8 + i * 7 % 32), Color(color, 0.19), 6)
	draw_rect(Rect2(rock.position, Vector2(rock.size.x, 6)), color)
	draw_rect(Rect2(rock.position - Vector2(0, 4), Vector2(rock.size.x, 4)), Color(LIGHT, 0.75))


func _path(t: float) -> Vector2:
	var p := START.lerp(Vector2(destination(), START.y), t)
	p.y -= 4 * t * (1.0 - t) * (90 + charge)
	if not on_target():
		p.y += 48 * pow(t, 8)
	return p


func _draw() -> void:
	_bay()
	_island(START.x, Color("8ebcff"))
	var aimed := on_target() and phase in [Phase.CHARGE, Phase.JUMP, Phase.WIN]
	_island(LAND, MINT if aimed else GOLD)
	_label(50, "S K I P L I G H T", 20, GOLD)
	var title := "Hold SPACE to aim"
	var hint := "Release when the dotted arc reaches the gold island"
	var p := START
	match phase:
		Phase.CHARGE:
			if aimed:
				title = "Release now!"
				hint = "Let go of SPACE to jump"
			elif destination() > LAND:
				title = "Too far"
				hint = "Release SPACE and try a shorter hold"
			else:
				title = "Keep holding"
				hint = "Wait for the gold island to glow"
			for i in range(1, 24):
				draw_circle(_path(i / 24.0), 3, MINT if aimed else LIGHT)
			draw_arc(_path(1), 9, 0, TAU, 32, MINT if aimed else LIGHT, 3, true)
		Phase.JUMP:
			title = ""
			hint = ""
			p = _path(float(flight) / AIR_TICKS)
		Phase.MISS:
			title = "Too short" if destination() < LAND else "Too far"
			hint = "Hold SPACE to retry"
			draw_arc(_path(1), 18, PI, TAU, 24, MINT, 3, true)
		Phase.WIN:
			p = _path(1)
			title = "Landed!"
			hint = "Hold SPACE to play again"
	# Glowbug. Its feet follow the exact same arc as the aim preview.
	p.y -= 18
	draw_circle(p, 32 + 2 * sin(tick * 0.1), Color(GOLD, 0.16))
	for s in [-1, 1]:
		var wing := p + Vector2(-17, s * (7 + 3 * sin(tick * 0.45)))
		draw_circle(wing, 8, LIGHT, true, -1, true)
	draw_circle(p, 19, INK, true, -1, true)
	draw_circle(p, 16, GOLD, true, -1, true)
	for x in [1, 10]:
		draw_circle(p + Vector2(x, -3), 2.5, INK, true, -1, true)
	draw_arc(p + Vector2(5, 1), 4, 0, PI, 12, INK, 2, true)
	if paused:
		draw_rect(Rect2(0, 0, 960, 540), Color(INK, 0.68))
		title = "Paused"
		hint = "Press ESC to resume"
	_label(123, title, 38, MINT if aimed and not paused else LIGHT)
	_label(479, hint, 23)
	if not paused:
		_label(515, "ESC   /   Pause", 15, Color("a9c5d4"))
