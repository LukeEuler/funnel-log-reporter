import { defaultQuery, secondRange } from "./lib";
import type { Filter, Metadata, Query } from "./types";

// Repeated parameters preserve order and field names containing commas.
export function urlColumns(search: string): string[] {
  return [...new Set(new URLSearchParams(search).getAll("columns"))]
    .filter((name) => name.length > 0 && name.length <= 200)
    .slice(0, 200);
}

export function urlQuery(search: string, meta: Metadata): Query {
  const params = new URLSearchParams(search);
  const query = defaultQuery(meta);
  const start = Date.parse(params.get("from") ?? "");
  const end = Date.parse(params.get("to") ?? "");
  if (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start < end &&
    end - start <= 31 * 86400000
  ) {
    Object.assign(query, secondRange(start, end));
  }
  query.keyword = (params.get("q") ?? "").slice(0, 1000);
  const rules = [...new Set(params.getAll("rule"))].filter((id) =>
    meta.rules.some((item) => item.id === id),
  );
  if (rules.length === 1) query.rule = rules[0];
  if (rules.length > 1) query.rules = rules;
  const state = params.get("state");
  if (state === "hit" || state === "pending" || state === "unmatched")
    query.state = state;
  const page = Number(params.get("page"));
  if (Number.isInteger(page) && page >= 1 && page <= 10000) query.page = page;
  const size = Number(params.get("size"));
  if ([100, 200, 300, 400, 500].includes(size)) query.page_size = size;
  for (const raw of params.getAll("filter").slice(0, 20)) {
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object") continue;
      const filter = value as Filter;
      if (
        typeof filter.field !== "string" ||
        !filter.field.length ||
        filter.field.length > 200 ||
        !["eq", "ne", "contains", "exists"].includes(filter.op) ||
        !Array.isArray(filter.values) ||
        !filter.values.length ||
        filter.values.length > 50 ||
        !filter.values.every((v) => typeof v === "string")
      )
        continue;
      query.filters.push(filter);
    } catch {
      /* Ignore malformed URL filters without breaking the workspace. */
    }
  }
  return query;
}

export function viewSearch(
  search: string,
  columns: string[],
  query: Query | null,
): string {
  const params = new URLSearchParams(search);
  params.delete("columns");
  for (const name of columns) params.append("columns", name);
  if (query) {
    // Keep invalid in-progress time input from replacing a valid shared range.
    if (
      Number.isFinite(query.start) &&
      Number.isFinite(query.end) &&
      query.start < query.end
    ) {
      params.set("from", new Date(query.start).toISOString());
      params.set("to", new Date(query.end).toISOString());
    }
    for (const [key, value] of Object.entries({
      q: query.keyword,
      state: query.state,
      page: query.page === 1 ? "" : String(query.page),
      size: query.page_size === 100 ? "" : String(query.page_size),
    })) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete("rule");
    for (const id of query.rules ?? (query.rule ? [query.rule] : []))
      params.append("rule", id);
    params.delete("filter");
    for (const filter of query.filters)
      params.append("filter", JSON.stringify(filter));
  }
  return params.toString();
}
