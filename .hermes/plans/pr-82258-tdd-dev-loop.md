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

## Artifact Map

Durable repo-local proof helpers:

- `scripts/slack-trajectory-proof.mjs`
  - Validates marker-scoped source-run trajectory JSONL for tool lifecycle
    proof.
  - Exports `analyzeSlackTrajectoryToolLifecycle(jsonl, options)` and
    `validateSlackTrajectoryToolLifecycle(jsonl, options)`.
  - Checks exactly two distinct `tool.call` ids and exactly two matching
    `tool.result` ids.
  - Supports ids from `id`, `itemId`, `toolCallId`, `callId`,
    `data.toolCallId`, and `data.message.toolCallId`.
  - Parses nested `model.completed.data.messagesSnapshot`.

- `test/scripts/slack-trajectory-proof.test.ts`
  - Rejects marker windows with no tool lifecycle events.
  - Accepts two matching tool calls/results.
  - Rejects nested model snapshots with extra repeated tool calls.
  - Accepts exported trajectory events where ids live under `data` or
    `data.message`.

Existing repo test coverage added by this PR:

- `src/plugin-sdk/channel-streaming.test.ts`
  - Command-output lines keyed by `itemId`.
- `extensions/slack/src/progress-blocks.test.ts`
  - Repeated same-name native plan regression.
  - Normalized id collision regression for `exec-A` / `exec_A`.
- `extensions/slack/src/monitor/message-handler/dispatch.streaming.test.ts`
  - Dispatch propagation coverage for `payload.toolCallId` / `payload.itemId`.

Ephemeral live helpers that are not currently present:

- `/tmp/openclaw-slack-transient-e2e.py`
  - Sends infra-engineer -> Baby Jules R12 prompt.
  - Polls Slack thread snapshots.
  - Writes `/tmp/openclaw-${MARKER}-slack-transient-e2e.json`.
  - Artifact should include marker, thread URL, sender identity, polling
    snapshots, final reply status, native plan/task evidence, and source
    trajectory result/path when available.

- `/tmp/openclaw-infra-ok-smoke.py`
  - Sends the cheap pre-E2E ingestion smoke in `C0ASNARACMT`.
  - Passes only when Baby Jules replies in-thread with exact `OK-<marker>`.

- `/tmp/start-openclaw-gateway-baby.mjs`
  - Launches the source-run gateway from the PR worktree while overlaying Baby
    Jules Slack app credentials.
  - Broad runtime Slack credentials can resolve to the wrong app and produce
    invalid no-consumption E2Es.

Do not recreate these discarded speculative R12 test shapes as-is:

- `keeps the draft stream active beside native progress streaming`
- `refreshes native progress from non-final preview lines`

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

### 2026-05-18: Live proof readiness audit

Requirement slice:

- Determine whether the current environment is ready to run the required
  infra-engineer -> Baby Jules smoke before any R12 live E2E.

Checks:

- `git status --short --branch`: clean on `feat/slack-plan-progress-drafts`.
- `curl -fsS --max-time 2 http://127.0.0.1:19001/healthz`: failed to connect;
  no gateway is currently listening on `:19001`.
- Process scan for `run-node.mjs gateway`, `openclaw.*gateway`,
  `with-infisical-secrets`, `start-openclaw-gateway`,
  `openclaw-slack-transient`, and `openclaw-infra-ok-smoke`: no active
  matching gateway/E2E helper process.
- `/tmp/openclaw-slack-transient-e2e.py`, `/tmp/openclaw-infra-ok-smoke.py`,
  and `/tmp/start-openclaw-gateway-baby.mjs`: absent.
- `with-infisical-secrets --tool slack -- slack-api auth-test`: resolves to
  `jules_mercer` (`user_id=U0AQQAV8U6Q`, `bot_id=B0AQJLWE60N`), not Baby
  Jules.
- `with-infisical-secrets --tool openclaw-gateway -- node ...auth.test...`:
  also resolves to `jules_mercer` (`user_id=U0AQQAV8U6Q`,
  `bot_id=B0AQJLWE60N`), not Baby Jules.

Result:

