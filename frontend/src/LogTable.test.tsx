import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LogTable, documentFields } from "./LogTable";
import type { Row } from "./types";
const rows: Row[] = [
  {
    time: 1000,
    state: "pending",
    rules: {},
    alert_eligible: false,
    data: {
      message: "RPC timeout",
      time: "raw time",
      component: "sync",
      request: { id: 42 },
      tags: ["a", "b"],
      empty: null,
    },
  },
  {
    time: 2000,
    state: "unmatched",
    rules: {},
    alert_eligible: false,
    data: { message: "next" },
  },
];
afterEach(cleanup);
function Example() {
  const [columns, setColumns] = useState<string[]>([]);
  return (
    <LogTable
      rows={rows}
      columns={columns}
      setColumns={setColumns}
      availableFields={["message", "time", "component", "request.id"]}
      rules={[]}
      keyword=""
      onFilter={() => {}}
    />
  );
}
it("starts with fixed columns and expands a field table, switching to JSON on request", async () => {
  const user = userEvent.setup();
  render(<Example />);
  expect(
    screen.getAllByRole("columnheader").map((node) => node.textContent),
  ).toEqual(["时间", "规则"]);
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  const detail = screen.getByRole("region", { name: "日志详情" });
  expect(within(detail).getByRole("tab", { name: "表格" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    within(detail).getByRole("rowheader", { name: "request.id" }),
  ).toBeInTheDocument();
  expect(within(detail).getByText("42")).toBeInTheDocument();
  await user.click(
    within(detail).getByRole("button", { name: "添加展示列 request.id" }),
  );
  expect(
    within(screen.getByRole("table", { name: "日志记录表" })).getByRole(
      "columnheader",
      { name: /request.id/ },
    ),
  ).toBeInTheDocument();
  expect(
    within(detail).getByRole("button", { name: "移除展示列 request.id" }),
  ).toBeInTheDocument();
  await user.click(within(detail).getByRole("tab", { name: "JSON" }));
  expect(within(detail).getByText(/"request"/)).toBeInTheDocument();
  expect(within(detail).queryByRole("rowheader")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "收起日志详情 1" }));
  expect(
    screen.queryByRole("region", { name: "日志详情" }),
  ).not.toBeInTheDocument();
});
it("selects, reorders and removes custom columns without moving fixed columns", async () => {
  const user = userEvent.setup();
  render(<Example />);
  await user.click(screen.getByText("展示列"));
  await user.click(screen.getByLabelText("展示列 message"));
  await user.click(screen.getByLabelText("展示列 component"));
  const headerNames = () =>
    screen
      .getAllByRole("columnheader")
      .map(
        (node) => node.querySelector("code")?.textContent ?? node.textContent,
      );
  expect(headerNames()).toEqual(["时间", "规则", "message", "component"]);
  expect(screen.queryByRole("button", { name: "左移列 message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "右移列 component" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "左移列 component" }));
  expect(headerNames()).toEqual(["时间", "规则", "component", "message"]);
  await user.click(screen.getByRole("button", { name: "右移列 component" }));
  expect(headerNames()).toEqual(["时间", "规则", "message", "component"]);
  await user.click(screen.getByRole("button", { name: "删除列 message" }));
  expect(headerNames()).toEqual(["时间", "规则", "component"]);
  expect(screen.getByLabelText("展示列 message")).not.toBeChecked();
  expect(screen.getByTitle("—")).toBeInTheDocument();
});
it("discovers nested leaves, null and arrays without losing null or arrays", () => {
  expect(
    documentFields({ request: { id: 42 }, tags: [1], empty: null }),
  ).toEqual(["empty", "request.id", "tags"]);
});
it("shows every matching rule with independent states while hiding internal IDs", async () => {
  const user = userEvent.setup();
  const multi: Row = {
    ...rows[0],
    state: "pending",
    rules: { a: "pending", b: "hit", legacy: "pending", ignored: "unmatched" },
  };
  const definition = {
    name: "同名规则",
    content: "level = 'error'",
    level: 0,
    mutex: false,
    start: 0,
    end: 0,
    duration: 60,
    times: 1,
  };
  render(
    <LogTable
      rows={[multi]}
      columns={[]}
      setColumns={() => {}}
      availableFields={[]}
      rules={[
        { ...definition, id: "a" },
        { ...definition, id: "b" },
        { ...definition, id: "not-returned" },
      ]}
      keyword=""
      onFilter={() => {}}
    />,
  );
  expect(screen.getByText("匹配 3 条：")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  await user.click(screen.getByRole("tab", { name: /规则匹配/ }));
  const table = screen.getByRole("table", { name: "匹配规则列表" });
  expect(within(table).getAllByRole("row")).toHaveLength(4);
  expect(within(table).getAllByText("同名规则")).toHaveLength(2);
  const resultRows = within(table).getAllByRole("row").slice(1);
  expect(resultRows[0]).toHaveTextContent("同名规则达到阈值");
  expect(resultRows[1]).toHaveTextContent("同名规则匹配，未达阈值");
  expect(resultRows[2]).toHaveTextContent("规则定义不可用");
  expect(within(table).queryByText("legacy")).not.toBeInTheDocument();
  expect(
    within(table).queryByRole("columnheader", { name: "规则 ID" }),
  ).not.toBeInTheDocument();
  expect(within(table).queryByText("not-returned")).not.toBeInTheDocument();
  expect(within(table).queryByText("ignored")).not.toBeInTheDocument();
  expect(screen.getByText(/当前结果无法区分原因/)).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "表格" }));
  expect(
    screen.getByRole("rowheader", { name: "message" }),
  ).toBeInTheDocument();
});
it("shows an empty match result without inventing unmatched or skipped statuses", async () => {
  const user = userEvent.setup();
  render(<Example />);
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  await user.click(screen.getByRole("tab", { name: /规则匹配/ }));
  expect(
    screen.getByText("当前日志未匹配任何规则，按默认逻辑报警。"),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("table", { name: "匹配规则列表" }),
  ).not.toBeInTheDocument();
});
it("expands configuration without exposing IDs and explains zero window and open time bounds", async () => {
  const user = userEvent.setup();
  const rule = {
    id: "internal-hidden-id",
    name: "服务错误",
    content: "level = 'error'",
    level: 3,
    mutex: true,
    start: 0,
    end: 0,
    duration: 0,
    times: 5,
  };
  render(
    <LogTable
      rows={[{ ...rows[0], rules: { [rule.id]: "hit" } }]}
      columns={[]}
      setColumns={() => {}}
      availableFields={[]}
      rules={[rule]}
      keyword=""
      onFilter={() => {}}
    />,
  );
  expect(screen.queryByText(rule.id)).not.toBeInTheDocument();
  expect(screen.queryByTitle(new RegExp(rule.id))).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  await user.click(screen.getByRole("tab", { name: /规则匹配/ }));
  expect(screen.queryByText(rule.content)).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "展开规则详情 服务错误（1）" }),
  );
  const detail = screen.getByRole("region", { name: "服务错误的规则详情" });
  expect(within(detail).getByText(rule.content)).toBeVisible();
  expect(within(detail).getByText(/1 秒内超过 5 次/)).toBeInTheDocument();
  expect(
    within(detail).getByText("配置窗口为 0，按 1 秒计算。"),
  ).toBeInTheDocument();
  expect(within(detail).getByText("开始：不限")).toBeInTheDocument();
  expect(within(detail).getByText("结束：不限")).toBeInTheDocument();
  expect(within(detail).getByText("3")).toBeInTheDocument();
  expect(within(detail).getByText("启用")).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "收起规则详情 服务错误（1）" }),
  );
  expect(
    screen.queryByRole("region", { name: "服务错误的规则详情" }),
  ).not.toBeInTheDocument();
});
it("handles unavailable definitions and shows configured window and second-based time bounds", async () => {
  const user = userEvent.setup();
  const rule = {
    id: "hidden",
    name: "有时限规则",
    content: "level = 1",
    level: 0,
    mutex: false,
    start: 1700000000,
    end: 1700000060,
    duration: 60,
    times: 2,
  };
  render(
    <LogTable
      rows={[{ ...rows[0], rules: { hidden: "hit", missing: "pending" } }]}
      columns={[]}
      setColumns={() => {}}
      availableFields={[]}
      rules={[rule]}
      keyword=""
      onFilter={() => {}}
    />,
  );
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  await user.click(screen.getByRole("tab", { name: /规则匹配/ }));
  await user.click(
    screen.getByRole("button", { name: "展开规则详情 有时限规则（1）" }),
  );
  expect(screen.getByText("60 秒内超过 2 次")).toBeInTheDocument();
  expect(
    screen.getByText(
      `开始：${new Date(1700000000000).toLocaleString("zh-CN", { hour12: false })}`,
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("未启用")).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "展开规则详情 规则定义不可用（2）" }),
  );
  expect(screen.getByText(/无法展示配置详情/)).toBeInTheDocument();
  expect(screen.queryByText("missing")).not.toBeInTheDocument();
});

