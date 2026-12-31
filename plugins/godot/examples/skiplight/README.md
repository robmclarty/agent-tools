# Skiplight

A one-button game for testing first attempts. Hold **Space** to aim. Release
when the arc reaches the island. Miss short or long and try again. **Esc**
pauses. Keep holding through pause to preserve the jump, or release during
pause to cancel it. After landing, a new press starts again. The game is silent.

Use a working copy outside the installed plugin. From a terminal in the
plugin directory, with Godot 4.8 and Node 22 or newer on PATH, run

```sh
runner="$PWD/scripts/godot.mjs"
trial=$(mktemp -d)
cp -R examples/skiplight "$trial/game"
cd "$trial/game"
godot --path .
```

When the game closes, run the controls and timing checks.

```sh
node "$runner" playtest jump
node "$runner" playtest release
node "$runner" verify --all --preset macOS
```

The [jump driver](.spirit/jump.gd) falls short by one tick. It holds a
second attempt through pause, lands and holds through victory. It checks
unrelated input, repeat, release and a fresh press separately. The last
trial cancels while paused. These are synthetic events at 60 physics ticks/s.

The [release driver](.spirit/release.gd) tries every hold from 34 to 74 ticks
from a fresh scene. It compares the aim prediction to the actual outcome.
Ticks 42–66 should succeed. The example requires at least 18 consecutive
successful release times (300 ms). This is a design choice for this game.
To challenge the check in the disposable copy, change `RADIUS` from 72
to 2. The center jump still works but the sweep should find only tick 54.
Restore 72 and repeat both checks.

With matching macOS templates, a trusted local export can also exercise
the packaged game. From the same copy, run

```sh
mkdir -p builds
godot --headless --import
godot --headless --export-release macOS builds/Skiplight.app
node "$runner" native ./builds/Skiplight.app/Contents/MacOS/Skiplight \
  --arg=--demo --limit 300 --marker 'SKIPLIGHT MISS' --marker 'SKIPLIGHT LANDED'
node "$runner" export release --pack builds/Skiplight.app/Contents/Resources/Skiplight.pck
```

Omit `--arg=--demo` to see the native check reject a quiet timeout at the
frame limit. To examine the cue at full speed, record a rendered take.

```sh
godot --fixed-fps 60 --write-movie "$trial/jump.avi" --quit-after 300 -- --demo
node "$runner" capture "$trial/jump.avi" --expect-frames 230 \
  --require-motion --max-still-frames 12 --max-black-frames 0
```

Give a new player the opening screen without showing the demo. Watch
which key they try, whether they can explain the first miss and how
they change their next attempt. A timing sweep cannot answer those questions.
