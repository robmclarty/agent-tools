---
name: playtest
description: Test the first playable Godot decision, measure timing tolerance, check controls across interruptions and rehearse a miss, retry and success.
---

Resolve [the runner](../../scripts/godot.mjs) relative to this installed file. Run Node with its absolute path from the requested game directory. Quote each argument separately.

Keep the project's external profile and private state arguments on every run. An empty `doctor` profile may mean the game uses a project launcher. Check it before offering the [setup workflow](../setup/SKILL.md).

For combined source and data verification, use `verify SCENARIO --preset NAME` or `verify --all --preset NAME` in place of a single source run. Read each attempt, including missing coverage and changed inputs. For a save or settings check, use a [second launch](../../README.md#test-a-restart) and a distinct assertion after loading from disk.

1. Identify the player decision. Read the brief and game notebook. Predict one success, a near miss and a recovery. Run `node "<runner>" doctor`. Check existing ownership and review the actual driver, save policy and add-ons before running trusted project code. Follow the [profile guide](../../README.md#give-a-game-a-memory) if the project has no scenario.
2. Run `node "<runner>" playtest SCENARIO`. Inspect the result, phase and run ID. If needed, use `--trace` for local diagnostics. Inspect engine errors even after a success marker. Compare the chosen action to the alternative at the same starting state. A synthetic press, forced state, manually stepped loop and a live physics run demonstrate different things.
3. Use the project's capture tools to see and hear the moment at the gameplay camera. Check the cue before the input deadline, contact frames, sound under load and recovery. Say which parts remain unseen or unheard. If asked to improve the game, change one thing and repeat the comparison. Preserve the original evidence.
4. Record what changed and one question for a real player. For repeatable friction, attach a short local note to the run using the [learning workflow](../learn/SKILL.md). Keep automated results separate from human enjoyment.

## Is the first action learnable?

- From a cold start, follow only the visible prompts. Identify the first cue and the deadline. Try an early or wrong input before the ideal one. Check whether the miss suggests a specific correction and whether the player can retry without a reset. Keep a real newcomer's unprompted attempt separate from this scripted evidence.
- When timing matters, [measure a range](../../README.md#measure-a-timed-decision) from the same starting state. Compare the successful window to when the cue first appears. Separate keyboard, stick, touch and assisted paths where they differ. A successful stick trace says little about keyboard turn speed.
- For held actions, pause mid-action, check the frozen state and the first resumed physics step. Try holding through pause and releasing during pause separately. Exercise focus loss and disconnect where supported. Verify the unaffected player's controls as well. Define whether each case should preserve, cancel or require a fresh press.
- Hold through a win or transition. Try an unrelated button, repeat event and release before a fresh press. Check for accidental restart or immediate action on spawn. See [Skiplight’s example](../../examples/skiplight/.spirit/jump.gd).
- Ask a new player to try without coaching. Record the first attempted input, whether they can explain a miss and what they change on retry. If nobody tried it, leave that question open.