it("places four icon actions before each field and passes filter operations", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(
    <LogTable
      rows={rows}
      columns={[]}
      setColumns={() => {}}
      availableFields={[]}
      rules={[]}
      keyword=""
      onFilter={onFilter}
    />,
  );
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  const fieldRow = screen
    .getByRole("rowheader", { name: "request.id" })
    .closest("tr")!;
  expect(fieldRow.children[0].querySelectorAll("button")).toHaveLength(4);
  expect(fieldRow.children[1]).toHaveTextContent("request.id");
  await user.click(
    within(fieldRow).getByRole("button", { name: "筛选字段 request.id" }),
  );
  expect(onFilter).toHaveBeenLastCalledWith("request.id", "42", "eq");
  await user.click(
    within(fieldRow).getByRole("button", { name: "排除字段值 request.id" }),
  );
  expect(onFilter).toHaveBeenLastCalledWith("request.id", "42", "ne");
  await user.click(
    within(fieldRow).getByRole("button", { name: "筛选字段存在 request.id" }),
  );
  expect(onFilter).toHaveBeenLastCalledWith("request.id", "", "exists");
  expect(screen.getByRole("button", { name: "筛选字段 tags" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "筛选字段存在 tags" }),
  ).toBeEnabled();
});

it("filters and excludes ordinary table values without opening details", async () => {
  const user = userEvent.setup();
  const onFilter = vi.fn();
  render(
    <LogTable
      rows={rows}
      columns={["message", "request.id"]}
      setColumns={() => {}}
      availableFields={[]}
      rules={[]}
      keyword="RPC"
      onFilter={onFilter}
    />,
  );
  const dataRows = within(screen.getByRole("table", { name: "日志记录表" }))
    .getAllByRole("row")
    .slice(1);
  const first = within(dataRows[0]);
  const include = first.getByRole("button", { name: "筛选字段 message" });
  await user.hover(include.closest("td")!);
  await user.click(include);
  expect(onFilter).toHaveBeenLastCalledWith("message", "RPC timeout", "eq");
  await user.click(first.getByRole("button", { name: "排除字段值 message" }));
  expect(onFilter).toHaveBeenLastCalledWith("message", "RPC timeout", "ne");
  expect(first.getByText("RPC").tagName).toBe("MARK");
  expect(
    within(dataRows[1]).getByRole("button", { name: "筛选字段 request.id" }),
  ).toBeDisabled();
  expect(screen.queryByRole("region", { name: "日志详情" })).toBeNull();
});

