# Godot

Give an existing game a repeatable experiment. Rehearse it against the source
and the data a player will receive. Keep an open question for a real player
and promote recurring surprises into testable tool proposals.

| Codex | Claude Code | Purpose |
| --- | --- | --- |
| `$godot:setup` | `/godot:setup` | Preview a new profile, boot and plan the first decision. |
| `$godot:doctor` | `/godot:doctor` | Inspect the selected game and previous evidence. |
| `$godot:playtest` | `/godot:playtest` | Rehearse recovery, interruptions and timing tolerance. |
| `$godot:export` | `/godot:export` | Probe a pack or ZIP, or check a trusted native launch separately. |
| `$godot:capture` | `/godot:capture` | Check freezes, dark frames, audio and browser clicks. |
| `$godot:learn` | `/godot:learn` | Review runs, propose a fix or new tool, revisit prior choices. |

Use Node 22 or newer on macOS or Linux. The archive reader uses Python 3.
Rehearsals need the game's Godot 4 executable on PATH as `godot`. GdUnit,
Godot AI, Blender and Checkride are optional. No MCP, hooks, daemon, model
calls or credentials are installed by this plugin.

Use the plugin during development on a new game as soon as one decision
can be rehearsed. Start with a success, a miss and a recovery. Before
depending on a release, also test saves across versions, keyboard and
controller focus, the actual distribution, rendering at target sizes,
audio under load and repeat play with someone new to the game.

Try [Skiplight](examples/skiplight/README.md), a playable one-button example
with a miss, recovery, interrupted input and a timing sweep. Run it from a
copy so generated files stay outside your installed plugin.

## Start a new game

These are prompts for a fresh session after installing the plugin. Use
the slash form in Claude Code. Start in the game folder.

> $godot:setup Find the first decision the player can make. Read the
> brief and inspect the actual main scene. Set up a boot check and one
> input-driven scenario that shows a miss, a recovery and a success.
> Keep my saves untouched. Show exactly what the driver observed and
> leave me one thing to try myself.

> $godot:playtest Check all declared scenarios in source and a rebuilt
> Web data pack. For failures show the first useful location, input
> changes and an experiment that might disprove your explanation. Keep
> this a test run. Do not edit gameplay or publish anything.

If the game already uses an external profile, keep it and its private
state folder together. An empty default profile can be intentional.
For a game with a main scene and no profile, set `runner` to the absolute
path of this plugin's `scripts/godot.mjs`. For this example, the runtime
files are `main.tscn`, `main.gd` and `export_presets.cfg`.

```sh
node "$runner" init orchard --include main.tscn --include main.gd \
  --include export_presets.cfg
node "$runner" init orchard --include main.tscn --include main.gd \
  --include export_presets.cfg --write
node "$runner" playtest boot
```

Substitute real files or directories. Include the dependencies the game
loads at runtime. Omit the preset file if the game has none. The preview
reads the selected files without running game code. With `--write` it
creates a new `.spirit/` containing the profile, a smoke driver, an import
exclusion and a local Git ignore rule. An existing directory is refused.
The boot driver instantiates the main scene and waits two process frames.
It exercises no player decision. Add an independent scenario for that.

Include `--controls` in both init commands for a copy of
[controls.gd](examples/skiplight/.spirit/controls.gd). It provides keyboard,
joypad, physics-step and assertion helpers. Set the scenario's `base` to
`.spirit/controls.gd` and start its driver with
`extends "res://.spirit/controls.gd"`. The runner stages both outside the pack.
An existing project can reuse its own helpers.

## Give a game a memory

From this plugin directory, set `runner="$PWD/scripts/godot.mjs"`.
Then change to a game directory. Try `node "$runner" doctor` first.
The game can supply `.spirit/godot.json`, or use `--profile FILE --state DIR`
for a completely external trial. State must have a dedicated private folder.
Keep `.spirit/.local/` out of Git, add an empty `.spirit/.gdignore`, and
exclude all of `.spirit/` from releases and source archives.

```json
{
  "schema": "godot.spirit/1",
  "repo": "counter",
  "runtime": ["project.godot", "export_presets.cfg", "main.tscn", "main.gd"],
  "scenarios": {
    "counter": {
      "driver": "tests/counter.gd",
      "completion": "COUNTER COMPLETE errors=0",
      "limit": 240,
      "timeout": 90,
      "question": "Can a player tell what their first click changed?"
    }
  }
}
```

