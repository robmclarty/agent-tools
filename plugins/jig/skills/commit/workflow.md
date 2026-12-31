# Commit

1. Inspect status, staged and unstaged diffs, new files and recent commit style.
   Pick one logical group of files. Use optional scope or context to guide the
   choice and message. Respect staged work. Leave unrelated paths exactly as
   they are, including their staging. If a selected file has both staged and
   unstaged edits, stop and explain the split. Never unstage or stash to work
   around it. For moves include both the old and new paths.
2. Compose `type(scope): lowercase imperative summary`. Use
   `feat|fix|refactor|docs|chore|test|style|perf|build|ci`. Include a body when
   it explains why. For a fix, answer the TIL question below.
3. Run the installed `scripts/commit/commit.sh` with explicit quoted paths
   and a single-quoted stdin heredoc as below. The invocation authorizes
   the commit. No routine confirmation. Only this script may stage and commit.
   Report skipped files and errors from stderr. Never bypass filtering or hooks.
   On other failures stop and report the error.

### Message format

```
type(scope): summary

Optional body explaining the why.

TIL: a lesson that helps in another repo, if there is one
```

## TIL lines

A TIL is a lesson that helps in another repo. code-diary collects these lines
for long-term memory. Nothing else takes a lesson there, so one left out of its
commit is lost.

**After every fix, ask: would this help in another repo?** Ask it too whenever a
tool, API or platform did something you didn't expect. If yes, add a TIL. If no,
add none, and keep what only matters here in the body. Usually worth one:

- a bug whose cause was a surprise
- behavior of a tool, API, platform or model that its docs don't make obvious, or
  that you had to measure
- the first use of an API, language feature or flag, if it taught you something

code-diary reads them strictly:

- Start a line of the body with exactly `TIL:`. Case matters.
- A TIL runs to the end of its paragraph, so wrap it like any other text. End it
  with a blank line or the next `TIL:`. A list under it is left out.
- One lesson each. Several in a commit are fine.
- It must make sense to someone who sees neither the commit nor the repo. Name the
  tool or API, say when it happens, and what to do. "The guard was too strict"
  tells nobody else anything.
- Never put a secret, a personal detail or a weakness of a running system in one.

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

TIL: not all UTC offsets are whole hours (IST is +05:30, Nepal +05:45), so
parse the minutes of an offset as well as its hours.
COMMIT_MSG
```
