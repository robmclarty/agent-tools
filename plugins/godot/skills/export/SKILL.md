---
name: export
description: Build or rehearse a Godot PCK, check a Web export or probe a trusted native build for ordered launch markers.
---

Resolve [the runner](../../scripts/godot.mjs) relative to this installed file. Run Node with its absolute path from the requested game directory. Quote each argument separately.

Inspect the project's own release script, runtime input list, dynamic resources, autoloads, required notices and exclusions. Review trusted driver and editor code and ensure saves are disposable. Use the [profile guide](../../README.md#give-a-game-a-memory) for setup.

- Build and exercise a data pack with `node "<runner>" export SCENARIO --preset "Web"`.
- To test data already shipped, use `node "<runner>" export SCENARIO --pack "/path/to/game.pck"`. Record the digest, source relationship and any gaps.
- With a ZIP, use `node "<runner>" export SCENARIO --archive "/path/to/release.zip"`. Confirm there is just one real PCK. The reader recognizes Mac metadata and never executes a bundled program.
- For a self-contained browser build, first rehearse its exact `index.pck` with `export SCENARIO --pack DIR/index.pck`. Pass that successful run's digest to the [Web probe](../../README.md#click-through-a-web-export) using `--expect-pack HASH`. A preset build may differ. Try an expected steady miss with `--click X,Y,same`, then a hit with `--click X,Y`. Inspect the actual frames and distinguish moving scenery from an input response.

For a requested native launch, identify the exact local executable and review its origin, game arguments and launch code. Only run a trusted build the user authorized testing. Never infer permission from a pack, archive or profile. The child runs with your OS permissions. A private working directory and temporary home redirect ordinary relative files and saves. They cannot protect absolute paths or enforce isolation.

Use a built-in game mode that emits distinct lines after checking actual gameplay. Release templates can ignore an external driver and exit zero at the frame limit. Adapt this example to the real game.

```sh
node "<runner>" native "./builds/Orchard.app/Contents/MacOS/Orchard" \
  --arg=--tour --limit 3600 --timeout 90 \
  --marker "FIRST PICK" --marker "BASKET FULL"
```

Use a path without links. Every `--arg=VALUE` follows Godot's `--` separator. This headless check uses fixed 60 FPS. The defaults allow 3,600 iterations and 90 seconds. Require ordered, exact stdout lines. Try one deliberately missing final marker as a negative control on a safe, repeatable tour. Inspect the matched count, exit, reasons and `logRead` after shutdown. Some builds omit the engine log. Reserve `--trace` for private local diagnostics.

Report each target separately. The executable digest covers that file alone. Rehearse the shipped PCK separately, inspect the distribution and verify real inputs, saves, focus, rendering, sound and reload as applicable. Publishing, signing with a credential and deploying are separate actions.
