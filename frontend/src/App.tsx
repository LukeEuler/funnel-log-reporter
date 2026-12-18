import { useEffect, useRef, useState } from "react";
import {
  Activity,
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
  Pin,
  PinOff,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { ApiError, request } from "./api";
import { Badge, Button, CountsView, Empty, cn } from "./components";
import { LogTable, documentFields } from "./LogTable";
import { Chart } from "./Chart";
import { AlertPreview } from "./AlertPreview";
import { urlColumns, urlQuery, viewSearch } from "./viewUrl";
import { MultiSelect, Select, SelectOption } from "./Select";
import { RuleEditor } from "./RuleEditor";
import {
  dateLabel,
  labels,
  localInput,
  ruleStateLabels,
  secondRange,
} from "./lib";
import type { Filter, Metadata, Query, Result } from "./types";

type Page = "logs" | "draft" | "history";
function currentPage(): Page {
  const hash = window.location.hash.slice(1);
  return hash === "draft" || hash === "history" ? hash : "logs";
}
const pageTitles = {
  logs: "规则与日志",
  draft: "规则草稿",
  history: "版本历史",
};
export function App() {
  const [meta, setMeta] = useState<Metadata | null>(null),
    [query, setQuery] = useState<Query | null>(null);
  const [result, setResult] = useState<Result | null>(null),
    [submitted, setSubmitted] = useState<Query | null>(null);
  const [columns, setColumns] = useState<string[]>(() =>
      urlColumns(window.location.search),
    ),
    [fieldNames, setFieldNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false),
    [notice, setNotice] = useState("正在连接数据源…"),
    [error, setError] = useState(false);
  const [page, setPage] = useState<Page>(currentPage);
  const [editorBusy, setEditorBusy] = useState(false);
  useEffect(() => {
    const onHash = () => setPage(currentPage());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  function navigate(next: Page) {
    setPage(next);
    window.location.hash = next;
    setNavOpen(false);
    window.scrollTo(0, 0);
  }
  const [sideTab, setSideTab] = useState<"rules" | "fields">("rules");
  const [contextCollapsed, setContextCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem("funnel.navigation.pinned") === "true";
    } catch {
      return false;
    }
  });
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 800);
  const docked = pinned && !narrow;
  const modalNav = navOpen && !docked;
  const sidebarRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let wasNarrow = window.innerWidth <= 800;
    const resize = () => {
      const next = window.innerWidth <= 800;
      if (next !== wasNarrow) {
        setNarrow(next);
        setNavOpen(false);
        wasNarrow = next;
      }
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("funnel.navigation.pinned", String(pinned));
    } catch {
      /* Navigation remains usable when storage is unavailable. */
    }
  }, [pinned]);
  useEffect(() => {
    if (!modalNav) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () =>
      Array.from(
        sidebarRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], [tabindex="0"]',
        ) ?? [],
      );
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setNavOpen(false);
      }
      if (event.key === "Tab") {
        const items = focusable(),
          first = items[0],
          last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      menuRef.current?.focus();
    };
  }, [modalNav]);
  const [preset, setPreset] = useState(() =>
      new URLSearchParams(window.location.search).has("from")
        ? "custom"
        : "default",
    ),
    [fieldSearch, setFieldSearch] = useState("");
  const [filterField, setFilterField] = useState(""),
    [filterOp, setFilterOp] = useState<Filter["op"]>("eq"),
    [filterValue, setFilterValue] = useState("");
  const sequence = useRef(0),
    pending = useRef<AbortController | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  async function load(q: Query, metadata = meta) {
    if (!metadata) return;
    q = {
      ...q,
      rules: q.rules ?? (q.rule ? [q.rule] : []),
      ...secondRange(q.start, q.end),
    };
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
        [
          ...new Set([
            ...current,
            ...Object.keys(data.fields),
            ...data.rows.flatMap((row) => documentFields(row.data)),
          ]),
        ].sort(),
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
      }
    }
  }
  useEffect(() => {
    let live = true;
    void request<Metadata>("/api/meta")
      .then(async (value) => {
        if (!live) return;
        setMeta(value);
        const q = urlQuery(window.location.search, value);
        setQuery(q);
        setFieldNames(value.columns ?? []);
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
    const search = viewSearch(window.location.search, columns, query);
    const next = `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", next);
  }, [columns, query]);
  function update(patch: Partial<Query>, submit = false) {
    if (!query) return;
    const next = { ...query, ...patch, page: 1 };
    Object.assign(next, secondRange(next.start, next.end));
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
    const end =
      meta.source === "Mock" ? meta.end : Math.floor(Date.now() / 1000) * 1000;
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
    Math.ceil((result?.total ?? 0) / (result?.page_size ?? 100)),
  );
  const selectedRules = query?.rules ?? (query?.rule ? [query.rule] : []);
  function toggleRule(id: string) {
    update(
      {
        rule: "",
        rules: selectedRules.includes(id)
          ? selectedRules.filter((value) => value !== id)
          : [...selectedRules, id],
      },
      true,
    );
  }
  const stateLabels = selectedRules.length ? ruleStateLabels : labels;
  const resultLabels =
    submitted?.rules?.length || submitted?.rule ? ruleStateLabels : labels;
  const activeRules = result?.rule_definitions ?? meta?.rules ?? [];
  return (
    <div
      className={cn(
        "app-shell",
        docked && "nav-docked",
        modalNav && "nav-open",
      )}
    >
      {modalNav && (
        <button
          className="nav-scrim"
          aria-label="关闭导航"
          onClick={() => setNavOpen(false)}
        />
      )}
      <aside
        className="app-sidebar"
        id="app-navigation"
        ref={sidebarRef}
        hidden={!docked && !navOpen}
        role={modalNav ? "dialog" : undefined}
        aria-modal={modalNav ? true : undefined}
        aria-label="工作台导航"
      >
        <div className="brand">
          <div className="brand-icon">
            <ListFilter size={21} strokeWidth={2} />
          </div>
          <div className="brand-name">
            <strong>Funnel</strong>
            <small>规则与告警工作台</small>
          </div>
          {!docked && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="关闭导航面板"
              onClick={() => setNavOpen(false)}
            >
              <X size={17} />
            </Button>
          )}
        </div>
        <nav className="app-nav" aria-label="主导航">
          <div className="nav-label">WORKSPACE</div>
          <Button
            className={cn("nav-item", page === "logs" && "nav-active")}
            aria-current={page === "logs" ? "page" : undefined}
            disabled={editorBusy}
            onClick={() => navigate("logs")}
          >
            <Activity size={18} />
            <span>规则与日志</span>
            <span className="nav-count">{meta?.rules.length ?? "—"}</span>
          </Button>
          <Button
            className={cn("nav-item", page === "draft" && "nav-active")}
            aria-current={page === "draft" ? "page" : undefined}
            disabled={!meta || editorBusy}
            onClick={() => navigate("draft")}
          >
            <FileEdit size={18} />
            <span>规则草稿</span>
          </Button>
          <Button
            className={cn("nav-item", page === "history" && "nav-active")}
            aria-current={page === "history" ? "page" : undefined}
            disabled={!meta || editorBusy}
            onClick={() => navigate("history")}
          >
            <History size={18} />
            <span>版本历史</span>
          </Button>
        </nav>
        <div className="sidebar-bottom">
          {!narrow && (
            <Button
              className="dock-toggle"
              variant="ghost"
              aria-pressed={pinned}
              onClick={() => {
                setPinned(!pinned);
                setNavOpen(true);
              }}
            >
              {pinned ? <PinOff size={16} /> : <Pin size={16} />}
              {pinned ? "取消停靠" : "停靠导航"}
            </Button>
          )}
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
        <header className="topbar" inert={modalNav}>
          <div className="breadcrumbs">
            <button
              type="button"
              className="button button-ghost button-icon nav-toggle"
              ref={menuRef}
              aria-label={
                docked
                  ? "取消停靠并收起导航"
                  : navOpen
                    ? "收起导航"
                    : "打开导航"
              }
              aria-controls="app-navigation"
              aria-expanded={docked || navOpen}
              onClick={() => {
                if (docked) {
                  setPinned(false);
                  setNavOpen(false);
                } else setNavOpen(!navOpen);
              }}
            >
              <Menu size={19} />
            </button>
            <span>工作台</span>
            <ChevronRight size={12} />
            <h1 className="topbar-title">{pageTitles[page]}</h1>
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
        <main id="workspace" inert={modalNav}>
          <div className="logs-page" hidden={page !== "logs"}>
            <section className="panel query-panel">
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
                    <Select
                      aria-label="快捷时间范围"
                      value={preset}
                      onValueChange={(value) => choosePreset(value)}
                    >
                      <SelectOption value="default">默认时间范围</SelectOption>
                      <SelectOption value="900">过去 15 分钟</SelectOption>
                      <SelectOption value="3600">过去 1 小时</SelectOption>
                      <SelectOption value="86400">过去 24 小时</SelectOption>
                      <SelectOption value="custom">自定义时间</SelectOption>
                    </Select>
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
                        step="1"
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
                        step="1"
                        value={
                          Number.isFinite(query.end)
                            ? localInput(query.end)
                            : ""
                        }
                        required
                        onChange={(e) => {
                          setPreset("custom");
                          update({ end: new Date(e.target.value).getTime() });
                        }}
                      />
                    </label>
                    <MultiSelect
                      aria-label="规则筛选"
                      values={selectedRules}
                      options={(meta?.rules ?? []).map((r) => ({
                        value: r.id,
                        label: r.name || r.id,
                      }))}
                      onToggle={toggleRule}
                      onClear={() => update({ rule: "", rules: [] }, true)}
                    />
                    <Select
                      aria-label="状态筛选"
                      value={query.state}
                      onValueChange={(value) =>
                        update({ state: value as Query["state"] }, true)
                      }
                    >
                      <SelectOption value="">全部状态</SelectOption>
                      {Object.entries(stateLabels).map(([value, label]) => (
                        <SelectOption key={value} value={value}>
                          {label}
                        </SelectOption>
                      ))}
                    </Select>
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
                      {f.field}{" "}
                      {
                        { eq: "=", ne: "≠", contains: "包含", exists: "存在" }[
                          f.op
                        ]
                      }{" "}
                      {f.op !== "exists" && f.values.join(" 或 ")}
                      <X size={12} />
                    </button>
                  ))}
                </div>
              )}
              {error && (
                <p className="query-error text-danger" role="alert">
                  {notice}
                </p>
              )}
            </section>
            <div
              className={cn(
                "workspace-grid",
                contextCollapsed && "context-collapsed",
              )}
            >
              {contextCollapsed && (
                <aside className="context-rail">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="展开规则字段侧栏"
                    aria-controls="log-context"
                    aria-expanded={false}
                    title="展开规则/字段"
                    onClick={() => setContextCollapsed(false)}
                  >
                    <ChevronRight size={15} />
                  </Button>
                </aside>
              )}
              <aside
                id="log-context"
                className="panel context-panel"
                hidden={contextCollapsed}
              >
                <div className="context-heading">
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
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="收起规则字段侧栏"
                    aria-controls="log-context"
                    aria-expanded={true}
                    title="向左收起规则/字段"
                    onClick={() => setContextCollapsed(true)}
                  >
                    <ChevronLeft size={14} />
                  </Button>
                </div>
                {sideTab === "rules" ? (
                  <section
                    role="tabpanel"
                    id="rules-context"
                    aria-labelledby="rules-tab"
                  >
                    <p className="caption">
                      点击规则切换选择，可多选；未选择时使用全部规则。
                    </p>
                    <div className="rule-cards">
                      {[...activeRules]
                        .sort(
                          (a, b) =>
                            (a.number ?? Infinity) - (b.number ?? Infinity),
                        )
                        .map((r) => (
                          <button
                            key={r.id}
                            className={cn(
                              "rule-card",
                              selectedRules.includes(r.id) && "selected",
                            )}
                            aria-pressed={selectedRules.includes(r.id)}
                            onClick={() => toggleRule(r.id)}
                          >
                            <div className="rule-card-title">
                              <span className="rule-number-badge">
                                {r.number ?? "?"}
                              </span>
                              <strong>{r.name || r.id}</strong>
                              {r.mutex && <span className="tag">互斥</span>}
                            </div>
                            <small className="mono">
                              {r.id} · 等级 {r.level}
                            </small>
                            <code className="rule-expression">{r.content}</code>
                            <p className="rule-threshold">
                              {Math.max(r.duration, 1)} 秒内{" "}
                              <b>&gt; {r.times}</b> 次
                            </p>
                            {(r.start > 0 || r.end > 0) && (
                              <small>
                                生效（秒）{r.start || "不限"} —{" "}
                                {r.end || "不限"}
                              </small>
                            )}
                            {result?.rules[r.id] && (
                              <div className="rule-card-counts">
                                <Badge state="pending">
                                  未达阈值 <b>{result.rules[r.id].pending}</b>
                                </Badge>
                                <Badge state="hit">
                                  达到阈值 <b>{result.rules[r.id].hit}</b>
                                </Badge>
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
                          name
                            .toLowerCase()
                            .includes(fieldSearch.toLowerCase()),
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
                      <Select
                        aria-label="筛选运算"
                        value={filterOp}
                        onValueChange={(value) =>
                          setFilterOp(value as Filter["op"])
                        }
                      >
                        <SelectOption value="eq">等于</SelectOption>
                        <SelectOption value="ne">不等于</SelectOption>
                        <SelectOption value="contains">包含</SelectOption>
                      </Select>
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
                  </div>
                  <div className="chart-summary" aria-label="本次查询统计">
                    <span>
                      完整计算{" "}
                      <strong>
                        {result?.computed.toLocaleString() ?? "—"}
                      </strong>{" "}
                      条
                    </span>
                    <span className="summary-divider" />
                    {(["hit", "pending", "unmatched"] as const).map((state) => (
                      <span key={state} className={`badge ${state}`}>
                        <i className={`status-dot ${state}`} />
                        {resultLabels[state]}{" "}
                        <strong>
                          {result?.counts[state].toLocaleString() ?? "—"}
                        </strong>
                      </span>
                    ))}
                  </div>
                  <Chart
                    stateLabels={resultLabels}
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
                <AlertPreview
                  failed={error && !!result}
                  preview={result?.alert_preview}
                  start={submitted?.start}
                  end={submitted?.end}
                  loading={loading}
                />
                <section
                  className={cn(
                    "panel table-panel",
                    loading && "table-loading",
                  )}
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
                  {result && (
                    <CountsView
                      counts={result.counts}
                      stateLabels={resultLabels}
                    />
                  )}
                  {submitted?.rule && (
                    <p className="log-state-legend">
                      编号颜色表示各规则独立状态，筛选计数仅针对所选规则。
                    </p>
                  )}
                  <LogTable
                    selectedRules={
                      submitted?.rules ??
                      (submitted?.rule ? [submitted.rule] : [])
                    }
                    rows={result?.rows ?? []}
                    columns={columns}
                    setColumns={setColumns}
                    availableFields={fieldNames}
                    rules={activeRules}
                    keyword={submitted?.keyword ?? ""}
                    onFilter={(name, value, op = "eq") =>
                      addFilter(name, op, value)
                    }
                  />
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
                      <Select
                        aria-label="每页条数"
                        value={query?.page_size ?? 100}
                        onValueChange={(value) =>
                          update({ page_size: Number(value) }, true)
                        }
                      >
                        {[100, 200, 300, 400, 500].map((n) => (
                          <SelectOption key={n} value={n}>
                            {n}
                          </SelectOption>
                        ))}
                      </Select>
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
                  先对完整查询范围计算，再筛选展示。紫色和红色均表示报警，分别代表未匹配规则和达到阈值，不表示严重程度；灰色表示未达阈值、不报警。报警状态为计算结果，不代表通知已发送。选中单条规则时仅展示相对该规则的状态，不代表最终报警结果。
                </p>
              </div>
            </div>
          </div>
          {meta && query && (
            <RuleEditor
              meta={meta}
              query={query}
              page={page}
              onNavigate={navigate}
              onBusyChange={setEditorBusy}
              onMeta={setMeta}
              onCommitted={async (latest) => {
                const q = queryRef.current;
                if (q)
                  await load(
                    {
                      ...q,
                      rule: latest.rules.some((r) => r.id === q.rule)
                        ? q.rule
                        : "",
                      page: 1,
                    },
                    latest,
                  );
              }}
            />
          )}
        </main>
        <footer className="app-footer" inert={modalNav}>
          <span>
            FUNNEL <span className="muted">/ 规则与告警</span>
          </span>
          <span className="mono">
            {meta ? `version ${meta.version.slice(0, 12)}` : "connecting"}
          </span>
        </footer>
      </div>
    </div>
  );
}
