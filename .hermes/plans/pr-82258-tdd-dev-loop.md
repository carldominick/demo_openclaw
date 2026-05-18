# PR 82258 TDD Development Loop

This note is the working loop for iterating on PR 82258. Use it before every
new code slice.

## Operating Rule

Work in the actual PR head worktree and branch:

- Worktree: `/tmp/openclaw-pr82258-r12`
- Branch: `feat/slack-plan-progress-drafts`
- Upstream: `project4ok/feat/slack-plan-progress-drafts`

Do not develop or push from the stale local `pr-82258` branch.

## Loop

1. Pick the smallest next requirement.
   - Name it narrowly, for example: "first running tool event creates a
     Slack-visible native task card before final reply".
   - Do not start from a broad target like "fix R12".

2. Define the proof boundary before editing.
   - Local proof: exact function, callback, payload, and assertion.
   - Live proof: exact marker, Slack thread, snapshot condition, and trajectory
     or log condition.
   - If the claim is Slack-visible behavior, local mocks are necessary but not
     sufficient.

3. Write the smallest failing test.
   - Prefer integration-style Slack dispatch tests for dispatch/native stream
     boundaries.
   - Use unit tests only for pure transformation contracts.
   - If the test unexpectedly passes, stop and record the learning. Pick the
     next lower boundary instead of forcing an implementation change.

4. Implement the minimum change.
   - Change only the code needed for the slice.
   - Avoid cleanup, broad refactors, or speculative fixes.
   - Do not recreate discarded SEQ20/SEQ21 fixes as-is.

5. Run focused proof.
   - First run the exact RED/GREEN test.
   - Then run the smallest related shard.
   - In this Codex worktree, use `node scripts/run-vitest.mjs <files...>` for
     local Vitest proof.
   - Run `git diff --check`.
   - If Slack-visible behavior changed, run exactly one correct
     infra-engineer -> Baby Jules E2E after an ingestion smoke passes.

6. Update the tracker before commit.
   - Requirement row and status.
   - RED/GREEN command and result.
   - Related shard command and result.
   - Live marker, thread URL, artifact path, and observed result when used.
   - Next blocker or next slice.

7. Commit one coherent slice.
   - Include only the test, implementation, and tracker/doc updates for that
     slice.
   - Use `scripts/committer "<message>" <files...>` when committing from a
     normal repo flow. In this Codex worktree, avoid hook-triggered pnpm
     reconciliation unless already proven safe.
   - Push only `project4ok/feat/slack-plan-progress-drafts`.

8. Re-read this loop before the next slice.
   - Each commit should either prove a missing contract, fix a proven contract,
     or narrow the live failure boundary.

## Live E2E Guard

Before any R12 E2E:

- Channel: `C0ASNARACMT`
- Sender: infra engineer (`user_id=U0ATU705PU6`, `bot_id=B0AUQGTJ39N`)
- Target: Baby Jules `<@U0ATC440TST>`
- Replying identity must be Baby Jules (`user_id=U0ATC440TST`,
  `bot_id=B0ATTHHHPU2`)
- Smoke prompt: reply in thread with exactly `OK-<marker>`
- Smoke timeout: 90s
- Pass: thread contains the exact Baby Jules `OK-<marker>` reply
- Fail: only parent prompt, wrong app/bot, or no source-run marker

For R12 acceptance, one pre-final Slack API snapshot with a native plan/task
card in `running`, `in_progress`, or `pending` state is enough to prove the
requirement moved from failing to passing. Keep the full polling timeline
anyway.

## Goal Prompt

Iteratively resolve PR 82258 using tiny TDD slices. For each slice, pick the
smallest next requirement, define the exact local and live proof boundary,
write the smallest failing test, implement only enough to pass it, run focused
proof, update the tracker, then commit one coherent slice. For Slack-visible
behavior, do not stop at local mocks: run the infra-engineer -> Baby Jules
ingestion smoke and exactly one live E2E before claiming the slice is done.

## Iteration Log

### 2026-05-18: R12 dispatch/native-stream boundary diagnostic

Requirement slice:

- Prove whether the first running tool callback crosses the Slack dispatch
  progress path into native Slack stream delivery before final text.

Local proof boundary:

- `dispatchPreparedSlackMessage` integration harness.
- Simulated `replyOptions.onToolStart` with a `bash` running tool event.
- Asserted `startSlackStream` receives native `plan_update` and `task_update`
  chunks with `status: "in_progress"` before final `appendSlackStream`.

Result:

- The diagnostic passed on current PR code. This is not a product fix.
- Learning: the mocked dispatch/native-stream boundary already sends the first
  running tool line to `startSlackStream`; R12 live failure is below or outside
  that mocked boundary.

Proof:

- `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "starts native Slack progress from the first running tool callback before final text"`: passed, 1 test.
- `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "native Slack progress"`: passed, 5 tests.

Next smallest boundary:

- Preserve real runtime evidence around Slack native progress delivery, or
  restore the live infra-engineer -> Baby Jules E2E path and inspect actual
  Slack API snapshots/logs. Do not add another dispatch mock unless it models a
  concrete difference from live behavior.
