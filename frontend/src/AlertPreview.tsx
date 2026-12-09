import { useEffect, useState } from "react";
import { ChevronRight, Copy, Check, Bell } from "lucide-react";
import type { AlarmPreview } from "./types";
import { Button } from "./components";
import { dateLabel } from "./lib";

export function AlertPreview({
  preview,
  start,
  end,
  loading,
  failed = false,
}: {
  preview?: AlarmPreview;
  start?: number;
  end?: number;
  loading: boolean;
  failed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => {
    setCopied(null);
    setCopyError(false);
  }, [preview]);
  async function copy(content: string, index: number) {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(index);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }
  return (
    <section className="panel alarm-preview" aria-label="报警内容预览">
      <button
        type="button"
        className="alarm-preview-toggle"
        aria-expanded={open}
        aria-controls="alarm-preview-content"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight size={14} className={open ? "alarm-chevron-open" : ""} />
        <Bell size={14} />
        <span>报警内容预览</span>
        <span className="count-label">
          {preview?.messages.length ?? 0} 条消息
        </span>
        {loading && <span className="caption">查询中…</span>}
      </button>
      {open && (
        <div id="alarm-preview-content" className="alarm-preview-content">
          {failed && (
            <p className="text-danger">
              查询失败，以下保留上次成功查询的预览。
            </p>
          )}
          <p className="caption">
            完整查询时间范围
            {start !== undefined && end !== undefined
              ? `：${dateLabel(start)} — ${dateLabel(end)}`
              : ""}
            。不受页面筛选和分页影响；仅预览，不发送通知，也不代表已发送。生产发送还受增量和去重状态影响。
          </p>
          {preview ? (
            <>
              <p className="caption">
                报警日志 {preview.eligible} 条 · 未匹配规则 {preview.unmatched}{" "}
                条 · 达到阈值 {preview.hit}{" "}
                条。消息按配置分组汇总，标题窗口采用当前查询范围。
              </p>
              {!preview.messages.length && (
                <p className="alarm-preview-empty">当前范围内无报警内容。</p>
              )}
              {preview.messages.map((message, index) => (
                <article
                  className="alarm-message"
                  key={`${message.channel}-${index}`}
                >
                  <div className="alarm-message-heading">
                    <strong>{message.channel}</strong>
                    <span className="tag">
                      {message.enabled ? "渠道已启用" : "渠道未启用 · 格式预览"}
                    </span>
                    <span className="caption">
                      {preview.eligible} 条日志 ·{" "}
                      {message.channel === "钉钉"
                        ? "纯文本"
                        : "标题与纯文本正文"}
                    </span>
                    <Button
                      variant="ghost"
                      size="small"
                      aria-label={`复制${message.channel}报警内容`}
                      onClick={() => {
                        setCopied(null);
                        void copy(
                          message.channel === "飞书"
                            ? `${message.title}\n\n${message.content}`
                            : message.content,
                          index,
                        );
                      }}
                    >
                      {copied === index ? (
                        <Check size={13} />
                      ) : (
                        <Copy size={13} />
                      )}
                      {copied === index ? "已复制" : "复制"}
                    </Button>
                  </div>
                  {message.channel === "飞书" && <h3>{message.title}</h3>}
                  <pre>{message.content}</pre>
                </article>
              ))}
            </>
          ) : (
            <p className="alarm-preview-empty">
              {loading ? "正在生成报警预览…" : "暂无可用预览，请先完成查询。"}
            </p>
          )}
          {copyError && (
            <p role="alert" className="text-danger">
              复制失败，请选中正文手动复制。
            </p>
          )}
        </div>
      )}
    </section>
  );
}