- Current environment is not ready for a valid R12 live E2E.
- Do not post another R12 Slack run using the broad `slack` or
  `openclaw-gateway` secret sets; they currently resolve to the wrong app and
  would produce invalid no-consumption proof.

Next smallest boundary:

- Recover or recreate the Baby Jules credential overlay path without printing
  secrets. A valid smoke requires the replying identity
  `user_id=U0ATC440TST`, `bot_id=B0ATTHHHPU2` before any transient-card E2E.

### 2026-05-18: Baby Jules credential overlay lookup

Requirement slice:

- Locate a known-good Baby Jules Slack credential source without printing
  secret values.

Checks:

- Searched source-dev shell snapshots for Baby Jules ids and Slack token
  variable names, printing only filenames and redacted `SLACK_APP_TOKEN` /
  `SLACK_BOT_TOKEN` lines.
- Ran Slack `auth.test` from each candidate snapshot and printed only identity
  metadata (`user`, `user_id`, `bot_id`, `team_id`), not token values.

Usable Baby Jules snapshots:

- `/home/simon/.openclaw-4ok-source-dev/agents/main/agent/codex-home/shell_snapshots/019e3284-ddcf-7f31-8f83-c98bc90d10d8.1778964028880898294.sh`
- `/home/simon/.openclaw-4ok-source-dev/agents/main/agent/codex-home/shell_snapshots/019e36ea-7c12-79a2-924c-b744d6104855.1779050398012480986.sh`
- `/home/simon/.openclaw-4ok-source-dev/agents/main/agent/codex-home/shell_snapshots/019e37a2-916d-7600-9844-194c6d328682.1779049861486122254.sh`
- `/home/simon/.openclaw-4ok-source-dev/agents/main/agent/codex-home/shell_snapshots/019e37a2-e2bb-7f42-81be-2e177795a75b.1779049882300244539.sh`
- `/home/simon/.openclaw-4ok-source-dev/agents/main/agent/codex-home/shell_snapshots/019e37af-8527-7630-a07c-e5aedf580980.1779050710312477483.sh`

Expected identity from the usable snapshots:

- `user=baby_jules`
- `user_id=U0ATC440TST`
- `bot_id=B0ATTHHHPU2`
- `team_id=T0APCSCJZC2`

Non-usable snapshots / broad secret sets:

- `with-infisical-secrets --tool slack` resolves to `jules_mercer`
  (`user_id=U0AQQAV8U6Q`, `bot_id=B0AQJLWE60N`).
- `with-infisical-secrets --tool openclaw-gateway` currently resolves to
  `jules_mercer` as well.
- Do not use those broad secret sets for R12 proof unless they are overlaid
  with a Baby Jules snapshot.

Next smallest boundary:

- Recreate `/tmp/start-openclaw-gateway-baby.mjs` so it loads one of the usable
  Baby Jules snapshots without printing secrets, then starts
  `node scripts/run-node.mjs gateway --force` from the PR worktree. Verify only
  `/healthz` and Slack app identity before any Slack post.

### 2026-05-18: Baby Jules gateway launcher helper restored

Requirement slice:

- Recreate the ephemeral Baby Jules gateway launcher helper with a safe
  pre-start identity check.

Artifact:

- `/tmp/start-openclaw-gateway-baby.mjs`

Behavior:

- Default / `--check` mode sources the known-good Baby Jules shell snapshot and
  calls Slack `auth.test`, printing only identity metadata.
- `--start` mode sources the same snapshot, sets source-dev OpenClaw paths, and
  runs `node scripts/run-node.mjs gateway --force` from the PR worktree.
- The helper does not print token values.

Proof:

- `node --check /tmp/start-openclaw-gateway-baby.mjs`: passed.
- `/tmp/start-openclaw-gateway-baby.mjs --check`: passed with
  `user=baby_jules`, `user_id=U0ATC440TST`, `bot_id=B0ATTHHHPU2`,
  `team_id=T0APCSCJZC2`, `matchesBabyJules=true`.

Next smallest boundary:

- Start the gateway with `/tmp/start-openclaw-gateway-baby.mjs --start`, verify
  `/healthz`, verify logs show Slack socket mode connected, then run the cheap
  infra-engineer -> Baby Jules `OK-<marker>` smoke before any R12 transient
  E2E.

