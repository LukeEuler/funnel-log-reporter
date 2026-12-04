import { useEffect, useRef, useState } from "react";
import { History as HistoryIcon, RefreshCw, RotateCcw } from "lucide-react";
import { request } from "./api";
import type { History, Metadata, VersionDetail } from "./types";
import { Button, Empty, JsonBlock, Notice, RuleDiff, cn } from "./components";

const operations = { apply: "应用", rollback: "回退", baseline: "保留基线" };
export function HistoryPanel({
  meta,
  busy,
  onLoad,
}: {
  meta: Metadata;
  busy: boolean;
  onLoad: (value: VersionDetail) => void;
}) {
  const [history, setHistory] = useState<History | null>(null),
    [detail, setDetail] = useState<VersionDetail | null>(null);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const sequence = useRef(0);
  async function refresh() {
    const seq = ++sequence.current;
    setLoading(true);
    setError("");
    setDetail(null);
    try {
      const value = await request<History>("/api/rules/history");
      if (seq === sequence.current) setHistory(value);
    } catch (e) {
      if (seq === sequence.current) {
        setHistory(null);
        setError((e as Error).message);
      }
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      sequence.current++;
    };
  }, []);
  async function select(version: string) {
    const seq = ++sequence.current;
    setLoading(true);
    setError("");
    setDetail(null);
    try {
      const value = await request<VersionDetail>(
        `/api/rules/history/${encodeURIComponent(version)}`,
      );
      if (seq === sequence.current) setDetail(value);
    } catch (e) {
      if (seq === sequence.current) setError((e as Error).message);
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  }
  return (
    <section className="history-panel">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">VERSION HISTORY</div>
          <h3>规则版本历史</h3>
        </div>
        <Button
          size="small"
          disabled={loading || busy}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} />
          刷新历史
        </Button>
      </div>
      <p className="caption">
        仅展示保留的已提交记录。载入历史版本会替换当前草稿，正式回退还需预览并确认。
      </p>
      <Notice error>{error}</Notice>
      {loading && (
        <p className="loading-text" role="status">
          正在读取规则历史…
        </p>
      )}
      {history && !history.versions.length && (
        <Empty title="尚无规则变更记录">
          首次应用后，会保留原始基线和新版本。
        </Empty>
      )}
      {history && history.versions.length > 0 && (
        <div className="history-layout">
          <nav className="history-list" aria-label="保留版本">
            {history.versions.map((v) => (
              <button
                key={v.version}
                disabled={loading || busy}
                onClick={() => void select(v.version)}
                className={cn(
                  "version-card",
                  detail?.version === v.version && "selected",
                )}
              >
                <span className="version-type">
                  <HistoryIcon size={14} />
                  {operations[v.operation]}
                  <span className="count-label">{v.rule_count} 条</span>
                </span>
                <code>{v.version}</code>
                <small>
                  {v.at
                    ? new Date(v.at).toLocaleString("zh-CN", { hour12: false })
                    : "创建时间未知"}
                </small>
                {v.version === history.current_version ? (
                  <span className="tag tag-brand">当前版本</span>
                ) : v.digest === history.current_digest ? (
                  <small>规则内容与当前一致</small>
                ) : null}
              </button>
            ))}
          </nav>
          <div className="history-content">
            {detail ? (
              <>
                <div className="detail-section-heading">
                  <span className="tag">{operations[detail.operation]}</span>
                  <span className="muted">{detail.rule_count} 条规则</span>
                </div>
                <code className="version-code">{detail.version}</code>
                {detail.source_version && (
                  <p className="caption">
                    回退来源 <code>{detail.source_version}</code>
                  </p>
                )}
                <h4>相对当前页面规则的差异</h4>
                <RuleDiff before={meta.rules} after={detail.rules} />
                <details className="details-section">
                  <summary>查看完整目标规则</summary>
                  <JsonBlock value={detail.rules} />
                </details>
                <Button
                  variant="primary"
                  disabled={busy || loading}
                  onClick={() => onLoad(detail)}
                >
                  <RotateCcw size={15} />
                  {meta.rules_write_enable
                    ? "载入为回退候选"
                    : "载入为只读预览草稿"}
                </Button>
                <p className="caption">
                  此操作会替换当前草稿，正式规则仍保持不变。
                </p>
              </>
            ) : (
              !loading && (
                <Empty title="选择一个历史版本">查看版本详情与规则差异。</Empty>
              )
            )}
          </div>
        </div>
      )}
    </section>
  );
}