The runtime list holds literal files and directories, including necessary
add-ons and dynamic data. The external driver extends SceneTree, loads the
game, sends real press and release events, checks consequences and prints
the exact success line once it has finished. Give it a nonzero exit on failure.
An optional `base` points to its direct `extends "res://..."` helper. Keep
other test dependencies out of the pack. `fps` sets fixed FPS and `args`
contains game arguments passed after `--`. The limit counts engine iterations.
The timeout is in seconds per process.

```sh
node "$runner" playtest counter
node "$runner" verify counter --preset Web
node "$runner" verify --all --preset Web
node "$runner" export counter --preset Web
node "$runner" export counter --pack /path/to/game.pck
node "$runner" export counter --archive /path/to/release.zip
node "$runner" compare
```

`doctor` exits zero when it can report a problem. Read the scenario states.
`verify` runs source first and builds a new pack only after that attempt
passes on matching inputs. Each scenario gets separate receipts and a
player question. Old packs cannot fill in for a skipped build. A missing
driver, changed input, failed process or incomplete pair returns nonzero.
With `--all`, every declared scenario must pass. The verdict concerns
headless data checks alone. An external pack is probed with `export`.

If the game maintains a literal shell recipe, add `"checkScript": "tests/check.sh"`
to the corresponding scenario. The checker reads the file as text. It
requires a single line of the following form for that driver, including
the exact optional frame rate, limit and ordered arguments.

```sh
run_godot --fixed-fps 60 --script tests/ride.gd --quit-after 1200 -- --test --short-fixture
```

This comparison understands plain words separated by spaces or tabs.
Omit `--fixed-fps 60` when the profile omits `fps`. Quoted values, shell
variables, repeated recipes for a driver and multiline syntax are unsupported.
Missing or mismatched recipes flag `check-script` in `doctor` and block
verification with `recipe-drift`. Reconcile intent with the game maintainer.
The file never runs during this comparison.

Review the profile and game code first. A disposable home and clean copy
protect ordinary saves and isolate inputs. The plugin executes trusted
project code, including editor add-ons during import. It runs with your OS
permissions. Never point it at an untrusted release. Directories with links
are refused. Keep licenses, notices and runtime autoloads in the actual
release pipeline.

Each run checks that a fresh Godot project resolves its default `user://`
under the temporary home. It hashes the staged bytes and external driver,
including untracked inputs. The reader inspects stdout, stderr and the
engine log after shutdown. A failure or incomplete rehearsal exits 1.
An invalid invocation or unreadable input exits 2. A process timeout or
incomplete output cannot pass. `--trace` prints local diagnostics, which can
contain sensitive paths or game content.

For the first engine error, or the first fault if there is no engine error,
a receipt can retain up to two matching stack frames. It stores line numbers
and driver, base or project script identifiers. The latter are hashes of
declared relative paths. Inspect `doctor` locally to resolve those identifiers
against unchanged inputs. A log without an attributable frame leaves the
location unknown. A missing driver, base or runtime input marks its affected
scenarios `missing-input`. Restore the input before requesting a refresh.

When a game or driver changes during rehearsal, read `source` for the
current inputs and `lastVerdict`, `lastInputs` and `lastRun` for the attempt.
A past failure stays visible while the current source reads `stale`. An
earlier success cannot certify the edit. Missing runtime files keep the
last pack attempt visible with its origin unverified.

A preset builds a data pack in the private store. An existing PCK or ZIP
is copied into an empty seat with its driver. The archive reader streams
one nonempty PCK of up to 2 GiB to a fixed destination, checks its header
and CRC, and records both digests. It skips Finder's AppleDouble sidecars
and refuses ambiguous members. This checks the selected data in desktop
Godot. Separately test the actual distribution, native launch, browser
input, visuals and sound. Use a different probe when the game data is
embedded directly in an executable.

The last pack observation describes the latest attempt, including an
archive rejected before a PCK could be read. An external pack keeps
unknown origin. An optional `identicalBuild` points to a local build with
the same bytes and current scenario, engine and runner. It establishes
neither the publisher nor the contents of the rest of the archive.

## Measure a timed decision

Try a near miss, a recovery and a success through the player's real input path.
Interrupt a held action. Assert the first resumed physics step, what happens
if released while paused, and what should require a fresh press at a transition.
Test mixed devices separately when their control schemes differ.

For a timed action use a separate scenario such as

```json
{
  "driver": ".spirit/release.gd",
  "base": ".spirit/controls.gd",
  "completion": "RELEASE COMPLETE",
  "timing": { "hz": 60, "from": 34, "to": 74, "minTicks": 18 },
  "fps": 60, "limit": 5000, "timeout": 90
}
```

