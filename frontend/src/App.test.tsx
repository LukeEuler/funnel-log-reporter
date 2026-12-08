import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
const rule = {
  id: "errors",
  name: "服务错误",
  content: "level = 'error'",
  level: 0,
  mutex: false,
  start: 0,
  end: 0,
  duration: 60,
  times: 2,
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});
it("navigates full pages while preserving drafts and query inputs, with summary inside the chart", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(
            path.endsWith("/meta")
              ? {
                  version: "v1",
                  rules_write_enable: true,
                  source: "Mock",
                  time_field: "@timestamp",
                  columns: ["message"],
                  rules: [rule],
                  start: 1000,
                  end: 5000,
                }
              : path.endsWith("/history")
                ? { versions: [], current_version: "v1" }
                : {
                    version: "v1",
                    rule_definitions: [rule],
                    computed: 70,
                    total: 70,
                    page: 1,
                    page_size: 25,
                    rows: [],
                    counts: { hit: 52, pending: 1, unmatched: 17 },
                    buckets: [],
                    fields: {},
                    rules: {},
                  },
          ),
        ),
    ),
  );
  window.scrollTo = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  await screen.findByText("完整计算 70 条 · 筛选后 70 条");
  expect(document.querySelector(".stats-grid")).toBeNull();
  expect(document.querySelector(".page-heading")).toBeNull();
  expect(
    within(screen.getByLabelText("本次查询统计")).getByText("70"),
  ).toBeInTheDocument();
  expect(
    screen.getAllByRole("columnheader").map((node) => node.textContent),
  ).toEqual(["时间", "状态", "规则"]);
  await user.click(screen.getByRole("tab", { name: "字段" }));
  await user.type(screen.getByLabelText("搜索字段"), "message");
  await user.click(screen.getByRole("button", { name: "收起规则字段侧栏" }));
  expect(screen.getByLabelText("搜索字段")).not.toBeVisible();
  await user.click(screen.getByRole("button", { name: "展开规则字段侧栏" }));
  expect(screen.getByLabelText("搜索字段")).toBeVisible();
  expect(screen.getByLabelText("搜索字段")).toHaveValue("message");
  await user.type(screen.getByLabelText("搜索日志内容"), "RPC");
  const nav = screen.getByRole("navigation", { name: "主导航" });
  await user.click(within(nav).getByRole("button", { name: "规则草稿" }));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
    "规则草稿",
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.type(screen.getByLabelText("名称"), "草稿");
  await user.click(within(nav).getByRole("button", { name: "版本历史" }));
  expect(await screen.findByText("尚无规则变更记录")).toBeVisible();
  await user.click(within(nav).getByRole("button", { name: "规则草稿" }));
  expect(screen.getByLabelText("名称")).toHaveValue("服务错误草稿");
  await user.click(within(nav).getByRole("button", { name: /规则与日志/ }));
  expect(screen.getByLabelText("搜索日志内容")).toHaveValue("RPC");
  expect(screen.getByLabelText("名称")).not.toBeVisible();
  window.location.hash = "history";
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "版本历史",
    ),
  );
});
