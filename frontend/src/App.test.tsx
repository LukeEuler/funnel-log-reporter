import { afterEach, expect, it, vi } from "vitest";
import {
  act,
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
  localStorage.clear();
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
                    page_size: 100,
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
  expect(screen.getByLabelText("起始时间")).toHaveAttribute("step", "1");
  expect(screen.getByLabelText("结束时间")).toHaveAttribute("step", "1");
  expect(screen.queryByText("查询条件")).toBeNull();
  expect(screen.queryByText("每 30 秒刷新")).toBeNull();
  expect(document.querySelector(".query-foot")).toBeNull();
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
  expect(screen.queryByRole("navigation", { name: "主导航" })).toBeNull();
  const menu = screen.getByRole("button", { name: "打开导航" });
  await user.click(menu);
  expect(screen.getByRole("dialog", { name: "工作台导航" })).toBeVisible();
  expect(document.getElementById("workspace")).toHaveAttribute("inert");
  expect(document.body.style.overflow).toBe("hidden");
  await user.keyboard("{Escape}");
  expect(menu).toHaveFocus();
  expect(document.body.style.overflow).toBe("");
  await user.click(menu);
  await user.click(screen.getByRole("button", { name: "关闭导航" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(menu);
  await user.click(screen.getByRole("button", { name: "停靠导航" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.getElementById("workspace")).not.toHaveAttribute("inert");
  expect(localStorage.getItem("funnel.navigation.pinned")).toBe("true");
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
  await user.click(screen.getByRole("button", { name: "取消停靠" }));
  expect(screen.getByRole("dialog")).toBeVisible();
  await user.click(within(nav).getByRole("button", { name: "版本历史" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("navigation", { name: "主导航" })).toBeNull();
  expect(localStorage.getItem("funnel.navigation.pinned")).toBe("false");
  window.location.hash = "history";
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "版本历史",
    ),
  );
});

it("restores docking preference and uses a modal drawer on narrow screens", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  localStorage.setItem("funnel.navigation.pinned", "true");
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent("offline");
  expect(screen.getByRole("navigation", { name: "主导航" })).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => {
    window.innerWidth = 390;
    window.dispatchEvent(new Event("resize"));
  });
  expect(screen.queryByRole("navigation", { name: "主导航" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "打开导航" }));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.queryByRole("button", { name: "取消停靠" })).toBeNull();
  expect(screen.getByRole("button", { name: "关闭导航面板" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: /规则与日志/ })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "关闭导航面板" })).toHaveFocus();
  act(() => {
    window.innerWidth = 1024;
    window.dispatchEvent(new Event("resize"));
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("navigation", { name: "主导航" })).toBeVisible();
  expect(localStorage.getItem("funnel.navigation.pinned")).toBe("true");
});

it("restores columns in URL order and queries the restored filters on mount", async () => {
  const params = new URLSearchParams({
    from: new Date(1000).toISOString(),
    to: new Date(5000).toISOString(),
    q: "RPC",
    size: "500",
  });
  params.append("columns", "message");
  params.append("columns", "request.id");
  window.history.replaceState(null, "", `/?${params}#logs`);
  const fetch = vi.fn(
    async (path: string, options?: RequestInit) =>
      new Response(
        JSON.stringify(
          path.endsWith("/meta")
            ? {
                version: "v1",
                source: "Mock",
                time_field: "@timestamp",
                columns: [],
                rules: [rule],
                start: 1000,
                end: 5000,
              }
            : {
                version: "v1",
                rule_definitions: [rule],
                computed: 0,
                total: 0,
                page: 1,
                page_size: 500,
                rows: [],
                counts: { hit: 0, pending: 0, unmatched: 0 },
                buckets: [],
                fields: {},
                rules: {},
                request: options?.body,
              },
        ),
      ),
  );
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
    keyword: "RPC",
    start: 1000,
    end: 5000,
    page_size: 500,
  });
  expect(screen.getByLabelText("搜索日志内容")).toHaveValue("RPC");
  expect(
    screen
      .getAllByRole("columnheader")
      .map(
        (node) => node.querySelector("code")?.textContent ?? node.textContent,
      ),
  ).toEqual(["时间", "状态", "规则", "message", "request.id"]);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "左移列 request.id" }));
  expect(new URLSearchParams(window.location.search).getAll("columns")).toEqual(
    ["request.id", "message"],
  );
});