From the same starting conditions, vary one input by one physics tick
per trial. Check the actual outcome before calling `sample_timing(tick, hit)`.
See the [complete driver](examples/skiplight/.spirit/release.gd). A custom
driver can print `GODOT TIMING 60 42 hit` or `GODOT TIMING 60 41 miss` to
stdout using the actual physics rate. Use the same rate throughout. The
presentation `fps` may differ. Finish with the usual completion line.

The range is inclusive, ascending and limited to 512 samples. Both ends
must miss. Missing, duplicate, out-of-order or wrong-rate samples leave
the run incomplete. Choose the minimum contiguous hit count before testing.
The report includes the first longest window, its duration in milliseconds
and the full sequence (1 for hit, 0 for miss). A narrower window fails.
`verify` also rejects differing source and pack outcomes with `timing-drift`.
Keep restart checks separate. Watch the cue and ask a newcomer whether
they knew what to try after missing.

## Check a native launch

Use only an explicitly trusted local executable with built-in, bounded
test behavior. A project profile or archive never selects an executable.

```sh
node "$runner" native ./builds/Skiplight.app/Contents/MacOS/Skiplight \
  --arg=--demo --limit 300 --marker 'SKIPLIGHT MISS' --marker 'SKIPLIGHT LANDED'
```

Provide a regular executable path without links. Game arguments follow
Godot's `--`. The probe uses headless fixed 60 FPS, a temporary home and
working directory, and defaults to 3,600 iterations and 90 seconds.
Each requested line must appear exactly on stdout, in order. A clean exit
alone cannot pass. Errors in stderr or the available engine log still count.
This runs with your OS permissions. The executable digest omits external
data, so check the delivered PCK separately. Use `--trace` only for private
diagnostics. Native and capture reports print to stdout outside game history.

## Test a restart

For a save, settings or migration scenario add a `reopen` string alongside
`completion`. Give the two launches distinct expected output lines, such as
`"completion": "SAVED V1"` and `"reopen": "CHECKED V2"`. In the driver
read `OS.get_environment("GODOT_REHEARSAL_PASS")`.

- During `play`, start with a fresh slot. Save a known result via the
  game's own API or seed a representative older format in `user://`.
  Close the file. Print the first marker after checking the write.
- During `reopen`, a fresh process gets that same disposable home. Load
  the slot using the real loader. Check exact progress, defaults and
  migrated fields before printing the second marker. Fail on any drift.

A new rehearsal starts with another empty home. The second process runs
only after a successful first launch. The result includes both phases.
Do not import a personal save or use an absolute save path.

## Check a recording

Run on a trusted existing local recording with FFmpeg and FFprobe on
PATH. Keep project-specific recording controls in the game's own driver.

```sh
node "$runner" capture take.mp4 --expect-frames 900 --require-audio --require-motion
```

This reads the first video stream and first audio stream in a standard
MP4, MOV, AVI, Matroska or WebM file. It decodes with a three-minute
timeout, compares file digests before and after, counts decoded frames
and compares 32 by 18 grayscale samples of successive frames. Near-black
means no sampled value exceeds 8. A passing motion check means at least
one sampled frame changed. It cannot tell whether a prompt was legible.

For continuous action, add `--max-still-frames 60 --max-black-frames 0`
to allow a one-second hold at 60 FPS and reject any near-black frame.
The still limit counts the first frame of the longest identical run.
The black limit counts all near-black frames. Equality passes. Both
limits are opt-in. Set them for the intended shot length and frame rate,
and check intentional fades or longer score holds separately.

For audio, inspect the sample count per channel, duration, peak, RMS
and number of samples at or above full scale. The signal check requires
at least one absolute amplitude of 0.001 or more. An absent track is
different from a quiet one. An intentional still or silent take can
omit the respective flag. No measurement here grades the mix, input
latency, frame pacing or player enjoyment. Watch and listen in context.

## Click through a Web export

Use a trusted standard Godot 4 Web folder with `index.html` and its regular
files, up to 128 MiB. Supply the installed entry module for Playwright Core
with Chromium and WebSocket routing available. The optional command needs
loopback and browser access. The frame directory must be new, with an
existing parent. Keep it outside the game and the private history store.

```sh
node "$runner" export counter --pack build/web/index.pck
# Use the successful attempt's observation.scenarios[].lastPack.digest
node "$runner" web build/web --playwright "$PWD/node_modules/playwright-core/index.mjs" \
  --expect-pack "$digest" --frames "$HOME/web-trial-1" --viewport 800x450 \
  --click 40,50,same --click 400,225 --click 400,225
```

