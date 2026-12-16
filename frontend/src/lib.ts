import type { Rule, LogState, Query, Metadata } from "./types";
export const labels: Record<LogState, string> = {
  unmatched: "报警 · 未匹配规则",
  pending: "不报警 · 未达阈值",
  hit: "报警 · 达到阈值",
};
export const fields = {
  id: "稳定 ID",
  name: "名称",
  content: "条件表达式",
  level: "等级",
  mutex: "互斥",
  start: "开始时间（秒）",
  end: "结束时间（秒）",
  duration: "窗口（秒）",
  times: "次数",
} as const;
export const ruleKeys = Object.keys(fields) as (keyof typeof fields)[];
export function localInput(ms: number) {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
export function dateLabel(ms: number) {
  return (
    new Date(ms).toLocaleString("zh-CN", { hour12: false }) +
    "." +
    String(((ms % 1000) + 1000) % 1000).padStart(3, "0")
  );
}
export function field(data: Record<string, unknown>, key: string): unknown {
  if (Object.hasOwn(data, key)) return data[key];
  return key
    .split(".")
    .reduce<unknown>(
      (value, part) =>
        value && typeof value === "object"
          ? (value as Record<string, unknown>)[part]
          : undefined,
      data,
    );
}
export function display(value: unknown) {
  return value === undefined
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
}
export function secondRange(start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end)
    return { start, end };
  return {
    start: Math.floor(start / 1000) * 1000,
    end: Math.ceil(end / 1000) * 1000,
  };
}
export function defaultQuery(meta: Metadata): Query {
  return {
    ...secondRange(meta.start, meta.end),
    keyword: "",
    rule: "",
    state: "",
    filters: [],
    page: 1,
    page_size: 100,
  };
}
export function diffRules(before: Rule[], after: Rule[]) {
  const old = new Map(before.map((r) => [r.id, r]));
  const next = new Map(after.map((r) => [r.id, r]));
  return [...new Set([...old.keys(), ...next.keys()])].flatMap((id) => {
    const a = old.get(id),
      b = next.get(id);
    const changes = ruleKeys
      .filter((key) => a?.[key] !== b?.[key])
      .map((key) => ({ key, before: a?.[key], after: b?.[key] }));
    return changes.length
      ? [{ id, kind: !a ? "新增" : !b ? "删除" : "修改", changes }]
      : [];
  });
}
export function newRule(): Rule {
  return {
    id: `draft-${[...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(16).padStart(8, "0")).join("")}`,
    name: "新规则",
    content: "",
    level: 0,
    mutex: false,
    start: 0,
    end: 0,
    duration: 0,
    times: 0,
  };
}

export const ruleStateLabels = {
  unmatched: "未匹配所选规则",
  pending: "所选规则未达阈值",
  hit: "所选规则达到阈值",
};
