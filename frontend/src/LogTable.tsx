import { Fragment, useEffect, useId, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Columns3,
  Minus,
  Plus,
  X,
} from "lucide-react";
import { Badge, Button, JsonBlock } from "./components";
import { dateLabel, display, field } from "./lib";
import type { Row, Rule } from "./types";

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

function DocumentDetails({
  row,
  columns,
  toggleColumn,
  filter,
}: {
  row: Row;
  columns: string[];
  toggleColumn: (name: string) => void;
  filter: (name: string, value: string) => void;
}) {
  const [view, setView] = useState<"table" | "json">("table"),
    [search, setSearch] = useState("");
  const id = useId();
  return (
    <section className="document-details" aria-label="日志详情">
      <div className="document-toolbar">
        <div className="segmented" role="tablist" aria-label="日志详情格式">
          {(["table", "json"] as const).map((value) => (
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
              {value === "table" ? "表格" : "JSON"}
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
                  <th>字段</th>
                  <th>值</th>
                  <th>操作</th>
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
                        <th scope="row">
                          <code>{name}</code>
                        </th>
                        <td>
                          <pre>{display(value)}</pre>
                        </td>
                        <td>
                          <div className="field-actions">
                            <Button
                              size="small"
                              variant={selected ? "ghost" : "default"}
                              aria-label={`${selected ? "移除展示列" : "添加展示列"} ${name}`}
                              onClick={() => toggleColumn(name)}
                            >
                              {selected ? (
                                <Minus size={12} />
                              ) : (
                                <Plus size={12} />
                              )}{" "}
                              {selected ? "移除列" : "添加列"}
                            </Button>
                            {(value === null || typeof value !== "object") && (
                              <Button
                                size="small"
                                variant="ghost"
                                aria-label={`筛选字段 ${name}`}
                                onClick={() =>
                                  filter(
                                    name,
                                    value === null ? "" : String(value),
                                  )
                                }
                              >
                                筛选
                              </Button>
                            )}
                          </div>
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
  rows,
  columns,
  setColumns,
  availableFields,
  rules,
  keyword,
  onFilter,
}: {
  rows: Row[];
  columns: string[];
  setColumns: (columns: string[]) => void;
  availableFields: string[];
  rules: Rule[];
  keyword: string;
  onFilter: (name: string, value: string) => void;
}) {
  const [expanded, setExpanded] = useState<number[]>([]),
    [search, setSearch] = useState("");
  const id = useId();
  useEffect(() => {
    setExpanded([]);
  }, [rows]);
  const fields = [...new Set([...availableFields, ...columns])].sort();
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
          <span className="caption">固定列：时间 / 状态 / 规则</span>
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
              <th>状态</th>
              <th>规则</th>
              {columns.map((name, index) => (
                <th key={name}>
                  <div className="column-heading">
                    <code>{name}</code>
                    <div className="column-actions">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="向左移动列"
                        aria-label={`左移列 ${name}`}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowLeft size={11} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="向右移动列"
                        aria-label={`右移列 ${name}`}
                        disabled={index === columns.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowRight size={11} />
                      </Button>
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
              const open = expanded.includes(index),
                contentId = `${id}-row-${index}`;
              return (
                <Fragment key={`${row.time}-${index}`}>
                  <tr className={`log-row ${row.state}`}>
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
                      <Badge state={row.state} />
                    </td>
                    <td>
                      <div className="row-rules">
                        {Object.entries(row.rules).map(([name, state]) => (
                          <Badge key={name} state={state}>
                            {rules.find((rule) => rule.id === name)?.name ||
                              name}
                          </Badge>
                        ))}
                        {!Object.keys(row.rules).length && (
                          <span className="muted">—</span>
                        )}
                      </div>
                    </td>
                    {columns.map((name) => {
                      const text = display(field(row.data, name)),
                        match = keyword
                          ? text.toLowerCase().indexOf(keyword.toLowerCase())
                          : -1;
                      return (
                        <td key={name} title={text}>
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
                        </td>
                      );
                    })}
                  </tr>
                  {open && (
                    <tr className="document-row" id={contentId}>
                      <td colSpan={3 + columns.length}>
                        <DocumentDetails
                          row={row}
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
