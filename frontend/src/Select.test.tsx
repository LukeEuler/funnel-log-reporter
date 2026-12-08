import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Select, SelectOption } from "./Select";
afterEach(cleanup);
it("styles the open menu and supports keyboard selection and clearing a filter", async () => {
  function Example() {
    const [value, setValue] = useState("");
    return (
      <Select aria-label="状态筛选" value={value} onValueChange={setValue}>
        <SelectOption value="">全部状态</SelectOption>
        <SelectOption value="hit">达到阈值</SelectOption>
      </Select>
    );
  }
  const user = userEvent.setup();
  render(<Example />);
  const trigger = screen.getByRole("combobox", { name: "状态筛选" });
  await user.click(trigger);
  expect(screen.getByRole("listbox")).toHaveClass("select-content");
  await user.keyboard("{End}{Enter}");
  expect(trigger).toHaveTextContent("达到阈值");
  await user.click(trigger);
  await user.click(screen.getByRole("option", { name: "全部状态" }));
  expect(trigger).toHaveTextContent("全部状态");
  await user.click(trigger);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
