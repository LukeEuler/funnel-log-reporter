import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Database,
  FileEdit,
  Filter as FilterIcon,
  History,
  ListFilter,
  Menu,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { ApiError, request } from "./api";
import {
  Badge,
  Button,
  CountsView,
  Empty,
  JsonBlock,
  Modal,
  cn,
} from "./components";
import { Chart } from "./Chart";
import { RuleEditor } from "./RuleEditor";
import {
  dateLabel,
  defaultQuery,
  display,
  field,
  labels,
  localInput,
} from "./lib";
import type { Filter, LogState, Metadata, Query, Result, Row } from "./types";

function Highlight({ text, keyword }: { text: string; keyword: string }) {
  const index = keyword
    ? text.toLowerCase().indexOf(keyword.toLowerCase())
    : -1;
  return index < 0 ? (
    text
  ) : (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + keyword.length)}</mark>
      {text.slice(index + keyword.length)}
    </>
  );
}
function Stat({
  label,
  count,
  state,
  icon,
}: {
  label: string;
  count: number | undefined;
  state?: LogState;
  icon?: ReactNode;
}) {
  return (
    <div className={cn("stat-card", state && `stat-${state}`)}>
      <div className="stat-top">
        <span>{label}</span>
        {icon ?? <span className={`status-dot ${state}`} />}
      </div>
      <strong>{count === undefined ? "—" : count.toLocaleString()}</strong>
      <small>{state ? "筛选后的日志记录" : "当前查询完整窗口"}</small>
    </div>
  );
}
export function App() {
  const [meta, setMeta] = useState<Metadata | null>(null),
    [query, setQuery] = useState<Query | null>(null);
  const [result, setResult] = useState<Result | null>(null),
    [submitted, setSubmitted] = useState<Query | null>(null);
  const [columns, setColumns] = useState<string[]>([]),
    [fieldNames, setFieldNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false),
    [notice, setNotice] = useState("正在连接数据源…"),
    [error, setError] = useState(false);
  const [editor, setEditor] = useState<{
    open: boolean;
    tab: "draft" | "history";
  }>({ open: false, tab: "draft" });
  const [detail, setDetail] = useState<Row | null>(null),
    [sideTab, setSideTab] = useState<"rules" | "fields">("rules");
  const [collapsed, setCollapsed] = useState(false),
    [mobileMenu, setMobileMenu] = useState(false);
  const [preset, setPreset] = useState("default"),
    [auto, setAuto] = useState(false),
    [fieldSearch, setFieldSearch] = useState("");
  const [filterField, setFilterField] = useState(""),
    [filterOp, setFilterOp] = useState<Filter["op"]>("eq"),
    [filterValue, setFilterValue] = useState("");
  const sequence = useRef(0),
    pending = useRef<AbortController | null>(null),
    loadingRef = useRef(false);
  const queryRef = useRef(query);
  queryRef.current = query;
  const editorRef = useRef(editor.open);
  editorRef.current = editor.open;
  async function load(q: Query, metadata = meta) {
    if (!metadata) return;
    if (
      !Number.isFinite(q.start) ||
      !Number.isFinite(q.end) ||
      q.start >= q.end
    ) {
      setNotice("请选择有效且递增的时间范围");
      setError(true);
      return;
    }
    const seq = ++sequence.current;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setQuery(q);
    setLoading(true);
    loadingRef.current = true;
    setError(false);
    setNotice("正在查询并计算规则…");
    try {
      const data = await request<Result>("/api/query", q, controller.signal);
      if (seq !== sequence.current) return;
      setResult(data);
      setSubmitted(structuredClone(q));
      setMeta({
        ...metadata,
        version: data.version,
        rules: data.rule_definitions,
      });
      setFieldNames((current) =>
        [...new Set([...current, ...Object.keys(data.fields)])].sort(),
      );
      setNotice(
        `查询完成 · ${new Date().toLocaleTimeString("zh-CN", { hour12: false })} · 筛选后 ${data.total.toLocaleString()} 条`,
      );
    } catch (e) {
      if (seq !== sequence.current || controller.signal.aborted) return;
      setError(true);
      setNotice(
        `${(e as Error).message}${result ? " · 以下保留上次查询结果" : ""}`,
      );
      if (
        e instanceof ApiError &&
        (e.status === 400 || e.status === 422) &&
        e.message.includes("规则不存在")
      ) {
        try {
          setMeta(await request<Metadata>("/api/meta"));
        } catch {
          /* Retain last known metadata. */
        }
      }
    } finally {
      if (seq === sequence.current) {
        setLoading(false);
        loadingRef.current = false;
      }
    }
  }
  useEffect(() => {
    let live = true;
    void request<Metadata>("/api/meta")
      .then(async (value) => {
        if (!live) return;
        setMeta(value);
        const q = defaultQuery(value);
        setQuery(q);
        const initial = value.columns?.length
          ? value.columns
          : ["component", "chain", "message"];
        setColumns(initial);
        setFieldNames(initial);
        await load(q, value);
      })
      .catch((e) => {
        if (live) {
          setError(true);
          setNotice((e as Error).message);
        }
      });
    return () => {
      live = false;
      sequence.current++;
      pending.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!auto || !meta) return;
    const timer = window.setInterval(() => {
      if (loadingRef.current || editorRef.current || !queryRef.current) return;
      let q = { ...queryRef.current, page: 1 };
      if (meta.source === "ES" && preset !== "custom") {
        const end = Date.now();
        q = { ...q, start: end - (q.end - q.start), end };
      }
      void load(q, meta);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [auto, meta, preset]);
  function openEditor(tab: "draft" | "history") {
    setEditor({ open: true, tab });
    setMobileMenu(false);
  }
  function update(patch: Partial<Query>, submit = false) {
    if (!query) return;
    const next = { ...query, ...patch, page: 1 };
    setQuery(next);
    if (submit) void load(next);
  }
  function addFilter(name: string, op: Filter["op"], value: string) {
    if (!query || !name.trim()) return;
    const filters = structuredClone(query.filters),
      existing = filters.find((f) => f.field === name && f.op === op);
    if (existing) {
      if (!existing.values.includes(value)) existing.values.push(value);
    } else filters.push({ field: name, op, values: [value] });
    update({ filters }, true);
  }
  function choosePreset(value: string) {
    setPreset(value);
    if (!query || !meta || value === "custom") return;
    const end = meta.source === "Mock" ? meta.end : Date.now();
    const start =
      value === "default"
        ? meta.source === "Mock"
          ? meta.start
          : end - (meta.end - meta.start)
        : end - Number(value) * 1000;
    update({ start, end }, true);
  }
  const pages = Math.max(
    1,
    Math.ceil((result?.total ?? 0) / (result?.page_size ?? 25)),
  );
  const activeRules = result?.rule_definitions ?? meta?.rules ?? [];
  return (
    <div
      className={cn(
        "app-shell",
        collapsed && "sidebar-collapsed",
        mobileMenu && "mobile-menu-open",
      )}
    >
      {mobileMenu && (
        <button
          className="nav-scrim"
          aria-label="关闭导航"
          onClick={() => setMobileMenu(false)}
        />
      )}
      <aside className="app-sidebar">
        <div className="brand">
          <div className="brand-icon">
            <ListFilter size={21} strokeWidth={2} />
          </div>
          <div className="brand-name">
            <strong>Funnel</strong>
            <small>规则与告警工作台</small>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="sidebar-toggle"
            aria-label={collapsed ? "展开导航" : "收起导航"}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </Button>
        </div>
        <nav className="app-nav" aria-label="主导航">
          <div className="nav-label">WORKSPACE</div>
          <Button
            className="nav-item nav-active"
            onClick={() => {
              setMobileMenu(false);
              document
                .getElementById("workspace")
                ?.scrollIntoView({ block: "start" });
            }}
          >
            <Activity size={18} />
            <span>规则与日志</span>
            <span className="nav-count">{meta?.rules.length ?? "—"}</span>
          </Button>
          <Button
            className="nav-item"
            disabled={!meta}
            onClick={() => openEditor("draft")}
          >
            <FileEdit size={18} />
            <span>规则草稿</span>
          </Button>
          <Button
            className="nav-item"
            disabled={!meta}
            onClick={() => openEditor("history")}
          >
            <History size={18} />
            <span>版本历史</span>
          </Button>
        </nav>
        <div className="sidebar-bottom">
          <div className="source-card">
            <Database size={16} />
            <div>
              <strong>{meta ? `${meta.source} 数据源` : "连接中"}</strong>
              <small>{meta?.time_field ?? "等待元信息"}</small>
            </div>
            <span className={cn("connection-dot", !meta && "offline")} />
          </div>
          <div className="sidebar-caption">
            <ShieldCheck size={13} />
            <span>
              {meta?.rules_write_enable ? "正式应用已启用" : "只读预览模式"}
            </span>
          </div>
        </div>
      </aside>
      <div className="app-content">
        <header className="topbar">
          <div className="breadcrumbs">
            <Button
              variant="ghost"
              size="icon"
              className="mobile-nav-toggle"
              aria-label="打开导航"
              onClick={() => setMobileMenu(!mobileMenu)}
            >
              <Menu size={19} />
            </Button>
            <span>工作台</span>
            <ChevronRight size={12} />
            <strong>规则与日志</strong>
          </div>
          <div className="topbar-status">
            <span className="tag">
              <Database size={12} />
              {meta?.source ?? "连接中"}
            </span>
            <span
              className={cn("tag", meta?.rules_write_enable && "tag-success")}
            >
              {meta?.rules_write_enable ? "规则应用已启用" : "只读工作台"}
            </span>
          </div>
        </header>
        <main id="workspace">
          <div className="page-heading">
            <div>
              <div className="eyebrow">RULE OBSERVABILITY</div>
              <h1>
                规则与日志<span className="title-period">.</span>
              </h1>
              <p>检查匹配结果，验证每一次规则调整。</p>
            </div>
            <div className="heading-actions">
              <Button disabled={!meta} onClick={() => openEditor("history")}>
                <History size={16} />
                版本历史
              </Button>
              <Button
                variant="primary"
                disabled={!meta}
                onClick={() => openEditor("draft")}
              >
                <FileEdit size={16} />
                编辑规则草稿
              </Button>
            </div>
          </div>
          <section className="stats-grid" aria-label="本次查询统计">
            <Stat
              label="完整计算日志"
              count={result?.computed}
              icon={<Database size={16} />}
            />
            <Stat label="达到阈值" count={result?.counts.hit} state="hit" />
            <Stat
              label="匹配 · 未达阈值"
              count={result?.counts.pending}
              state="pending"
            />
            <Stat
              label="不匹配"
              count={result?.counts.unmatched}
              state="unmatched"
            />
          </section>
          <section className="panel query-panel">
            <div className="panel-heading">
              <h2>
                <SlidersHorizontal size={16} />
                查询条件
              </h2>
              <label className="check-label auto-refresh">
                <input
                  type="checkbox"
                  checked={auto}
                  onChange={(e) => setAuto(e.target.checked)}
                />
                每 30 秒刷新
              </label>
            </div>
            {query && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void load({ ...query, page: 1 });
                }}
              >
                <div className="search-row">
                  <label className="search-input">
                    <Search size={17} />
                    <input
                      aria-label="搜索日志内容"
                      placeholder="搜索日志内容…"
                      value={query.keyword}
                      onChange={(e) => update({ keyword: e.target.value })}
                    />
                    <kbd>↵</kbd>
                  </label>
                  <select
                    aria-label="快捷时间范围"
                    value={preset}
                    onChange={(e) => choosePreset(e.target.value)}
                  >
                    <option value="default">默认时间范围</option>
                    <option value="900">过去 15 分钟</option>
                    <option value="3600">过去 1 小时</option>
                    <option value="86400">过去 24 小时</option>
                    <option value="custom">自定义时间</option>
                  </select>
                  <Button type="submit" variant="primary" disabled={loading}>
                    <RefreshCw
                      size={15}
                      className={loading ? "spinning" : ""}
                    />
                    {loading ? "计算中…" : "刷新查询"}
                  </Button>
                </div>
                <div className="filter-row">
                  <label>
                    起始
                    <input
                      aria-label="起始时间"
                      type="datetime-local"
                      step="0.001"
                      value={
                        Number.isFinite(query.start)
                          ? localInput(query.start)
                          : ""
                      }
                      required
                      onChange={(e) => {
                        setPreset("custom");
                        update({ start: new Date(e.target.value).getTime() });
                      }}
                    />
                  </label>
                  <label>
                    结束
                    <input
                      aria-label="结束时间"
                      type="datetime-local"
                      step="0.001"
                      value={
                        Number.isFinite(query.end) ? localInput(query.end) : ""
                      }
                      required
                      onChange={(e) => {
                        setPreset("custom");
                        update({ end: new Date(e.target.value).getTime() });
                      }}
                    />
                  </label>
                  <select
                    aria-label="规则筛选"
                    value={query.rule}
                    onChange={(e) => update({ rule: e.target.value }, true)}
                  >
                    <option value="">全部规则</option>
                    {meta?.rules.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name || r.id}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="状态筛选"
                    value={query.state}
                    onChange={(e) =>
                      update({ state: e.target.value as Query["state"] }, true)
                    }
                  >
                    <option value="">全部状态</option>
                    {Object.entries(labels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    size="small"
                    onClick={() =>
                      update(
                        { keyword: "", rule: "", state: "", filters: [] },
                        true,
                      )
                    }
                  >
                    清空筛选
                  </Button>
                </div>
              </form>
            )}
            {!!query?.filters.length && (
              <div className="filter-chips">
                {query.filters.map((f, i) => (
                  <button
                    className="filter-chip"
                    key={`${f.field}-${f.op}`}
                    onClick={() =>
                      update(
                        { filters: query.filters.filter((_, n) => n !== i) },
                        true,
                      )
                    }
                  >
                    {f.field} {{ eq: "=", ne: "≠", contains: "包含" }[f.op]}{" "}
                    {f.values.join(" 或 ")}
                    <X size={12} />
                  </button>
                ))}
              </div>
            )}
            <div className="query-foot">
              <span className="caption">
                {Intl.DateTimeFormat().resolvedOptions().timeZone} ·
                时间范围左开右闭
              </span>
              <span
                className={cn("query-status", error && "text-danger")}
                role="status"
              >
                {loading && <span className="loading-dot" />}
                {notice}
              </span>
            </div>
          </section>
          <div className="workspace-grid">
            <aside className="panel context-panel">
              <div
                className="context-tabs"
                role="tablist"
                aria-label="上下文面板"
              >
                <button
                  role="tab"
                  id="rules-tab"
                  aria-controls="rules-context"
                  aria-selected={sideTab === "rules"}
                  onClick={() => setSideTab("rules")}
                  className={cn(sideTab === "rules" && "active")}
                >
                  <ShieldCheck size={15} />
                  规则<span>{activeRules.length}</span>
                </button>
                <button
                  role="tab"
                  id="fields-tab"
                  aria-controls="fields-context"
                  aria-selected={sideTab === "fields"}
                  onClick={() => setSideTab("fields")}
                  className={cn(sideTab === "fields" && "active")}
                >
                  <Columns3 size={15} />
                  字段
                </button>
              </div>
              {sideTab === "rules" ? (
                <section
                  role="tabpanel"
                  id="rules-context"
                  aria-labelledby="rules-tab"
                >
                  <p className="caption">点击规则，联动日志与着色。</p>
                  <div className="rule-cards">
                    {activeRules.map((r) => (
                      <button
                        key={r.id}
                        className={cn(
                          "rule-card",
                          query?.rule === r.id && "selected",
                        )}
                        onClick={() =>
                          update(
                            { rule: query?.rule === r.id ? "" : r.id },
                            true,
                          )
                        }
                      >
                        <div className="rule-card-title">
                          <span className="rule-glyph">
                            <ShieldCheck size={14} />
                          </span>
                          <strong>{r.name || r.id}</strong>
                          {r.mutex && <span className="tag">互斥</span>}
                        </div>
                        <small className="mono">
                          {r.id} · 等级 {r.level}
                        </small>
                        <code className="rule-expression">{r.content}</code>
                        <p className="rule-threshold">
                          {Math.max(r.duration, 1)} 秒内 <b>&gt; {r.times}</b>{" "}
                          次
                        </p>
                        {(r.start > 0 || r.end > 0) && (
                          <small>
                            生效（秒）{r.start || "不限"} — {r.end || "不限"}
                          </small>
                        )}
                        {result?.rules[r.id] && (
                          <div className="rule-card-counts">
                            <span className="pending">
                              未达 <b>{result.rules[r.id].pending}</b>
                            </span>
                            <span className="hit">
                              达到 <b>{result.rules[r.id].hit}</b>
                            </span>
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                  {!activeRules.length && <Empty title="暂无规则" />}
                </section>
              ) : (
                <section
                  role="tabpanel"
                  id="fields-context"
                  aria-labelledby="fields-tab"
                >
                  <label className="side-search">
                    <Search size={14} />
                    <input
                      placeholder="搜索字段…"
                      aria-label="搜索字段"
                      value={fieldSearch}
                      onChange={(e) => setFieldSearch(e.target.value)}
                    />
                  </label>
                  <p className="caption">勾选字段以添加到日志表格。</p>
                  <div className="field-list">
                    {fieldNames
                      .filter((name) =>
                        name.toLowerCase().includes(fieldSearch.toLowerCase()),
                      )
                      .map((name) => (
                        <div className="field-item" key={name}>
                          <label className="check-label">
                            <input
                              type="checkbox"
                              checked={columns.includes(name)}
                              onChange={(e) =>
                                setColumns(
                                  e.target.checked
                                    ? [...columns, name]
                                    : columns.filter((n) => n !== name),
                                )
                              }
                            />
                            <code>{name}</code>
                          </label>
                          <div className="field-values">
                            {result?.fields[name]?.slice(0, 3).map((v) => (
                              <button
                                key={v.value}
                                title={`筛选 ${name} = ${v.value}`}
                                onClick={() => addFilter(name, "eq", v.value)}
                              >
                                <span>{v.value || "空值"}</span>
                                <b>{v.count}</b>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>
                  <form
                    className="field-filter-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      addFilter(filterField.trim(), filterOp, filterValue);
                      setFilterValue("");
                    }}
                  >
                    <h4>
                      <FilterIcon size={13} />
                      添加字段筛选
                    </h4>
                    <input
                      aria-label="筛选字段名"
                      placeholder="字段名"
                      required
                      list="field-names"
                      value={filterField}
                      onChange={(e) => setFilterField(e.target.value)}
                    />
                    <datalist id="field-names">
                      {fieldNames.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                    <select
                      aria-label="筛选运算"
                      value={filterOp}
                      onChange={(e) =>
                        setFilterOp(e.target.value as Filter["op"])
                      }
                    >
                      <option value="eq">等于</option>
                      <option value="ne">不等于</option>
                      <option value="contains">包含</option>
                    </select>
                    <input
                      aria-label="筛选字段值"
                      placeholder="字段值"
                      required
                      value={filterValue}
                      onChange={(e) => setFilterValue(e.target.value)}
                    />
                    <Button type="submit">
                      <Plus size={14} />
                      添加筛选
                    </Button>
                  </form>
                </section>
              )}
              <div className="context-foot">
                规则计数覆盖筛选后全部日志，
                <br />
                不代表滚动阈值窗口计数。
              </div>
            </aside>
            <div className="results-stack">
              <section className="panel chart-panel">
                <div className="panel-heading">
                  <div>
                    <h2>日志时间分布</h2>
                    <p className="caption">
                      {submitted
                        ? `${dateLabel(submitted.start)} — ${dateLabel(submitted.end)}`
                        : "等待查询结果"}
                    </p>
                  </div>
                  <div className="legend">
                    {(["unmatched", "pending", "hit"] as const).map((s) => (
                      <span key={s}>
                        <i className={`status-dot ${s}`} />
                        {labels[s]}
                      </span>
                    ))}
                  </div>
                </div>
                <Chart
                  buckets={result?.buckets ?? []}
                  onSelect={(start, end) => {
                    setPreset("custom");
                    update({ start, end }, true);
                  }}
                />
                <div className="chart-foot">
                  <span>
                    时间字段 <code>{meta?.time_field ?? "—"}</code>
                  </span>
                  <span>
                    点击柱子缩小范围
                    <ArrowRight size={11} />
                  </span>
                </div>
              </section>
              <section
                className={cn("panel table-panel", loading && "table-loading")}
              >
                <div className="panel-heading">
                  <h2>
                    日志记录
                    <span className="count-label">
                      {result?.total.toLocaleString() ?? "—"}
                    </span>
                  </h2>
                  <span className="caption">
                    {result
                      ? `完整计算 ${result.computed} 条 · 筛选后 ${result.total} 条`
                      : ""}
                  </span>
                </div>
                {result && <CountsView counts={result.counts} />}
                <div className="table-scroll log-table">
                  <table>
                    <thead>
                      <tr>
                        <th>
                          时间
                          <ArrowDown size={11} />
                        </th>
                        <th>状态</th>
                        <th>规则</th>
                        {columns.map((c) => (
                          <th key={c}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result?.rows.map((row, i) => (
                        <tr
                          key={`${row.time}-${i}`}
                          className={`log-row ${row.state}`}
                          tabIndex={0}
                          aria-label={`${dateLabel(row.time)} ${labels[row.state]}，展开日志详情`}
                          onClick={() => setDetail(row)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") setDetail(row);
                          }}
                        >
                          <td>
                            <ChevronRight size={12} />
                            <span className="mono">{dateLabel(row.time)}</span>
                          </td>
                          <td>
                            <Badge state={row.state} />
                          </td>
                          <td>
                            <div className="row-rules">
                              {Object.entries(row.rules).map(([id, s]) => (
                                <Badge key={id} state={s}>
                                  {activeRules.find((r) => r.id === id)?.name ||
                                    id}
                                </Badge>
                              ))}
                              {!Object.keys(row.rules).length && (
                                <span className="muted">—</span>
                              )}
                            </div>
                          </td>
                          {columns.map((c) => (
                            <td key={c} title={display(field(row.data, c))}>
                              <Highlight
                                text={display(field(row.data, c))}
                                keyword={submitted?.keyword ?? ""}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!result?.rows.length && !loading && (
                  <Empty
                    title={error ? "暂未取得查询结果" : "没有符合条件的日志"}
                  >
                    试着调整时间范围或清空筛选条件。
                  </Empty>
                )}
                <div className="pagination">
                  <label className="page-size">
                    每页
                    <select
                      aria-label="每页条数"
                      value={query?.page_size ?? 25}
                      onChange={(e) =>
                        update({ page_size: Number(e.target.value) }, true)
                      }
                    >
                      {[25, 50, 100, 200].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                    条
                  </label>
                  <span>
                    第 {result?.page ?? 1} / {pages} 页
                  </span>
                  <div>
                    <Button
                      size="small"
                      aria-label="上一页"
                      disabled={loading || !result || result.page <= 1}
                      onClick={() => {
                        if (query && result)
                          void load({ ...query, page: result.page - 1 });
                      }}
                    >
                      <ChevronLeft size={14} />
                    </Button>
                    <Button
                      size="small"
                      aria-label="下一页"
                      disabled={loading || !result || result.page >= pages}
                      onClick={() => {
                        if (query && result)
                          void load({ ...query, page: result.page + 1 });
                      }}
                    >
                      <ChevronRight size={14} />
                    </Button>
                  </div>
                </div>
              </section>
              <p className="method-note">
                <ShieldCheck size={13} />
                先对完整查询范围计算，再筛选展示。颜色用于规则效果验证，不代表实际通知结果。
              </p>
            </div>
          </div>
        </main>
        <footer className="app-footer">
          <span>
            FUNNEL <span className="muted">/ 规则与告警</span>
          </span>
          <span className="mono">
            {meta ? `version ${meta.version.slice(0, 12)}` : "connecting"}
          </span>
        </footer>
      </div>
      {meta && query && (
        <RuleEditor
          meta={meta}
          query={query}
          open={editor.open}
          initialTab={editor.tab}
          onClose={() => setEditor((e) => ({ ...e, open: false }))}
          onMeta={setMeta}
          onCommitted={async (latest) => {
            const q = queryRef.current;
            if (q)
              await load(
                {
                  ...q,
                  rule: latest.rules.some((r) => r.id === q.rule) ? q.rule : "",
                  page: 1,
                },
                latest,
              );
          }}
        />
      )}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title="日志详情"
        eyebrow="EVENT DETAIL"
      >
        {detail && (
          <>
            <div className="detail-section-heading">
              <Badge state={detail.state} />
              <span className="mono muted">{dateLabel(detail.time)}</span>
            </div>
            <p className="caption">
              引擎告警资格：{detail.alert_eligible ? "是" : "否"}
              ，不代表已发送通知。
            </p>
            <div className="detail-badges">
              {activeRules.map((r) => (
                <Badge key={r.id} state={detail.rules[r.id] ?? "unmatched"}>
                  {r.name || r.id}：{labels[detail.rules[r.id] ?? "unmatched"]}
                </Badge>
              ))}
            </div>
            <JsonBlock value={detail.data} />
            <div className="detail-fields">
              {Object.entries(detail.data)
                .filter(
                  ([, value]) => value === null || typeof value !== "object",
                )
                .map(([key, value]) => (
                  <Button
                    key={key}
                    size="small"
                    onClick={() => {
                      setDetail(null);
                      addFilter(key, "eq", value === null ? "" : String(value));
                    }}
                  >
                    <Plus size={12} />
                    {key}: {display(value)}
                  </Button>
                ))}
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