it("uses backend rule numbers with independent colors and removes the status column", async () => {
  const definition = {
    name: "do not show name",
    content: "level = 'error'",
    level: 0,
    mutex: false,
    start: 0,
    end: 0,
    duration: 60,
    times: 1,
  };
  render(
    <LogTable
      rows={[
        { ...rows[0], rules: { z: "pending", a: "hit" } },
        { ...rows[1], rules: {} },
      ]}
      columns={["message"]}
      setColumns={() => {}}
      availableFields={[]}
      rules={[
        { ...definition, id: "a", number: 12 },
        { ...definition, id: "z", number: 2 },
      ]}
      keyword=""
      onFilter={() => {}}
      selectedRule="other"
    />,
  );
  const table = screen.getByRole("table", { name: "日志记录表" });
  expect(
    within(table).queryByRole("columnheader", { name: "状态" }),
  ).toBeNull();
  expect(within(table).queryByText("do not show name")).toBeNull();
  expect(
    screen.getByLabelText("规则 2：do not show name · 未达阈值"),
  ).toHaveClass("pending");
  expect(
    screen.getByLabelText("规则 12：do not show name · 达到阈值"),
  ).toHaveClass("hit");
  expect(
    Array.from(
      document.querySelectorAll(".row-rule-summary .rule-number-badge"),
    ).map((node) => node.textContent),
  ).toEqual(["2", "12"]);
  expect(screen.getByText("未匹配规则")).toHaveClass("unmatched");
  expect(screen.getByText("未匹配所选规则")).toBeVisible();
  expect(screen.queryByRole("button", { name: "左移列 message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "右移列 message" })).toBeNull();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "展开日志详情 1" }));
  expect(document.querySelector(".document-row > td")).toHaveAttribute(
    "colspan",
    "3",
  );
});
