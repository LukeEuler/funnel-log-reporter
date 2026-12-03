# funnel-log-reporter

基于[funnel](https://github.com/LukeEuler/funnel)项目, 制作了一个日志报警小程序.

从 es 读取数据, 报警到 dingtalk 或者 lark

优点
- 日志过滤, 聚合报警
- 简单

缺点
- 不适用于大量数据场景
- 内存使用, 速度 等性能上未做优化

## 导出 ES 日志

使用原配置下载日志，不启动告警处理器，不发送启动消息、告警或心跳：

```bash
./flr -c config.toml -dump -out logs.jsonl
```

未指定时间时，结束时间固定为程序启动时刻，起始时间为此前配置中的
`duration_s` 秒（例如 `3600` 表示过去一小时）。也可同时指定 RFC3339 时间：

```bash
./flr -c config.toml -dump \
  -from '2026-12-03T10:00:00+08:00' \
  -to '2026-12-03T11:00:00+08:00' \
  -out logs.jsonl
```

`-from` / `-to` 必须同时提供，起始时间早于结束时间。查询沿用 ES 连接、认证、
`index`、`range_time_name` 和全部 `es.term` 条件，时间范围为 `(from, to]`，排除起点、包含终点；不按告警规则过滤。
`es.size` 为每页条数，必须大于零。账号需要允许搜索和 scroll。

输出为 JSONL，每行一个原始 `_source` 对象，保留原始字段和时间，不包含 ES 元信息或着色结果。
`-out` 默认为 `logs.jsonl`，目标文件必须不存在，父目录必须已存在。
采用 scroll 逐页下载；全部成功后才发布目标文件，失败或中断清理临时文件并返回非零退出码。
下载完成后输出条数并退出。不加 `-dump` 时维持原告警模式。

此功能仅导出数据，尚不提供本地文件回放。生产数据文件请保存在合适的位置，不要提交到仓库。
