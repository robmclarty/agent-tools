---
name: doctor
description: Inspect a Godot game, its active scene, installed tools and the freshness of earlier rehearsal evidence.
---

Resolve [the runner](../../scripts/godot.mjs) relative to this installed file. Run Node with its absolute path from the requested game directory. Quote each argument separately.

Run `node "<runner>" doctor` for the selected root. Use `--project` for a different directory. If several projects match, disambiguate before launching anything. Use the [profile guide](../../README.md#give-a-game-a-memory) for an optional external profile and a separate state folder.

Compare the actual engine, project feature version and current scene to the brief. Report Checkride results as historical. Distinguish skipped checks, stale or missing source evidence, and a tested pack of unknown origin. An add-on on disk doesn't establish a live connection. When a task requires a live editor, match the canonical project path to a single session and use its ID. Inspect the running tree for dynamically built scenes.

Leave setup and project files alone during diagnosis. Recommend the smallest experiment that could answer the outstanding question.

When a scenario reports `check-script`, compare its driver, frame rate, limit and arguments with the project's literal test command. Review the difference before updating a profile. Never source the script or silently drop the check.

A zero exit means the report was read. Check each scenario and `lastVerdict`. On a project with an external profile supply both `--profile` and `--state`, or use its existing launcher. When a new game needs its first profile, see the [setup workflow](../setup/SKILL.md).

Inspect the last pack attempt even if it failed before extraction. For missing inputs name the affected scenario and restore it before rehearsing. If the last failure has frame identifiers, resolve them against matching inputs with a local doctor reading. Keep paths and raw output out of shared summaries.
