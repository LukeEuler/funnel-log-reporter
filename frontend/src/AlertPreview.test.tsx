import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AlertPreview } from "./AlertPreview";
const preview = {
  eligible: 3,
  unmatched: 1,
  hit: 2,
  messages: [
    {
      channel: "钉钉",
      enabled: false,
      title: "报警标题",
      content: "报警标题\n\n<script>safe text</script>",
    },
  ],
};
afterEach(cleanup);
it("starts collapsed, shows exact text safely and copies the complete message", async () => {
  const user = userEvent.setup();
  render(
    <AlertPreview preview={preview} start={1000} end={5000} loading={false} />,
  );
  const toggle = screen.getByRole("button", { name: /报警内容预览/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText(/渠道未启用/)).toBeNull();
  await user.click(toggle);
  expect(screen.getByText(/渠道未启用/)).toBeVisible();
  expect(document.querySelector(".alarm-message script")).toBeNull();
  expect(document.querySelector(".alarm-message pre")).toHaveTextContent(
    "<script>safe text</script>",
  );
  await user.click(screen.getByRole("button", { name: "复制钉钉报警内容" }));
  expect(await navigator.clipboard.readText()).toBe(
    preview.messages[0].content,
  );
  expect(
    screen.getByRole("button", { name: "复制钉钉报警内容" }),
  ).toHaveTextContent("已复制");
  await user.click(toggle);
  expect(screen.queryByText(/渠道未启用/)).toBeNull();
});
it("distinguishes no alarms, missing results, copy failure and stale results", async () => {
  const user = userEvent.setup();
  const view = render(
    <AlertPreview
      preview={{ eligible: 0, unmatched: 0, hit: 0, messages: [] }}
      loading={false}
    />,
  );
  await user.click(screen.getByRole("button", { name: /报警内容预览/ }));
  expect(screen.getByText("当前范围内无报警内容。")).toBeVisible();
  view.rerender(<AlertPreview loading={false} />);
  expect(screen.getByText("暂无可用预览，请先完成查询。")).toBeVisible();
  view.rerender(<AlertPreview preview={preview} loading={false} failed />);
  expect(screen.getByText(/查询失败，以下保留/)).toBeVisible();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(
    new Error("denied"),
  );
  await user.click(screen.getByRole("button", { name: "复制钉钉报警内容" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("复制失败");
});
