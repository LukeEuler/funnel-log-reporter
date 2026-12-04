import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RuleEditor } from "./RuleEditor";
import { defaultQuery, diffRules } from "./lib";
import type { Metadata, Rule } from "./types";
const rule: Rule = {
  id: "errors",
  name: "错误",
  content: "level = 'error'",
  level: 0,
  mutex: false,
  start: 0,
  end: 0,
  duration: 60,
  times: 1,
};
const meta: Metadata = {
  version: "v1",
  rules_write_enable: true,
  source: "Mock",
  time_field: "@timestamp",
  event_time_keys: [],
  columns: [],
  rules: [rule],
  start: 1000,
  end: 5000,
  empty: false,
  max_logs: 100,
  max_range_ms: 10000,
};
const counts = { unmatched: 0, pending: 1, hit: 1 };
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("compares stable IDs independently of order and detects all changed fields", () => {
  const other = { ...rule, id: "other" };
  expect(diffRules([rule, other], [other, rule])).toEqual([]);
  expect(diffRules([rule], [{ ...rule, times: 2 }])[0].changes).toEqual([
    { key: "times", before: 1, after: 2 },
  ]);
});
it("requires preview and explicit review before saving, then refreshes metadata", async () => {
  const calls: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({
        path,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const value = path.endsWith("validate")
        ? { valid: true, errors: [] }
        : path.endsWith("preview")
          ? {
              base_version: "v1",
              start: 1000,
              end: 5000,
              computed: 2,
              total: 2,
              changed: 1,
              page: 1,
              page_size: 25,
              before: counts,
              after: counts,
              before_rules: { errors: counts },
              after_rules: { errors: counts },
              rows: [],
            }
          : path.endsWith("apply")
            ? { version: "v2", recomputed: 2 }
            : { ...meta, version: "v2", rules: [{ ...rule, times: 2 }] };
      return new Response(JSON.stringify(value), { status: 200 });
    }),
  );
  const committed = vi.fn(async () => {});
  const user = userEvent.setup();
  render(
    <RuleEditor
      meta={meta}
      query={defaultQuery(meta)}
      open
      initialTab="draft"
      onClose={() => {}}
      onMeta={() => {}}
      onCommitted={committed}
    />,
  );
  await user.clear(screen.getByLabelText("次数"));
  await user.type(screen.getByLabelText("次数"), "2");
  expect(screen.queryByText("确认保存并应用")).not.toBeInTheDocument();
  await user.click(screen.getByText("对比效果"));
  await user.click(await screen.findByText("检查应用差异"));
  expect(calls.some((c) => c.path.endsWith("apply"))).toBe(false);
  await user.click(screen.getByText("确认保存并应用"));
  await waitFor(() => expect(committed).toHaveBeenCalledOnce());
  expect(calls.find((c) => c.path.endsWith("apply"))?.body).toEqual({
    base_version: "v1",
    rules: [{ ...rule, times: 2 }],
  });
});
it("shows validation problems and never requests preview for invalid rules", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          valid: false,
          errors: [
            { index: 0, id: "errors", field: "content", message: "表达式无效" },
          ],
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  render(
    <RuleEditor
      meta={meta}
      query={defaultQuery(meta)}
      open
      initialTab="draft"
      onClose={() => {}}
      onMeta={() => {}}
      onCommitted={async () => {}}
    />,
  );
  await userEvent.click(screen.getByText("对比效果"));
  expect(await screen.findByText(/表达式无效/)).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("条件表达式")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

it("invalidates a completed preview when editing and disables writes in read-only mode", async () => {
  const fetcher = vi.fn(
    async (path: string) =>
      new Response(
        JSON.stringify(
          path.endsWith("validate")
            ? { valid: true, errors: [] }
            : {
                base_version: "v1",
                start: 1000,
                end: 5000,
                computed: 2,
                total: 2,
                changed: 1,
                page: 1,
                page_size: 25,
                before: counts,
                after: counts,
                before_rules: {},
                after_rules: {},
                rows: [],
              },
        ),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const user = userEvent.setup();
  render(
    <RuleEditor
      meta={{ ...meta, rules_write_enable: false }}
      query={defaultQuery(meta)}
      open
      initialTab="draft"
      onClose={() => {}}
      onMeta={() => {}}
      onCommitted={async () => {}}
    />,
  );
  await user.clear(screen.getByLabelText("次数"));
  await user.type(screen.getByLabelText("次数"), "2");
  await user.click(screen.getByText("对比效果"));
  expect(await screen.findByText("检查应用差异")).toBeDisabled();
  await user.type(screen.getByLabelText("名称"), "修改");
  expect(screen.queryByText("检查应用差异")).not.toBeInTheDocument();
  expect(screen.queryByText("正式规则未修改")).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
