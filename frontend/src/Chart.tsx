import { labels } from "./lib";
import type { Bucket } from "./types";

export function Chart({
  buckets,
  onSelect,
  stateLabels = labels,
}: {
  buckets: Bucket[];
  stateLabels?: typeof labels;
  onSelect: (start: number, end: number) => void;
}) {
  const maximum = Math.max(
    1,
    ...buckets.map((b) => b.unmatched + b.pending + b.hit),
  );
  const width = 940 / Math.max(1, buckets.length);
  return (
    <svg
      className="chart"
      viewBox="0 0 1000 160"
      role="img"
      aria-label="日志按时间与报警状态分布"
    >
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <line
            className="chart-grid"
            x1="40"
            x2="990"
            y1={125 - i * 50}
            y2={125 - i * 50}
          />
          <text x="0" y={129 - i * 50}>
            {Number(((maximum * i) / 2).toFixed(1))}
          </text>
        </g>
      ))}
      {buckets.map((b, i) => {
        let y = 125;
        const count = b.unmatched + b.pending + b.hit;
        return (
          <g
            key={b.start}
            role="button"
            tabIndex={0}
            aria-label={`${new Date(b.start).toLocaleTimeString("zh-CN", { hour12: false })}，${count} 条，点击查看`}
            onClick={() => onSelect(b.start, b.end)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(b.start, b.end);
              }
            }}
          >
            <title>
              {new Date(b.start).toLocaleString()} —{" "}
              {new Date(b.end).toLocaleTimeString()}：{stateLabels.unmatched}{" "}
              {b.unmatched} ·{stateLabels.pending} {b.pending} ·{" "}
              {stateLabels.hit} {b.hit}
            </title>
            {(["unmatched", "pending", "hit"] as const).map((state) => {
              const height = (b[state] / maximum) * 100;
              y -= height;
              return (
                <rect
                  key={state}
                  className={`chart-bar ${state}`}
                  x={42 + i * width}
                  y={y}
                  width={Math.max(2, width - 5)}
                  height={height}
                  rx="2"
                />
              );
            })}
            <rect
              className="chart-target"
              x={42 + i * width}
              y="18"
              width={width - 2}
              height="110"
            />
          </g>
        );
      })}
      {[...new Set([0, Math.floor(buckets.length / 2), buckets.length - 1])]
        .filter((i) => i >= 0 && buckets[i])
        .map((i) => (
          <text
            key={i}
            x={42 + i * width}
            y="152"
            textAnchor={i === buckets.length - 1 ? "end" : "start"}
          >
            {new Date(buckets[i].start).toLocaleTimeString("zh-CN", {
              hour12: false,
            })}
          </text>
        ))}
    </svg>
  );
}
