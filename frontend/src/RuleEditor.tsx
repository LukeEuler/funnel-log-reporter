import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCheck,
  Copy,
  FileEdit,
  FlaskConical,
  History,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { ApiError, request } from "./api";
import { Button, Empty, Modal, Notice, RuleDiff, cn } from "./components";
import { diffRules, fields, newRule } from "./lib";
import { HistoryPanel } from "./HistoryPanel";
import { PreviewPanel } from "./PreviewPanel";
import type {
  ApplyResult,
  Metadata,
  Preview,
  Query,
  Rule,
  Validation,
  ValidationError,
  VersionDetail,
} from "./types";

type Target = { version: string; digest: string };
interface Review {
  rules: Rule[];
  base: string;
  target: Target | null;
}
interface Props {
  meta: Metadata;
  open: boolean;
  initialTab: "draft" | "history";
  query: Query;
  onClose: () => void;
  onMeta: (meta: Metadata) => void;
  onCommitted: (meta: Metadata) => Promise<void>;
}
const numbers = ["level", "start", "end", "duration", "times"] as const;
export function RuleEditor({
  meta,
  open,
  initialTab,
  query,
  onClose,
  onMeta,
  onCommitted,
}: Props) {
  const [draft, setDraft] = useState<Rule[]>(() => structuredClone(meta.rules));
  const [selected, setSelected] = useState(meta.rules[0]?.id ?? "");
  const [tab, setTab] = useState(initialTab),
    [target, setTarget] = useState<Target | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null),
    [review, setReview] = useState<Review | null>(null);
  const [errors, setErrors] = useState<ValidationError[]>([]),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(
      "草稿尚未应用。校验与预览不会修改配置或发送通知。",
    ),
    [isError, setIsError] = useState(false);
  const revision = useRef(0),
    previewQuery = useRef<Query | null>(null),
    previewRef = useRef<HTMLElement>(null),
    reviewRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (review)
      reviewRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [review]);
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);
  const current = draft.find((r) => r.id === selected);
  const changed = diffRules(meta.rules, draft).length;
  function message(text: string, error = false) {
    setNotice(text);
    setIsError(error);
  }
  function invalidate(keepTarget = false) {
    revision.current++;
    setPreview(null);
    setReview(null);
    setErrors([]);
    if (!keepTarget) setTarget(null);
  }
  function edit(rules: Rule[]) {
    invalidate();
    setDraft(rules);
    message("草稿已修改，请重新校验或预览。");
  }
  function change(key: keyof Rule, value: string | number | boolean) {
    edit(draft.map((r) => (r.id === selected ? { ...r, [key]: value } : r)));
  }
  function copy() {
    if (!current) return;
    const r = { ...current, id: newRule().id, name: `${current.name} 副本` };
    edit([...draft, r]);
    setSelected(r.id);
  }
  function remove() {
    const remaining = draft.filter((r) => r.id !== selected);
    edit(remaining);
    setSelected(remaining[0]?.id ?? "");
  }
  function payload() {
    for (const [i, r] of draft.entries())
      for (const key of numbers)
        if (!Number.isSafeInteger(r[key]))
          throw new Error(`规则 ${i + 1}：${fields[key]}必须是安全整数`);
    return structuredClone(draft);
  }
  async function run(withPreview: boolean, page?: number) {
    if (busy) return;
    const version = revision.current;
    setBusy(true);
    setReview(null);
    try {
      const rules = payload();
      message(
        withPreview ? "正在校验并计算同一批日志的前后效果…" : "正在校验规则…",
      );
      const validation = await request<Validation>("/api/rules/validate", {
        rules,
      });
      if (version !== revision.current) return;
      setErrors(validation.errors);
      if (!validation.valid) {
        message(
          `发现 ${validation.errors.length} 处问题，请修正规则后重试。`,
          true,
        );
        if (rules[validation.errors[0]?.index])
          setSelected(rules[validation.errors[0].index].id);
        return;
      }
      if (!withPreview) {
        message("校验通过 · 草稿尚未应用");
        return;
      }
      const q =
        page && previewQuery.current
          ? { ...previewQuery.current, page }
          : { ...query, page: 1 };
      if (
        !Number.isFinite(q.start) ||
        !Number.isFinite(q.end) ||
        q.start >= q.end
      )
        throw new Error("请选择有效且递增的查询时间范围");
      const result = await request<Preview>("/api/rules/preview", {
        query: q,
        rules,
      });
      if (version !== revision.current) return;
      if (result.base_version !== meta.version) {
        const latest = await request<Metadata>("/api/meta");
        onMeta(latest);
        if (latest.version !== result.base_version)
          throw new Error("正式规则在计算期间再次变化，请重新预览");
      }
      previewQuery.current = q;
      setPreview(result);
      message("预览完成 · 正式规则未修改");
      requestAnimationFrame(() =>
        previewRef.current?.scrollIntoView({
          block: "start",
          behavior: "smooth",
        }),
      );
    } catch (e) {
      if (version === revision.current) message((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  function loadVersion(value: VersionDetail) {
    invalidate();
    setDraft(structuredClone(value.rules));
    setSelected(value.rules[0]?.id ?? "");
    setTarget({ version: value.version, digest: value.digest });
    setTab("draft");
    message("历史版本已载入草稿，正式规则未修改。请先对比效果，再检查差异。");
  }
  function openReview() {
    if (!preview || preview.base_version !== meta.version) {
      message("正式规则已变化，请重新预览。", true);
      return;
    }
    setReview({
      rules: payload(),
      base: preview.base_version,
      target: target ? { ...target } : null,
    });
  }
  async function commit() {
    if (!review || busy) return;
    setBusy(true);
    let applied: ApplyResult | null = null;
    try {
      applied = review.target
        ? await request<ApplyResult>("/api/rules/rollback", {
            base_version: review.base,
            target_version: review.target.version,
            target_digest: review.target.digest,
          })
        : await request<ApplyResult>("/api/rules/apply", {
            base_version: review.base,
            rules: review.rules,
          });
      const latest = await request<Metadata>("/api/meta");
      onMeta(latest);
      setDraft(structuredClone(latest.rules));
      setSelected(latest.rules[0]?.id ?? "");
      invalidate();
      await onCommitted(latest);
      message(
        `已保存并应用版本 ${applied.version} · 静默重算缓存 ${applied.recomputed} 条${applied.warning ? " · " + applied.warning : ""}`,
        !!applied.warning,
      );
    } catch (e) {
      if (applied) {
        invalidate();
        message(
          `版本 ${applied.version} 已应用，但页面刷新失败，请重新加载页面。${applied.warning ?? ""}`,
          true,
        );
      } else if (e instanceof ApiError && e.status === 409) {
        invalidate(true);
        try {
          onMeta(await request<Metadata>("/api/meta"));
        } catch {
          /* Keep the candidate if refreshing fails. */
        }
        message(
          "应用冲突：基线或历史目标已变化。草稿已保留，请刷新历史并重新预览；磁盘被外部修改时需重启服务。",
          true,
        );
      } else {
        invalidate(true);
        message(
          `应用未完成或结果未确认：${(e as Error).message}。请刷新基线检查结果后再操作。`,
          true,
        );
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="规则工作室"
      eyebrow="RULE STUDIO"
      wide
      busy={busy}
      actions={
        <>
          <span className="caption">草稿仅保留在当前页面，刷新后丢弃。</span>
          <Button disabled={busy} onClick={onClose}>
            关闭并保留草稿
          </Button>
        </>
      }
    >
      <div className="studio-topline">
        <div className="segmented">
          <Button
            variant="ghost"
            className={cn(tab === "draft" && "active")}
            disabled={busy}
            onClick={() => setTab("draft")}
          >
            <FileEdit size={15} />
            草稿编辑
          </Button>
          <Button
            variant="ghost"
            className={cn(tab === "history" && "active")}
            disabled={busy}
            onClick={() => setTab("history")}
          >
            <History size={15} />
            版本历史
          </Button>
        </div>
        <span
          className={cn("tag", meta.rules_write_enable ? "tag-success" : "")}
        >
          {meta.rules_write_enable ? "正式应用已启用" : "只读预览模式"}
        </span>
      </div>
      <Notice error={isError}>{notice}</Notice>
      {tab === "history" ? (
        <HistoryPanel meta={meta} busy={busy} onLoad={loadVersion} />
      ) : (
        <>
          <div className="studio-toolbar">
            <div className="toolbar-group">
              <Button
                disabled={busy}
                onClick={() => {
                  const r = newRule();
                  edit([...draft, r]);
                  setSelected(r.id);
                }}
              >
                <Plus size={15} />
                新增规则
              </Button>
              <Button disabled={busy} onClick={() => void run(false)}>
                <ShieldCheck size={15} />
                校验草稿
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void run(true)}
              >
                <FlaskConical size={15} />
                对比效果
              </Button>
            </div>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                edit(structuredClone(meta.rules));
                setSelected(meta.rules[0]?.id ?? "");
                message("已取消全部修改，恢复正式规则。");
              }}
            >
              <RotateCcw size={14} />
              取消全部修改
            </Button>
          </div>
          {target && (
            <div className="candidate-note">
              <RotateCcw size={16} />
              <div>
                回退候选 <code>{target.version}</code>
                <small>
                  编辑任何字段后转为普通草稿；正式回退需预览并确认。
                </small>
              </div>
            </div>
          )}
          {!!errors.length && (
            <ul className="validation-errors">
              {errors.map((e, i) => (
                <li key={i}>
                  <button
                    onClick={() => {
                      if (draft[e.index]) setSelected(draft[e.index].id);
                    }}
                  >
                    规则 {e.index + 1} /{" "}
                    {fields[e.field as keyof Rule] ?? e.field}
                    {e.line ? ` 第 ${e.line} 行 ${e.column} 列` : ""}：
                    {e.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="draft-layout">
            <nav className="draft-index" aria-label="草稿规则">
              <div className="subheading">
                规则集 <span>{draft.length}</span>
              </div>
              {draft.map((r, i) => (
                <button
                  className={cn(
                    "draft-index-item",
                    selected === r.id && "selected",
                  )}
                  key={r.id}
                  onClick={() => setSelected(r.id)}
                  disabled={busy}
                >
                  <span className="rule-number">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>
                    <strong>{r.name || r.id}</strong>
                    <code>{r.id}</code>
                  </span>
                </button>
              ))}
              <div className="draft-index-foot">
                {changed} 项规则变更 · 未应用
              </div>
            </nav>
            <div className="draft-form">
              {current ? (
                <>
                  <div className="panel-heading">
                    <div>
                      <span className="eyebrow">EDIT RULE</span>
                      <h3>{current.name || "未命名规则"}</h3>
                    </div>
                    <div className="toolbar-group">
                      <Button size="small" disabled={busy} onClick={copy}>
                        <Copy size={14} />
                        复制
                      </Button>
                      <Button
                        size="small"
                        variant="danger"
                        disabled={busy}
                        onClick={remove}
                      >
                        <Trash2 size={14} />
                        删除
                      </Button>
                    </div>
                  </div>
                  <fieldset disabled={busy} className="rule-fields">
                    <label className="span-2">
                      稳定 ID
                      <input
                        aria-label="稳定 ID"
                        value={current.id}
                        readOnly
                        className="mono"
                      />
                    </label>
                    <label className="span-2">
                      名称
                      <input
                        aria-label="名称"
                        value={current.name}
                        onChange={(e) => change("name", e.target.value)}
                      />
                    </label>
                    <label className="span-full">
                      条件表达式
                      <textarea
                        aria-label="条件表达式"
                        rows={4}
                        spellCheck={false}
                        value={current.content}
                        aria-invalid={
                          errors.some(
                            (e) => e.id === current.id && e.field === "content",
                          ) || undefined
                        }
                        onChange={(e) => change("content", e.target.value)}
                      />
                      <small>
                        使用现有规则表达式语法，例如{" "}
                        <code>level = 'error'</code>。
                      </small>
                    </label>
                    {numbers.map((key) => (
                      <label key={key}>
                        {fields[key]}
                        <input
                          aria-label={fields[key]}
                          type="number"
                          step="1"
                          min={key === "level" ? undefined : 0}
                          value={Number.isNaN(current[key]) ? "" : current[key]}
                          aria-invalid={
                            errors.some(
                              (e) => e.id === current.id && e.field === key,
                            ) || undefined
                          }
                          onChange={(e) =>
                            change(
                              key,
                              e.target.value === ""
                                ? NaN
                                : Number(e.target.value),
                            )
                          }
                        />
                      </label>
                    ))}
                    <label className="check-label mutex-field">
                      <input
                        aria-label="互斥规则"
                        type="checkbox"
                        checked={current.mutex}
                        onChange={(e) => change("mutex", e.target.checked)}
                      />
                      互斥规则
                    </label>
                  </fieldset>
                  <p className="caption">
                    窗口内次数严格大于 times 才达到阈值。窗口为 0 时按 1
                    秒处理；开始 / 结束为 0 表示不限。
                  </p>
                </>
              ) : (
                <Empty title="草稿规则集为空">
                  新增规则开始编辑；空规则集也可校验和预览。
                </Empty>
              )}
            </div>
          </div>
          {preview && (
            <section ref={previewRef} className="preview-anchor">
              <PreviewPanel
                result={preview}
                busy={busy}
                onPage={(page) => void run(true, page)}
              />
              <div className="review-action">
                <span className="caption">
                  <CheckCheck size={15} />
                  预览完成，确认前请核对整套规则差异。
                </span>
                <Button
                  variant="primary"
                  disabled={busy || !meta.rules_write_enable || !changed}
                  onClick={openReview}
                >
                  检查应用差异
                  <ArrowRight size={15} />
                </Button>
              </div>
            </section>
          )}
          {review && (
            <section
              ref={reviewRef}
              className="apply-review"
              aria-labelledby="apply-title"
            >
              <div className="eyebrow">REVIEW & APPLY</div>
              <h3 id="apply-title">
                {review.target ? "确认回退规则版本" : "确认正式规则变更"}
              </h3>
              <p className="version-line">
                基线 <code>{review.base}</code>
              </p>
              {review.target && (
                <p className="version-line">
                  回退来源 <code>{review.target.version}</code>
                </p>
              )}
              <Notice>
                确认后将保存到配置文件，并静默重算全部缓存。已有缓存日志纳入去重基线，不补发历史通知；新日志由正常告警轮次处理。
              </Notice>
              <RuleDiff before={meta.rules} after={review.rules} />
              <div className="review-buttons">
                <Button disabled={busy} onClick={() => setReview(null)}>
                  返回编辑
                </Button>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => void commit()}
                >
                  <Save size={15} />
                  {review.target ? "确认回退并生成新版本" : "确认保存并应用"}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}
