# Long tasks

Start with the [repository rules](../../AGENTS.md) and the area rules for the
paths in scope. Keep one task focused on one verifiable outcome. For a
player-facing change that spans the client and server, keep the two ends of
that flow in the same task and read both sets of area rules.

## Save a checkpoint

Update the same task record when the scope or a decision changes, a milestone
is verified, or work is about to pause, compact, or move to another session.
Use the existing task record, issue or PR draft, or a task-specific Markdown
file in a location the next session can read. Keep the record's location in
the handoff. Save native research and supporting artifacts in their existing
locations and link to them. When several agents share the work, follow the
[coordination guide](AGENT-COORDINATION.md#the-shared-log) for entries in the
append-only shared log.

Copy this template into the task record and replace the placeholders.

```markdown
# <task title>

- Updated: <date and time>
- Tracking: <issue, PR, or task record>
- Outcome and acceptance: <observable result and how to verify it>
- Scope: <paths or behaviours in scope and explicit exclusions>
- Worktree: <absolute path, branch or detached HEAD, HEAD commit>
- Changes: <commits, staged/unstaged files, and task-owned untracked artifacts>
- Decisions and evidence: <decision, source path/symbol or artifact, and any inference>
- Verification: <exact command or manual steps, tree tested, result, and output location>
- Open items: <unverified behaviour, blocker or pending decision, and tracking link if applicable>
- Next step: <first concrete action and its entry point>
```

Record a failed, skipped, or unrun check explicitly. If validation used
uncommitted changes, note which changes were present so a later session can
tell whether the result still applies. For native claims, include the binary
version and hash, the address or RVA, and the disassembly reference described
in the [native evidence guide](native-evidence.md).

## Resume after compaction or in a new session

1. Open the recorded worktree and read the checkpoint, the latest owner
   direction, and the root and applicable area instructions. Confirm the
   intended outcome and acceptance criteria.
2. Compare the checkpoint with the actual checkout. Run the following from
   the worktree root and inspect any task-owned untracked files listed in the
   checkpoint.

   ```sh
   git rev-parse --show-toplevel
   git status --short --branch
   git rev-parse HEAD
   git diff
   git diff --cached
   ```

3. Check that the recorded changes and evidence still exist. Read the relevant
   files or artifacts again when a decision depends on them. If the tree has
   moved, identify what changed before proceeding and preserve work from the
   owner or other agents. Update stale entries and mark earlier verification
   for rerun when the inputs it covered have changed.
4. Continue from the first incomplete action supported by the current tree.
   If the record is missing or stale, recover progress from the commits,
   diffs, and available evidence, then write the recovered checkpoint.
   Leave unresolved items explicit and continue any independent work.

Preserve the same task record across compaction and session changes. A short
handoff can name the worktree, point to the checkpoint, and ask the next
session to follow the recovery steps above.

## Delivery checklist

- [ ] Review the final diff and account for the requested deliverables and
  changes in scope. Identify any unrelated edits already present in the tree.
- [ ] Match each acceptance criterion to a test result, a reproducible manual
  check, or other evidence appropriate to the task. For player-facing flows
  that cross client and server, check the normal player entry point and
  resulting state. For feature inventory work, record protocol registration,
  UI exposure, and playable verification as distinct findings.
- [ ] Run the applicable local checks from [Verification](../../AGENTS.md#verification)
  and the area rules. Record exact commands and results against the delivered
  tree, including failure output and reasons for checks skipped or left to CI.
- [ ] For native behaviour claims or PRs, apply the relevant
  [native evidence](native-evidence.md) and [review](reviews-and-merges.md)
  requirements, including the native-claims table where applicable.
- [ ] Update the checkpoint and final handoff with the result, evidence
  locations, and any open items. Apply the repository's rule for tracking
  open PR items.
