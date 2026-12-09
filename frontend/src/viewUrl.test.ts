import { expect, it } from "vitest";
import { urlColumns, urlQuery, viewSearch } from "./viewUrl";
import { defaultQuery, localInput, secondRange } from "./lib";
import type { Metadata } from "./types";
const meta = { start: 1000, end: 5000, rules: [{ id: "errors" }] } as Metadata;
it("round trips ordered fields and a complete query with special characters", () => {
  const query = {
    ...defaultQuery(meta),
    keyword: "错误 + & = ?",
    rule: "errors",
    state: "pending" as const,
    page: 3,
    page_size: 100,
    filters: [
      { field: "request.id", op: "ne" as const, values: ["a,b", "x&y"] },
      { field: "message", op: "exists" as const, values: [""] },
    ],
  };
  const search = viewSearch(
    "?other=keep",
    ["request.id", "a,b", "中文字段"],
    query,
  );
  expect(urlQuery(search, meta)).toEqual(query);
  expect(urlColumns(search)).toEqual(["request.id", "a,b", "中文字段"]);
  expect(new URLSearchParams(search).get("other")).toBe("keep");
  expect(urlColumns(viewSearch(search, [], query))).toEqual([]);
});
it("ignores invalid state, stale rules and malformed filters", () => {
  const params = new URLSearchParams({
    from: "invalid",
    to: "bad",
    page: "-1",
    size: "999",
    rule: "removed",
    state: "bad",
    filter: '{"field":42}',
  });
  params.append("filter", "not-json");
  expect(urlQuery(params.toString(), meta)).toEqual(defaultQuery(meta));
  expect(
    urlColumns("?columns=message&columns=&columns=message&columns=time"),
  ).toEqual(["message", "time"]);
});

it("uses second precision and expands old millisecond URL bounds outward", () => {
  const params = new URLSearchParams({
    from: new Date(1001).toISOString(),
    to: new Date(4999).toISOString(),
  });
  expect(urlQuery(params.toString(), meta)).toMatchObject({
    start: 1000,
    end: 5000,
  });
  expect(localInput(1234)).toMatch(/T\d{2}:\d{2}:\d{2}$/);
  expect(localInput(1234)).not.toContain(".");
  expect(secondRange(1999, 1001)).toEqual({ start: 1999, end: 1001 });
});
