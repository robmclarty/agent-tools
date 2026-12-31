---
name: setup
description: Set up the first repeatable boot and gameplay checks in a Godot game. Use for a new or unprofiled project, or to extend an existing rehearsal profile.
---

Resolve [the runner](../../scripts/godot.mjs) relative to this installed file. Use its absolute path with Node from the game directory. Quote each path separately. Start with `node "<runner>" doctor`. Check the project's instructions, notebook and any external profile before adding files.

If this checkout uses a trusted project launcher and an external profile, keep using them. For an existing profile, extend the agreed scenario and preserve its history. For a game with no main scene yet, first define one player decision and build a runnable scene within the requested scope.

1. Choose the smallest set of runtime inputs that includes the main scene, scripts, resources, dynamic loads, autoloads and required add-ons. Include `export_presets.cfg` for a pack check. Leave out imports, credentials, recordings and exports. Preview `node "<runner>" init PROJECT-SLUG --include main.tscn --include main.gd`, substituting the actual names. Project.godot is automatic. The preview never runs game code.
2. When setup is in scope and the file list has been checked, repeat with `--write`. This creates only a new `.spirit/`. Review the [starter and exclusions](../../README.md#start-a-new-game). Run `playtest boot` on trusted code. A boot proves that the scene stays in the tree briefly.
3. Give one real decision a separate named driver. Exercise a success, an intentional miss and a recovery through the game's input path. Assert what a player sees or what persisted. Use [the profile format](../../README.md#give-a-game-a-memory). Preserve the external driver outside runtime inputs. Test a negative control in a disposable copy.
4. Use the [playtest workflow](../playtest/SKILL.md) and state the remaining question for a human. Keep release, tool installation, realm registration and board participation separate from game setup.

For an input-driven game, include `--controls` on both preview and write to copy the optional [external driver base](../../examples/skiplight/.spirit/controls.gd). For an existing profile, use its helpers or add this file separately after checking for conflicts. Read the [Skiplight example](../../examples/skiplight/README.md) for a first action, interrupted hold, retry and timing search. Start from the player's first view. Name the visible cue, expected input and signal that it worked before building the successful route.
