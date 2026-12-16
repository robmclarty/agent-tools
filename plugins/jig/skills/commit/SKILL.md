---
name: commit
description: "Creates a conventional commit with TIL extraction for code-diary. Learning moments become TIL: entries that code-diary extracts."
argument-hint: [optional scope or context]
disable-model-invocation: true
allowed-tools: Read, Bash(${CLAUDE_PLUGIN_ROOT}/scripts/commit/commit.sh *), Bash(git status *)
---

# Commit with TIL Extraction

Repository state is pre-loaded below. Compose a conventional commit message and hand off staging + committing to the plugin's `scripts/commit/commit.sh`, which enforces the never-stage filter deterministically.

## Repository state (pre-loaded)

```!
echo "=== git status ==="
git status
echo
echo "=== staged diff ==="
git diff --cached
echo
echo "=== unstaged diff ==="
git diff
echo
echo "=== recent commits (style reference) ==="
git log --oneline -5
```

## Workflow

Read and follow `${CLAUDE_PLUGIN_ROOT}/skills/commit/workflow.md` with the preloaded state.
Use `$ARGUMENTS` as optional scope/context. In one Bash call, run
`"${CLAUDE_PLUGIN_ROOT}/scripts/commit/commit.sh"` with the chosen paths and the
single-quoted stdin heredoc described there.
