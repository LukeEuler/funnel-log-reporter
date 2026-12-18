export type LogState = "unmatched" | "pending" | "hit";
export interface Rule {
  number?: number;
  id: string;
  name: string;
  content: string;
  level: number;
  mutex: boolean;
  start: number;
  end: number;
  duration: number;
  times: number;
}
export interface Metadata {
  version: string;
  rules_write_enable: boolean;
  source: string;
  time_field: string;
  event_time_keys: string[];
  columns: string[];
  rules: Rule[];
  start: number;
  end: number;
  empty: boolean;
  max_logs: number;
  max_range_ms: number;
}
export interface Filter {
  field: string;
  op: "eq" | "ne" | "contains" | "exists";
  values: string[];
}
export interface Query {
  start: number;
  end: number;
  keyword: string;
  rule: string;
  rules?: string[];
  state: LogState | "";
  filters: Filter[];
  page: number;
  page_size: number;
}
export interface Row {
  time: number;
  state: LogState;
  rules: Record<string, LogState>;
  alert_eligible: boolean;
  data: Record<string, unknown>;
}
export interface Counts {
  unmatched: number;
  pending: number;
  hit: number;
}
export interface Bucket extends Counts {
  start: number;
  end: number;
}
export interface AlarmPreview {
  eligible: number;
  unmatched: number;
  hit: number;
  messages: {
    channel: string;
    enabled: boolean;
    title: string;
    content: string;
  }[];
}
export interface Result {
  alert_preview?: AlarmPreview;
  version: string;
  rule_definitions: Rule[];
  computed: number;
  total: number;
  page: number;
  page_size: number;
  rows: Row[];
  counts: Counts;
  buckets: Bucket[];
  fields: Record<string, { value: string; count: number }[]>;
  rules: Record<string, Counts>;
}
export interface ValidationError {
  index: number;
  id: string;
  field: string;
  line?: number;
  column?: number;
  message: string;
}
export interface Validation {
  valid: boolean;
  errors: ValidationError[];
}
export interface Comparison {
  id: number;
  before: Row;
  after: Row;
  changed: boolean;
}
export interface Preview {
  base_version: string;
  start: number;
  end: number;
  computed: number;
  total: number;
  changed: number;
  page: number;
  page_size: number;
  before: Counts;
  after: Counts;
  before_rules: Record<string, Counts>;
  after_rules: Record<string, Counts>;
  rows: Comparison[];
}
export interface Version {
  version: string;
  digest: string;
  at: string | null;
  operation: "apply" | "rollback" | "baseline";
  source_version?: string;
  rule_count: number;
}
export interface VersionDetail extends Version {
  rules: Rule[];
}
export interface History {
  versions: Version[];
  current_version: string;
  current_digest: string;
}
export interface ApplyResult {
  version: string;
  recomputed: number;
  warning?: string;
}