The probe serves an allowlist of exported bytes at a temporary loopback
address and closes it after the test. A fresh browser context checks the
canvas and engine output. It captures a control, before and after image for
each click, plus `report.json` with the served file hashes. `--expect-pack`
refuses a mismatch before opening Chromium. A preset build can differ
from the data a browser receives. Omit the flag only for an unpaired
probe. Inspect the frames for meaning.

- `captured` means the control was stable, each input met its pixel
  expectation and the probe detected no errors. A click expects change.
  Append `,same` to expect a steady frame, such as a deliberate miss.
- `inconclusive` means the frame was already changing or an expected
  change or steady frame was absent. A focus ring can change pixels too.
  Use a game-specific assertion for animated gameplay.
- Errors and missing evidence exit nonzero. A fresh run never replaces an
  earlier capture. Keep raw frames local. Audio worklet delivery does not
  measure audibility, musical timing or the mix.

This command supports a self-contained export. Test a custom shell,
external assets, networking, persistence and the deployed server separately.

## Learn from a run

The plugin supplies evidence for a game spirit. The spirit is the whole
that owns the concern, including senses, instincts, memory, a soul and any
familiars. A familiar is the part that calls a model. The commands here
work without a model. `doctor` compares evidence to the
current runtime, driver, scenario, engine and runner. `spirit` rebuilds
the derived index from intact records, verifies its bytes and writes a
small observation. `spirit --refresh counter` can rehearse a missing or stale
source case once. A failed current case stays visible. Inspect it before a
new playtest. The source state covers the declared headless scenarios only.
Compare pack verdicts separately. For an existing pack the source is unknown.

```sh
node "$runner" spirit
node "$runner" learn
node "$runner" note --run RUN_HASH --kind tool --tag archive-probe \
  --why "I extracted one data pack by hand to check this ZIP."
node "$runner" learn --state /private/path/plugin-review \
  --also /private/path/game-one --also /private/path/game-two --repair
```

Run receipts, notes and decisions live in `history/` as individual
content-addressed JSON files. Their hashes catch accidental edits. They
do not authenticate a writer. Keep local evidence private. Raw logs and
model conversations are absent. The default store is `.spirit/.local/`.
A missing or outdated `index.json` is derived again after each run. A damaged
receipt or a missing event named in the index stops repair. Keep a backup
of the originals. An external profile should use its own store per project.

- The rule engine groups failures by phase and cause. A familiar using the
  learning skill can record other patterns as `tool`, `change` or `rethink`
  notes against specific runs. Use a short stable tag without sensitive text.
- The same pattern across distinct game IDs becomes a plugin candidate.
  Additional stores are read only when named with `--also`. Only the primary
  store's full notes appear. A combined repair writes a compact `module.json`
  alongside the review store's local index. This is an observation format
  for a read-only adapter. A separate code realm can consume numeric
  counts while leaving the original text, runs and decisions local.
- To record a reviewed outcome, use `decide --proposal ID --fingerprint HASH
  --outcome defer --why "Reason"` with the same stores. Other outcomes are
  `decline`, `tested` and `supersede`. The decision is local and keeps its
  predecessor. The next distinct example reopens the question. No disposition
  applies a patch, approves an action, changes permissions or publishes a tool.
- `compare` scores the four bundled regressions against an exit-only rule,
  a completion rule and the current reader. Supply `--cases FILE` to score
  another labelled set in [that format](fixtures/rehearsals.json).
  A disagreement fails the comparison.

### Example from the first two games

Both rehearsals needed a data pack from a ZIP. Two run-linked observations
produced one shared proposal. A Mac ZIP had a second PCK-shaped entry that
was only 163 bytes of metadata. The candidate reader skips that sidecar,
rejects two real packs and keeps the plain PCK path as a fallback.
`learn` compares an archive run with a previous direct run only when the
game, scenario, driver, timing options, arguments, engine and pack digest
match. Older receipts lack argument hashes. Compare those only with other
legacy receipts and check their arguments manually. Identical outcomes on
two failures still need investigation. Keep both observations.

## Verify the plugin

From the catalog checkout run `./scripts/check.sh`. For a focused offline
run use `node --test plugins/godot/__tests__/*.test.mjs`. The tests copy
the plugin to a path with spaces and use a stand-in engine. Verify changes
with actual Godot in a disposable game before relying on them.

Set `GODOT_REAL=1` for real assertion, recovery and Skiplight fixtures.
Set `GODOT_MEDIA_TEST=1` for FFmpeg recording tests. Set
`GODOT_WEB_TEST=1` for the loopback test. The optional browser fixture
uses `GODOT_WEB_LAB` for the lab counter Web export and `GODOT_PLAYWRIGHT`
for the trusted Playwright entry module. It tests two hits and one miss.
