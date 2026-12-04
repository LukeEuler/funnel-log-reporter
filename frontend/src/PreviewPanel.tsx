import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { Preview } from "./types";
import { Badge, Button, CountsView, Empty, JsonBlock } from "./components";
import { dateLabel } from "./lib";

export function PreviewPanel({
  result,
  busy,
  onPage,
}: {
  result: Preview;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  const [changedOnly, setChangedOnly] = useState(false);
  const rows = result.rows.filter((row) => !changedOnly || row.changed);
  const pages = Math.max(1, Math.ceil(result.total / result.page_size));
  return (
    <section className="preview-panel" aria-labelledby="preview-title">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">EFFECT PREVIEW</div>
          <h3 id="preview-title">
            正式规则 <ArrowRight size={15} /> 草稿规则
          </h3>
        </div>
        <span className="count-label">
          变化 {result.changed.toLocaleString()} 条
        </span>
      </div>
      <p className="caption">
        {dateLabel(result.start)} — {dateLabel(result.end)} · 完整计算{" "}
        {result.computed} 条，筛选后 {result.total}{" "}
        条。规则与状态筛选以草稿侧为准；翻页会重新取数。
      </p>
      <p className="version-line">
        基线 <code>{result.base_version}</code>
      </p>
      <div className="compare-grid">
        <div className="compare-card">
          <h4>正式规则</h4>
          <CountsView counts={result.before} />
        </div>
        <div className="compare-card compare-candidate">
          <h4>草稿规则</h4>
          <CountsView counts={result.after} />
        </div>
      </div>
      <details className="details-section">
        <summary>
          逐规则计数 <span className="muted">匹配 = 未达 + 达到</span>
        </summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>规则</th>
                <th>正式：不匹配 / 未达 / 达到</th>
                <th>草稿：不匹配 / 未达 / 达到</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...new Set([
                  ...Object.keys(result.before_rules),
                  ...Object.keys(result.after_rules),
                ]),
              ].map((id) => (
                <tr key={id}>
                  <td>
                    <code>{id}</code>
                  </td>
                  {[result.before_rules, result.after_rules].map((rules, i) => (
                    <td key={i}>
                      {rules[id]
                        ? `${rules[id].unmatched} / ${rules[id].pending} / ${rules[id].hit}`
                        : "无此规则"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="table-toolbar">
        <h4>日志颜色变化</h4>
        <label className="check-label">
          <input
            type="checkbox"
            checked={changedOnly}
            onChange={(e) => setChangedOnly(e.target.checked)}
          />
          本页仅显示变化
        </label>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>原始序号 / 时间</th>
              <th>正式</th>
              <th>草稿</th>
              <th>日志与规则详情</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((pair) => (
              <tr key={pair.id} className={pair.changed ? "changed-row" : ""}>
                <td>
                  <span className="muted">#{pair.id + 1}</span>{" "}
                  <span className="mono">{dateLabel(pair.after.time)}</span>
                </td>
                <td>
                  <Badge state={pair.before.state} />
                </td>
                <td>
                  <Badge state={pair.after.state} />
                </td>
                <td>
                  <details>
                    <summary>
                      {pair.changed ? "有变化" : "无变化"} · 展开
                    </summary>
                    <JsonBlock
                      value={{
                        data: pair.after.data,
                        正式规则: pair.before.rules,
                        草稿规则: pair.after.rules,
                      }}
                    />
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty title="本页没有符合条件的记录" />}
      <div className="pagination">
        <span>
          第 {result.page} / {pages} 页
        </span>
        <div>
          <Button
            size="small"
            disabled={busy || result.page <= 1}
            onClick={() => onPage(result.page - 1)}
          >
            上一页
          </Button>
          <Button
            size="small"
            disabled={busy || result.page >= pages}
            onClick={() => onPage(result.page + 1)}
          >
            下一页
          </Button>
        </div>
      </div>
    </section>
  );
}
