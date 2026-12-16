# Commit

1. Inspect status, staged and unstaged diffs, new files and recent commit style.
   Pick one logical group of files. Use optional scope or context to guide the
   choice and message. Respect staged work. Leave unrelated paths exactly as
   they are, including their staging. If a selected file has both staged and
   unstaged edits, stop and explain the split. Never unstage or stash to work
   around it. For moves include both the old and new paths.
2. Compose `type(scope): lowercase imperative summary`. Use
   `feat|fix|refactor|docs|chore|test|style|perf|build|ci`. Include a body when
   it explains why. Apply the TIL rules below.
3. Run the installed `scripts/commit/commit.sh` with explicit quoted paths
   and a single-quoted stdin heredoc as below. The invocation authorizes
   the commit. No routine confirmation. Only this script may stage and commit.
   Report skipped files and errors from stderr. Never bypass filtering or hooks.
   On other failures stop and report the error.

### Message format

```
type(scope): summary

Optional body explaining the why.

TIL: optional learning moment
```

## TIL Format

code-diary's parser extracts TILs via `line.indexOf("TIL:")` and takes everything after `TIL:` to end-of-line, trimmed. Format is strict:

- Must be exactly `TIL:` — case-sensitive (not `til:` or `Til:`)
- One TIL per line, in the commit body
- Multiple TILs per commit are fine

**Most commits will NOT have a TIL.** Only add one for a genuine insight:
- First-time use of an API, language feature, or tool flag in this project
- Non-obvious bug root cause where the "why" was surprising
- Performance, config, or platform behavior that isn't widely known

## Edge Cases

- **Pre-commit hook failure**: the commit did not happen. Fix the issue and
  inspect the diff. Only if the split is the script's own staging plus the
  hook fixes, re-run the script with `--retry-hook` before `--` on the same
  paths. This includes those fixes and runs the hooks again. Create a new
  commit. Never `--amend` after a hook failure.
- **Script exits non-zero with "no paths survived the never-stage filter"**: every path you passed was filtered. Tell the user what was skipped (the script prints reasons on stderr) and stop.
- **Script exits non-zero with "commit message on stdin is empty"**: the heredoc body was empty or whitespace-only. Re-invoke with the message body filled in.
- **Path you believe should be committed got skipped**: if the never-stage filter is wrong for this case, tell the user — the fix belongs in the plugin's `scripts/commit/commit.sh` (in the agent-tools marketplace repo), not in a one-off workaround.

## Example

```bash
"/absolute/plugin/root/scripts/commit/commit.sh" -- src/timezone.ts test/timezone.test.ts <<'COMMIT_MSG'
fix(internal-tools): handle timezone offsets with half-hour increments

India Standard Time (+0530) and similar half-hour offsets were being
truncated to whole hours during day segment calculation.

TIL: not all UTC offsets are whole hours — IST is +05:30, Nepal is +05:45
COMMIT_MSG
```