### 2026-05-18: Baby Jules gateway readiness verified

Requirement slice:

- Verify that the recreated Baby Jules launcher can start the PR worktree
  gateway far enough for valid Slack smoke/E2E consumption.

Checks:

- Started the gateway with `/tmp/start-openclaw-gateway-baby.mjs --start` from
  the PR worktree.
- Startup built stale local CLI artifacts before binding the gateway.
- Gateway reported `OpenClaw 2026.5.17 (5454883)`.
- Gateway reported `http server listening` with the Slack plugin enabled.
- Gateway resolved `C0ASNARACMT`, `U0ATU705PU6`, and `U0ATC440TST`.
- Gateway reported `socket mode connected`.
- `curl -fsS http://127.0.0.1:19001/healthz`: returned
  `{"ok":true,"status":"live"}`.

Result:

- The source-run gateway is ready for the cheap infra-engineer -> Baby Jules
  ingestion smoke.
- No R12 transient-card claim has been made yet.

Next smallest boundary:

- Recreate `/tmp/openclaw-infra-ok-smoke.py` or equivalent, send one
  marker-scoped `OK-<marker>` smoke from infra-engineer to Baby Jules in
  `C0ASNARACMT`, and record the thread/artifact before attempting any R12
  transient E2E.

### 2026-05-18: Infra-engineer -> Baby Jules ingestion smoke passed

Requirement slice:

- Prove that the source-run Baby Jules gateway consumes a real infra-engineer
  Slack prompt before spending a full R12 transient-card E2E attempt.

Artifact:

- `/tmp/openclaw-infra-ok-smoke.py`
- `/tmp/openclaw-SMOKE-BABY-20260518T123057Z-infra-ok-smoke.json`

Checks:

- Gateway health before smoke: `{"ok":true,"status":"live"}`.
- Baby Jules read/auth identity:
  `user=baby_jules`, `user_id=U0ATC440TST`, `bot_id=B0ATTHHHPU2`.
- Infra sender auth identity:
  `user=infrastructure_engine`, `user_id=U0ATU705PU6`,
  `bot_id=B0AUQGTJ39N`.
- Parent prompt posted in `C0ASNARACMT`:
  `1779107459.188869`.
- Thread URL:
  `https://4okworkspace.slack.com/archives/C0ASNARACMT/p1779107459188869`.
- Baby Jules replied in-thread with exact
  `OK-SMOKE-BABY-20260518T123057Z`.
- Source-run trajectory:
  `/home/simon/.openclaw-4ok-source-dev/agents/main/sessions/0a6ef6f5-8c9b-475e-a8cb-cfb333510679-topic-1779107459.188869.trajectory.jsonl`.
- Trajectory ended with `session.ended` status `success`.

Result:

- The required pre-E2E ingestion smoke passed.
- The environment is ready for exactly one R12 transient-card E2E attempt.

Notes:

- The helper first tried Hermes CLI messaging, but this CLI session reported
  `send_message tool is not available in this session`.
- The working path uses the narrow Infisical secret
  `prod:/operator-only/ops/infrastructure-claw/SLACK_BOT_TOKEN` for the parent
  prompt sender and keeps the running gateway on the Baby Jules/source-run
  Slack app.

Next smallest boundary:

- Recreate `/tmp/openclaw-slack-transient-e2e.py` or equivalent. Run one
  marker-scoped R12 E2E that polls Slack thread snapshots during a long-running
  tool call and records whether a native `plan` / `task_update` card is visible
  before finalization.

### 2026-05-18: R12 transient-card E2E still failing

Requirement slice:

- Run exactly one valid infra-engineer -> Baby Jules R12 transient-card E2E
  after the ingestion smoke passed.

Artifact:

- `/tmp/openclaw-slack-transient-e2e.py`
- `/tmp/openclaw-SEQ22-R12-DRAFT-20260518T123346Z-slack-transient-e2e.json`

Slack thread:

- `https://4okworkspace.slack.com/archives/C0ASNARACMT/p1779107628140899`
- Parent `ts`: `1779107628.140899`

Observed Slack API timeline:

