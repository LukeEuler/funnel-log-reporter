import { useState } from "react";
import { afterEach, expect, it } from "vitest";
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
  ).toEqual(["时间", "状态", "规则"]);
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
  expect(headerNames()).toEqual([
    "时间",
    "状态",
    "规则",
    "message",
    "component",
  ]);
  expect(screen.getByRole("button", { name: "左移列 message" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "右移列 component" }),
  ).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "左移列 component" }));
  expect(headerNames()).toEqual([
    "时间",
    "状态",
    "规则",
    "component",
    "message",
  ]);
  await user.click(screen.getByRole("button", { name: "右移列 component" }));
  expect(headerNames()).toEqual([
    "时间",
    "状态",
    "规则",
    "message",
    "component",
  ]);
  await user.click(screen.getByRole("button", { name: "删除列 message" }));
  expect(headerNames()).toEqual(["时间", "状态", "规则", "component"]);
  expect(screen.getByLabelText("展示列 message")).not.toBeChecked();
  expect(screen.getByTitle("—")).toBeInTheDocument();
});
it("discovers nested leaves, null and arrays without losing null or arrays", () => {
  expect(
    documentFields({ request: { id: 42 }, tags: [1], empty: null }),
  ).toEqual(["empty", "request.id", "tags"]);
});
