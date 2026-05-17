import { describe, expect, it } from "vitest";
import {
  buildSlackProgressDraftBlocks,
  buildSlackProgressStreamCompletionChunks,
  buildSlackProgressStreamStartChunks,
  buildSlackProgressStreamUpdateChunks,
} from "./progress-blocks.js";

function progressLine(index: number) {
  return {
    kind: "tool" as const,
    icon: "🛠️",
    label: `Exec ${index}`,
    detail: `run ${index}`,
    text: `🛠️ Exec ${index}: run ${index}`,
  };
}

function expectPlanTask(task: unknown, fields: { task_id: string; title: string; status: string }) {
  expect(task).toEqual({
    type: "task_card",
    task_id: fields.task_id,
    title: fields.title,
    status: fields.status,
  });
}

describe("buildSlackProgressDraftBlocks", () => {
  it("renders structured progress lines as a Slack plan task-card", () => {
    expect(
      buildSlackProgressDraftBlocks({
        title: "Shelling...",
        lines: [
          {
            kind: "tool",
            icon: "🛠️",
            label: "Exec",
            detail: "run tests",
            text: "🛠️ Exec: run tests",
            toolName: "exec",
          },
        ],
      }),
    ).toEqual([
      {
        type: "plan",
        title: "Shelling...",
        tasks: [
          {
            type: "task_card",
            task_id: "exec_1",
            title: "Exec — run tests",
            status: "in_progress",
          },
        ],
      },
    ]);
  });

  it("uses configured max line chars for native plan task details", () => {
    const blocks = buildSlackProgressDraftBlocks({
      title: "Shelling...",
      maxLineChars: 64,
      lines: [
        {
          kind: "tool",
          icon: "🛠️",
          label: "Exec",
          detail: "run tests in /Users/example/Projects/openclaw/packages/very/deep/path/example",
          text: "🛠️ Exec: run tests in /Users/example/Projects/openclaw/packages/very/deep/path/example",
        },
      ],
    });

    expect(blocks?.[0]).toEqual({
      type: "plan",
      title: "Shelling...",
      tasks: [
        {
          type: "task_card",
          task_id: "tool_1",
          title: "Exec — run tests in /Users/example/P…aw/packages/very/deep/path/example",
          status: "in_progress",
        },
      ],
    });
  });

  it("maps completed and failed progress statuses onto Slack plan task states", () => {
    const blocks = buildSlackProgressDraftBlocks({
      title: "Shelling...",
      lines: [
        {
          kind: "command-output",
          label: "Exec",
          detail: "command finished",
          status: "completed",
          text: "🛠️ Exec: completed",
          toolName: "exec",
        },
        {
          kind: "command-output",
          label: "Exec",
          detail: "command failed",
          status: "exit 1",
          text: "🛠️ Exec: exit 1",
          toolName: "exec",
        },
      ],
    });

    const plan = blocks?.[0];
    expect(plan).toMatchObject({
      type: "plan",
      title: "Shelling...",
    });
    expectPlanTask((plan as { tasks?: unknown[] }).tasks?.[0], {
      task_id: "exec_1",
      title: "Exec — command finished · completed",
      status: "complete",
    });
    expectPlanTask((plan as { tasks?: unknown[] }).tasks?.[1], {
      task_id: "exec_2",
      title: "Exec — command failed · exit 1",
      status: "error",
    });
  });

  it("keeps newest rich progress lines when capping Slack plan tasks", () => {
    const blocksWithLabel = buildSlackProgressDraftBlocks({
      title: "Shelling...",
      lines: Array.from({ length: 60 }, (_value, index) => progressLine(index)),
    });
    expect(blocksWithLabel).toHaveLength(1);
    const planWithLabel = blocksWithLabel?.[0] as { tasks?: unknown[] };
    expect(planWithLabel.tasks).toHaveLength(50);
    expectPlanTask(planWithLabel.tasks?.[0], {
      task_id: "tool_1",
      title: "Exec 10 — run 10",
      status: "in_progress",
    });
    expectPlanTask(planWithLabel.tasks?.at(-1), {
      task_id: "tool_50",
      title: "Exec 59 — run 59",
      status: "in_progress",
    });

    const blocksWithoutTitle = buildSlackProgressDraftBlocks({
      lines: Array.from({ length: 60 }, (_value, index) => progressLine(index)),
    });
    expect(blocksWithoutTitle).toHaveLength(1);
    const planWithoutTitle = blocksWithoutTitle?.[0] as { title?: string; tasks?: unknown[] };
    expect(planWithoutTitle.title).toBe("Exec 59 — run 59");
    expect(planWithoutTitle.tasks).toHaveLength(50);
    expectPlanTask(planWithoutTitle.tasks?.[0], {
      task_id: "tool_1",
      title: "Exec 10 — run 10",
      status: "in_progress",
    });
    expectPlanTask(planWithoutTitle.tasks?.at(-1), {
      task_id: "tool_50",
      title: "Exec 59 — run 59",
      status: "in_progress",
    });
  });

  it("uses the newest meaningful progress step as the native plan title when no title is provided", () => {
    expect(
      buildSlackProgressDraftBlocks({
        lines: [
          {
            kind: "tool",
            icon: "🛠️",
            label: "Exec",
            detail: "run tests",
            text: "🛠️ Exec: run tests",
            toolName: "exec",
          },
        ],
      }),
    ).toEqual([
      {
        type: "plan",
        title: "Exec — run tests",
        tasks: [
          {
            type: "task_card",
            task_id: "exec_1",
            title: "Exec — run tests",
            status: "in_progress",
          },
        ],
      },
    ]);
  });

  it("preserves visible text in native plan tasks without structured detail", () => {
    expect(
      buildSlackProgressDraftBlocks({
        lines: [
          {
            kind: "item",
            label: "Preamble",
            text: "prepare the workspace",
          },
          {
            kind: "tool",
            icon: "🛠️",
            label: "Exec",
            detail: "run tests",
            text: "🛠️ Exec: run tests",
            toolName: "exec",
          },
        ],
      }),
    ).toEqual([
      {
        type: "plan",
        title: "Exec — run tests",
        tasks: [
          {
            type: "task_card",
            task_id: "item_1",
            title: "prepare the workspace",
            status: "in_progress",
          },
          {
            type: "task_card",
            task_id: "exec_2",
            title: "Exec — run tests",
            status: "in_progress",
          },
        ],
      },
    ]);
  });

  it("renders identical command progress lines as distinct native plan tasks when ids differ", () => {
    expect(
      buildSlackProgressDraftBlocks({
        title: "Shelling...",
        lines: [
          {
            id: "cmd-1",
            kind: "item",
            icon: "🛠️",
            label: "Exec",
            text: "🛠️ Exec",
            toolName: "exec",
          },
          {
            id: "cmd-2",
            kind: "item",
            icon: "🛠️",
            label: "Exec",
            text: "🛠️ Exec",
            toolName: "exec",
          },
        ],
      }),
    ).toEqual([
      {
        type: "plan",
        title: "Shelling...",
        tasks: [
          {
            type: "task_card",
            task_id: "cmd_1_1",
            title: "🛠️ Exec",
            status: "in_progress",
          },
          {
            type: "task_card",
            task_id: "cmd_2_2",
            title: "🛠️ Exec",
            status: "in_progress",
          },
        ],
      },
    ]);
  });

  it("does not emit an empty Slack plan task-card when there are no tasks", () => {
    expect(
      buildSlackProgressDraftBlocks({
        title: "Shelling...",
        lines: [],
      }),
    ).toBeUndefined();
  });

  it("starts native Slack progress with plan/task chunks instead of a static blocks plan", () => {
    expect(
      buildSlackProgressStreamStartChunks({
        lines: [
          { kind: "item", label: "Tool one", text: "tool one" },
          { kind: "item", label: "Tool two", text: "tool two" },
        ],
      }),
    ).toEqual([
      { type: "plan_update", title: "tool two" },
      { type: "task_update", id: "item_1", title: "tool one", status: "in_progress" },
      { type: "task_update", id: "item_2", title: "tool two", status: "in_progress" },
    ]);
  });

  it("updates native Slack progress without creating duplicate plan blocks", () => {
    expect(
      buildSlackProgressStreamUpdateChunks({
        title: "Shelling",
        lines: [
          { kind: "item", label: "Tool one", text: "tool one" },
          { kind: "item", label: "Tool two", text: "tool two" },
        ],
      }),
    ).toEqual([
      { type: "plan_update", title: "Shelling" },
      { type: "task_update", id: "item_1", title: "tool one", status: "in_progress" },
      { type: "task_update", id: "item_2", title: "tool two", status: "in_progress" },
    ]);
  });

  it("marks unfinished native Slack progress tasks complete for finalization", () => {
    expect(
      buildSlackProgressStreamCompletionChunks({
        lines: [
          { kind: "item", label: "Tool one", text: "tool one" },
          {
            kind: "command-output",
            label: "Exec",
            detail: "command failed",
            status: "exit 1",
            text: "Exec: exit 1",
          },
        ],
      }),
    ).toEqual([
      { type: "plan_update", title: "Exec — command failed · exit 1" },
      { type: "task_update", id: "item_1", title: "tool one", status: "complete" },
      {
        type: "task_update",
        id: "command_output_2",
        title: "Exec — command failed · exit 1",
        status: "error",
      },
    ]);
  });
});