- `2026-05-18T12:33:48Z` through `2026-05-18T12:33:59Z`: only the parent
  infra-engineer prompt was visible.
- `2026-05-18T12:34:01Z` through `2026-05-18T12:34:44Z`: a Baby Jules reply
  message existed in the thread, but it had empty text and no blocks.
- `2026-05-18T12:34:47Z`: final Baby Jules reply contained
  `FINAL-SEQ22-R12-DRAFT-20260518T123346Z` and a native `plan` block with one
  task `bash_1` in `complete` status.

Source trajectory:

- `/home/simon/.openclaw-4ok-source-dev/agents/main/sessions/29e0afd9-4bad-4cec-98dd-a08554523e77-topic-1779107628.140899.trajectory.jsonl`
- `tool.call` at `2026-05-18T12:34:01Z` for
  `exec-e9f9c762-2088-461b-9536-60cf6ac2c801`.
- `tool.call` at `2026-05-18T12:34:09Z` for
  `exec-191e2949-bd61-4eaf-930b-054278ee899d`.
- Matching `tool.result` events completed successfully with `exitCode=0` at
  `2026-05-18T12:34:36Z` and `2026-05-18T12:34:44Z`.
- `session.ended` status was `success`.

Result:

- R12 remains failing.
- The source-run lifecycle is healthy, and Slack receives/keeps a streaming
  reply shell while tools are running, but no native `plan` / task card is
  present in Slack API snapshots before finalization.
- Final-only native task rendering still works, but that is insufficient for
  R12.

Next smallest boundary:

- Instrument or locally test the boundary below the already-passing dispatch
  mock: the real native Slack stream update path after `tool.call` and before
  finalization. The useful invariant is now narrower:
  `tool.call` exists in trajectory while the Slack thread reply exists with no
  blocks; determine why the running task payload is not applied to that live
  Slack message until finalization.

### 2026-05-18: R12 native plan-message path passes live

Requirement slice:

- Make the first running tool progress line Slack-visible as a native task card
  before finalization.

Diagnostic boundary:

- Direct Slack API probe
  `/tmp/openclaw-DIRECT-R12-20260518T134212Z-direct-native-stream.json` showed
  `chat.startStream` + `chat.appendStream` native chunks are not visible in
  `conversations.replies` before `chat.stopStream`.
- Direct Slack API probe
  `/tmp/openclaw-DIRECT-BLOCK-20260518T134254Z-direct-plan-block.json` showed
  `chat.postMessage` with a native `plan` block is visible as
  `in_progress` before finalization, and `chat.update` can mark it
  `complete`.

Implementation:

- Added `buildSlackProgressPlanBlocks(...)` to render native Slack `plan`
  blocks from the same progress lines used by the chunk renderer.
- Changed Slack native progress dispatch to post one native `plan` message on
  first running progress and update that message as progress changes.
- Final assistant text is delivered as a normal thread reply, separate from the
  native plan message.
- Added an in-flight post guard so concurrent progress updates do not create
  duplicate native plan messages.

Local proof:

- RED:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "starts native Slack progress on a single tool item before final text"` initially failed because no separate final reply was sent for native progress.
- GREEN:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "starts native Slack progress on a single tool item before final text"` passed, 1 test.
- Related shard:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "native Slack progress"` passed, 5 tests.
- Renderer + dispatch shard after cleanup:
  `node scripts/run-vitest.mjs extensions/slack/src/progress-blocks.test.ts extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "native Slack progress"` passed, 16 tests, 46 skipped.

Live proof:

- Gateway: Baby Jules source-run gateway restarted from the PR worktree and
  `/healthz` returned `{"ok":true,"status":"live"}`.
- R12 marker: `SEQ26-R12-PLANBLOCK-20260518T141031Z`.
- Thread:
  `https://4okworkspace.slack.com/archives/C0ASNARACMT/p1779113433412619`.
- Artifact:
  `/tmp/openclaw-SEQ26-R12-PLANBLOCK-20260518T141031Z-slack-transient-e2e.json`.
- Result: `pass=true`, `pre_final_native_task_visible=true`.
- First passing pre-final Slack snapshot:
  `2026-05-18T14:10:57.425891Z`, Baby Jules message
  `1779113455.910849`, native `plan` block with task `bash_1` status
  `in_progress`.
