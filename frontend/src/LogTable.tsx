import { Fragment, useEffect, useId, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Columns3,
  ListChecks,
  ZoomIn,
  ZoomOut,
  X,
} from "lucide-react";
import { Badge, Button, JsonBlock } from "./components";
import { dateLabel, display, field } from "./lib";
import type { Filter, Row, Rule } from "./types";

function matchedRules(row: Row) {
  return Object.entries(row.rules)
    .filter(([, state]) => state === "hit" || state === "pending")
    .sort(([a, stateA], [b, stateB]) =>
      stateA === stateB ? a.localeCompare(b) : stateA === "hit" ? -1 : 1,
    );
}

function ruleName(rule: Rule | undefined) {
  return rule ? rule.name.trim() || "未命名规则" : "规则定义不可用";
}

function MatchRuleRow({
  rule,
  state,
  index,
}: {
  rule: Rule | undefined;
  state: Row["state"];
  index: number;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const name = ruleName(rule);
  const time = (seconds: number) =>
    seconds === 0
      ? "不限"
      : new Date(seconds * 1000).toLocaleString("zh-CN", { hour12: false });
  return (
    <>
      <tr>
        <td>
          <button
            type="button"
            className="rule-detail-toggle"
            aria-label={`${open ? "收起" : "展开"}规则详情 ${name}（${index + 1}）`}
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>
              {rule?.number ? `#${rule.number} · ` : ""}
              {name}
            </span>
          </button>
        </td>
        <td>
          <Badge state={state}>
            {state === "hit" ? "达到阈值" : "匹配，未达阈值"}
          </Badge>
        </td>
      </tr>
      {open && (
        <tr className="rule-config-row">
          <td colSpan={2}>
            <section
              id={contentId}
              className="rule-configuration"
              aria-label={`${name}的规则详情`}
            >
              {rule ? (
                <dl>
                  <div className="rule-expression-detail">
                    <dt>条件表达式</dt>
                    <dd>
                      <pre>{rule.content}</pre>
                    </dd>
                  </div>
                  <div>
                    <dt>阈值条件</dt>
                    <dd>
                      {Math.max(rule.duration, 1)} 秒内超过 {rule.times} 次
                      {rule.duration === 0 && (
                        <small>配置窗口为 0，按 1 秒计算。</small>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>生效时间</dt>
                    <dd>
                      <span>开始：{time(rule.start)}</span>
                      <span>结束：{time(rule.end)}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>等级</dt>
                    <dd>{rule.level}</dd>
                  </div>
                  <div>
                    <dt>互斥设置</dt>
                    <dd>{rule.mutex ? "启用" : "未启用"}</dd>
                  </div>
                </dl>
              ) : (
                <p className="caption">
                  该匹配结果的规则定义不可用，无法展示配置详情。计算状态仍以引擎返回结果为准。
                </p>
              )}
            </section>
          </td>
        </tr>
      )}
    </>
  );
}

function RuleMatches({ row, rules }: { row: Row; rules: Rule[] }) {
  const matches = matchedRules(row);
  return (
    <section className="rule-match-details" aria-label="逐规则匹配结果">
      <p className="caption">
        匹配 {matches.length} 条规则 ·
        每条规则的状态独立计算，不受主表汇总状态或规则筛选影响。
      </p>
      {matches.length ? (
        <table className="rule-match-table" aria-label="匹配规则列表">
          <thead>
            <tr>
              <th>规则名称</th>
              <th>计算状态</th>
            </tr>
          </thead>
          <tbody>
            {matches.map(([id, state], index) => (
              <MatchRuleRow
                key={id}
                rule={rules.find((rule) => rule.id === id)}
                state={state}
                index={index}
              />
            ))}
          </tbody>
        </table>
      ) : (
        <p className="rule-match-empty">
          当前日志未匹配任何规则，按默认逻辑报警。
        </p>
      )}
      <p className="caption rule-match-note">
        仅展示引擎返回的匹配结果。未列出的规则可能未匹配、不在生效时间内，或被互斥规则跳过，当前结果无法区分原因。
      </p>
    </section>
  );
}

// Keep arrays and empty objects readable as a single value; expose object leaves
// using the same dotted paths as the table's field lookup.
export function documentFields(data: Record<string, unknown>): string[] {
  const names = new Set<string>();
  function visit(value: unknown, path: string, depth: number) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length &&
      depth < 32
    ) {
      for (const [key, child] of Object.entries(value))
        visit(child, path ? `${path}.${key}` : key, depth + 1);
    } else if (path) names.add(path);
  }
  visit(data, "", 0);
  return [...names].sort();
}

function ValueFilterActions({
  name,
  value,
  filter,
}: {
  name: string;
  value: unknown;
  filter: (name: string, value: string, op?: Filter["op"]) => void;
}) {
  const disabled =
    value === null || value === undefined || typeof value === "object";
  return (
    <>
      <Button
        size="icon"
        variant="ghost"
        title="筛选此值"
        aria-label={`筛选字段 ${name}`}
        disabled={disabled}
        onClick={() => filter(name, String(value), "eq")}
      >
        <ZoomIn size={13} />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        title="排除此值"
        aria-label={`排除字段值 ${name}`}
        disabled={disabled}
        onClick={() => filter(name, String(value), "ne")}
      >
        <ZoomOut size={13} />
      </Button>
    </>
  );
}

function DocumentDetails({
  row,
  rules,
  columns,
  toggleColumn,
  filter,
}: {
  row: Row;
  rules: Rule[];
  columns: string[];
  toggleColumn: (name: string) => void;
  filter: (name: string, value: string, op?: Filter["op"]) => void;
}) {
  const [view, setView] = useState<"table" | "json" | "rules">("table"),
    [search, setSearch] = useState("");
  const id = useId();
  return (
    <section className="document-details" aria-label="日志详情">
      <div className="document-toolbar">
        <div className="segmented" role="tablist" aria-label="日志详情格式">
          {(["table", "json", "rules"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              id={`${id}-${value}`}
              aria-controls={`${id}-content`}
              aria-selected={view === value}
              onClick={() => setView(value)}
              className={view === value ? "active" : ""}
            >
              {value === "table" ? (
                "表格"
              ) : value === "json" ? (
                "JSON"
              ) : (
                <>
                  规则匹配{" "}
                  <span className="count-label">
                    {matchedRules(row).length}
                  </span>
                </>
              )}
            </button>
          ))}
        </div>
        <span className="caption">
          引擎告警资格：{row.alert_eligible ? "是" : "否"}，不代表已发送通知。
        </span>
      </div>
      <div
        id={`${id}-content`}
        role="tabpanel"
        aria-labelledby={`${id}-${view}`}
      >
        {view === "json" ? (
          <JsonBlock value={row.data} />
        ) : view === "rules" ? (
          <RuleMatches row={row} rules={rules} />
        ) : (
          <>
            <input
              className="document-search"
              aria-label="搜索详情字段"
              placeholder="搜索字段名或值…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <table className="document-fields">
              <caption className="sr-only">日志字段和值</caption>
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">操作</span>
                  </th>
                  <th>字段</th>
                  <th>值</th>
                </tr>
              </thead>
              <tbody>
                {documentFields(row.data)
                  .filter((name) =>
                    `${name} ${display(field(row.data, name))}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((name) => {
                    const value = field(row.data, name),
                      selected = columns.includes(name);
                    return (
                      <tr key={name}>
                        <td>
                          <div className="field-actions">
                            <ValueFilterActions
                              name={name}
                              value={value}
                              filter={filter}
                            />
                            <Button
                              size="icon"
                              variant="ghost"
                              title={selected ? "移除展示列" : "添加展示列"}
                              aria-label={`${selected ? "移除展示列" : "添加展示列"} ${name}`}
                              aria-pressed={selected}
                              onClick={() => toggleColumn(name)}
                            >
                              <Columns3 size={13} />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              title="筛选字段存在"
                              aria-label={`筛选字段存在 ${name}`}
                              onClick={() => filter(name, "", "exists")}
                            >
                              <ListChecks size={13} />
                            </Button>
                          </div>
                        </td>
                        <th scope="row">
                          <code>{name}</code>
                        </th>
                        <td>
                          <pre>{display(value)}</pre>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </>
        )}
      </div>
    </section>
  );
}

export function LogTable({
  selectedRule,
  selectedRules = selectedRule ? [selectedRule] : [],
  rows,
  columns,
  setColumns,
  availableFields,
  rules,
  keyword,
  onFilter,
}: {
  selectedRule?: string;
  selectedRules?: string[];
  rows: Row[];
  columns: string[];
  setColumns: (columns: string[]) => void;
  availableFields: string[];
  rules: Rule[];
  keyword: string;
  onFilter: (name: string, value: string, op?: Filter["op"]) => void;
}) {
  const [expanded, setExpanded] = useState<number[]>([]),
    [search, setSearch] = useState("");
  const id = useId();
  useEffect(() => {
    setExpanded([]);
  }, [rows]);
  const fields = [...new Set([...availableFields, ...columns])].sort();
  const rulesById = new Map(rules.map((rule) => [rule.id, rule]));
  function toggleColumn(name: string) {
    setColumns(
      columns.includes(name)
        ? columns.filter((value) => value !== name)
        : [...columns, name],
    );
  }
  function move(index: number, direction: number) {
    const target = index + direction;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    setColumns(next);
  }
  return (
    <>
      <details className="column-settings">
        <summary>
          <Columns3 size={14} />
          展示列 <span className="count-label">{columns.length}</span>
          <span className="caption">固定列：时间 / 规则</span>
        </summary>
        <div className="column-options">
          <input
            aria-label="搜索可展示字段"
            placeholder="搜索可展示字段…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="column-options-list">
            {fields
              .filter((name) =>
                name.toLowerCase().includes(search.toLowerCase()),
              )
              .map((name) => (
                <label className="check-label" key={name}>
                  <input
                    type="checkbox"
                    aria-label={`展示列 ${name}`}
                    checked={columns.includes(name)}
                    onChange={() => toggleColumn(name)}
                  />
                  <code>{name}</code>
                </label>
              ))}
            {!fields.length && (
              <p className="caption">
                当前没有可选字段，查询日志后可在此设置。
              </p>
            )}
          </div>
          <Button
            size="small"
            variant="ghost"
            disabled={!columns.length}
            onClick={() => setColumns([])}
          >
            清空自定义列
          </Button>
        </div>
      </details>
      <div className="table-scroll log-table">
        <table aria-label="日志记录表">
          <thead>
            <tr>
              <th>
                时间
                <ArrowDown size={11} />
              </th>
              <th>规则</th>
              {columns.map((name, index) => (
                <th key={name}>
                  <div className="column-heading">
                    <code>{name}</code>
                    <div className="column-actions">
                      {index > 0 && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="向左移动列"
                          aria-label={`左移列 ${name}`}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowLeft size={11} />
                        </Button>
                      )}
                      {index < columns.length - 1 && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="向右移动列"
                          aria-label={`右移列 ${name}`}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowRight size={11} />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        title="移除此展示列"
                        aria-label={`删除列 ${name}`}
                        onClick={() => toggleColumn(name)}
                      >
                        <X size={11} />
                      </Button>
                    </div>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const matches = matchedRules(row).sort(
                ([a], [b]) =>
                  (rulesById.get(a)?.number ?? Infinity) -
                    (rulesById.get(b)?.number ?? Infinity) ||
                  a.localeCompare(b),
              );
              const open = expanded.includes(index),
                contentId = `${id}-row-${index}`;
              return (
                <Fragment key={`${row.time}-${index}`}>
                  <tr
                    className={`log-row ${matches.some(([, state]) => state === "hit") ? "hit" : matches.length ? "pending" : "unmatched"}`}
                  >
                    <td>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="expand-log"
                        aria-label={`${open ? "收起" : "展开"}日志详情 ${index + 1}`}
                        aria-expanded={open}
                        aria-controls={contentId}
                        onClick={() =>
                          setExpanded((current) =>
                            open
                              ? current.filter((value) => value !== index)
                              : [...current, index],
                          )
                        }
                      >
                        {open ? (
                          <ChevronDown size={13} />
                        ) : (
                          <ChevronRight size={13} />
                        )}
                      </Button>
                      <span className="mono">{dateLabel(row.time)}</span>
                    </td>
                    <td>
                      <div className="row-rule-summary">
                        {matches.length ? (
                          <>
                            <span className="rule-match-count">
                              匹配 {matches.length} 条：
                            </span>
                            {matches.map(([ruleId, state]) => {
                              const definition = rulesById.get(ruleId);
                              const description = `规则 ${definition?.number ?? "?"}：${ruleName(definition)} · ${state === "hit" ? "达到阈值" : "未达阈值"}`;
                              return (
                                <span
                                  key={ruleId}
                                  className={`rule-number-badge ${state}`}
                                  tabIndex={0}
                                  aria-label={description}
                                  title={`${description}${definition ? `\n${definition.content}` : ""}`}
                                >
                                  {definition?.number ?? "?"}
                                </span>
                              );
                            })}
                          </>
                        ) : (
                          <span className="unmatched">未匹配规则</span>
                        )}
                      </div>
                      {selectedRules.length > 0 &&
                        matches.length > 0 &&
                        !selectedRules.some((id) => row.rules[id]) && (
                          <small className="caption">未匹配所选规则</small>
                        )}
                    </td>
                    {columns.map((name) => {
                      const value = field(row.data, name),
                        text = display(value),
                        match = keyword
                          ? text.toLowerCase().indexOf(keyword.toLowerCase())
                          : -1;
                      return (
                        <td key={name} className="log-value-cell">
                          <span className="log-value" title={text}>
                            {match < 0 ? (
                              text
                            ) : (
                              <>
                                {text.slice(0, match)}
                                <mark>
                                  {text.slice(match, match + keyword.length)}
                                </mark>
                                {text.slice(match + keyword.length)}
                              </>
                            )}
                          </span>
                          <span className="value-actions">
                            <ValueFilterActions
                              name={name}
                              value={value}
                              filter={onFilter}
                            />
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                  {open && (
                    <tr className="document-row" id={contentId}>
                      <td colSpan={2 + columns.length}>
                        <DocumentDetails
                          row={row}
                          rules={rules}
                          columns={columns}
                          toggleColumn={toggleColumn}
                          filter={onFilter}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
