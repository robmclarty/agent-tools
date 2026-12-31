---
name: capture
description: Check a local Godot gameplay recording for freezes, black frames, duration and audio signal. Also inspect input and recovery in a self-contained Godot Web export.
---

Resolve [the runner](../../scripts/godot.mjs) from this installed file. Use Node with its absolute path. Quote paths separately.

For a recording, check the game notebook for the intended sequence, camera, frame count and sound cues. Use the game's own trusted capture script when a new recording is requested. Keep raw media local and out of the pack. Capture the decision, feedback and recovery at normal gameplay scale.

Run `node "<runner>" capture MOVIE --require-motion --require-audio` when both are expected. Add `--expect-frames N` for a known recording length. Omit requirements deliberately absent from a silent or still scene.

One visible change satisfies `--require-motion` even when the rest of the recording freezes. For continuous gameplay, set limits in advance based on the frame rate, intentional holds, fades and cuts. At 60 fps, `--max-still-frames 60 --max-black-frames 0` allows up to one second of consecutive identical thumbnails, counting the first frame, and rejects any near-black frame. The black limit counts the whole recording. Use separate clips for titles or score screens when their intended pauses would hide gameplay freezes.

Read [the measurements](../../README.md#check-a-recording). Compare the digest, actual decoded duration, dark frames, unchanged stretches and signal levels with the intended sequence. Investigate any `still-frame-limit` or `black-frame-limit` gap against the original. Small changes can disappear in the thumbnails and a moving HUD can mask a stalled game. Check that the expected game states appear in order.

For an exported browser build, follow the [Web procedure](../../README.md#click-through-a-web-export). Match its exact pack. Predeclare an expected unchanged miss separately from clicks that should change the canvas. Inspect frames before and after recovery.

Watch and listen when a suitable viewer is available and permitted. Report what was inspected, what was only measured and what still needs human judgment. Do not infer timing, mix quality, input latency, enjoyment or target hardware performance from a decode, frame count or signal peak.