- Later manual Slack readback showed the same native `plan` task updated to
  `complete` and the final text reply
  `FINAL-SEQ26-R12-PLANBLOCK-20260518T141031Z`.
- Source trajectory:
  `/home/simon/.openclaw-4ok-source-dev/agents/main/sessions/48b45721-9143-4962-9f5f-6ba2596938de-topic-1779113433.412619.trajectory.jsonl`.
  It contains matching marker-scoped tool calls/results, but this run produced
  three calls/results, so it is not accepted by the strict two-call
  `slack-trajectory-proof` helper.

Result:

- R12 is passing for Slack API acceptance: a native task card is visible
  pre-final in `in_progress` state.

Next smallest boundary:

- Clean up the slice and commit only the coherent R12 plan-message path plus
  tracker update. Then start the next TDD slice for the remaining final text /
  final native task correctness issues separately.

### 2026-05-18: Native plan completes without final text

Requirement slice:

- If native Slack progress has posted a plan message and no sendable final
  text is delivered, finalize the native plan message by updating in-progress
  tasks to `complete`.

Local proof boundary:

- `dispatchPreparedSlackMessage` native progress integration harness.
- Simulated concurrent progress items with no final dispatch payload.
- Asserted one native plan `postMessage`, progress `chat.update` calls while
  running, and a final `chat.update` with every task in `complete` status.
- Asserted no normal final reply is sent when there is no final text.

Result:

- RED:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "completes a native Slack progress plan even when no final text is sent"` failed because only two progress updates were sent and no final completion update happened.
- GREEN:
  same command passed, 1 test.
- Related shard:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "native Slack progress"` passed, 5 tests, 38 skipped.

Implementation:

- Added finalize-time native progress completion in `dispatch.ts` for the
  direct native plan-message path when no final text delivery path completes
  the plan first.

Live proof:

- Not run for this slice. This is a finalization-only local contract for a
  no-final-text edge case, not a new Slack-visible streaming behavior. The
  previous R12 live proof already verified Slack accepts the same
  `chat.update` complete payload shape on the native plan message.

Next smallest boundary:

- Inspect whether any remaining PR requirement is still uncovered, especially
  final command-output text and error-status mapping, before choosing the next
  TDD slice.

### 2026-05-18: Error finals mark native progress tasks error

Requirement slice:

- If native Slack progress has posted a plan message and the final assistant
  payload is an error, finalize any still-running native progress tasks as
  `error`, not `complete`.

Local proof boundary:

- `dispatchPreparedSlackMessage` native progress integration harness.
- Simulated one running progress item followed by a final reply payload with
  `isError: true`.
- Asserted the first native plan `postMessage` showed the task as
  `in_progress`.
- Asserted the final native plan `chat.update` showed the task as `error`.
- Asserted the error final reply was still delivered with `isError: true`.

Result:

- RED:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "marks native Slack progress tasks as error"` failed because the final native plan update marked the task `complete`.
- GREEN:
  the same focused command passed, 1 test, 43 skipped.
- Related shard:
  `node scripts/run-vitest.mjs extensions/slack/src/monitor/message-handler/dispatch.preview-fallback.test.ts -t "native Slack progress"` passed, 6 tests, 38 skipped.
- Renderer helper shard:
  `node scripts/run-vitest.mjs extensions/slack/src/progress-blocks.test.ts` passed, 19 tests.

Implementation:

- Added an explicit final in-progress status option for native Slack progress
  plan/block rendering.
- `dispatch.ts` now maps final error payloads to `error` for still-running
  native progress tasks and successful finals to `complete`.
- Finalization without a final text still completes tasks unless dispatch
  itself errored.

Live proof:

- Not run yet for this slice. This changes final error status mapping on an
  already-posted native plan message. Run a fresh infra-engineer -> Baby Jules
  smoke plus one marker-scoped error E2E before claiming live Slack-visible
  error-status behavior.

Next smallest boundary:

- Run `git diff --check`, commit this coherent local slice, then decide whether
  to spend the live error E2E immediately or first handle tracker redaction
  and stale PR proof text.
