package web

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/LukeEuler/funnel/common"
	"github.com/LukeEuler/funnel/model"
	"github.com/tidwall/gjson"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/es"
	"github.com/LukeEuler/funnel-log-reporter/source"
)

const (
	stateHit       = "hit"
	statePending   = "pending"
	stateUnmatched = "unmatched"
	opContains     = "contains"
)

const maxLogs = 10000
const maxRange = int64(31 * 24 * time.Hour / time.Millisecond)

// Service only owns read-only configuration and the selected input, never alert state.
type Service struct {
	conf    *config.Config
	input   source.Reader
	busy    chan struct{}
	guard   config.RuleGuard
	history *config.RuleHistoryReader
}

func New(conf *config.Config, input source.Reader) *Service {
	return &Service{conf: conf, input: input, busy: make(chan struct{}, 1)}
}

type Rule = config.Rule
type Metadata struct {
	Version          string   `json:"version"`
	RulesWriteEnable bool     `json:"rules_write_enable"`
	Source           string   `json:"source"`
	TimeField        string   `json:"time_field"`
	EventTimeKeys    []string `json:"event_time_keys"`
	Columns          []string `json:"columns"`
	Rules            []Rule   `json:"rules"`
	Start            int64    `json:"start"`
	End              int64    `json:"end"`
	Empty            bool     `json:"empty"`
	MaxLogs          int      `json:"max_logs"`
	MaxRange         int64    `json:"max_range_ms"`
}

func (s *Service) Metadata() Metadata {
	end := time.Now().Truncate(time.Second).UnixMilli()
	duration := s.conf.Duration
	if duration <= 0 {
		duration = 3600
	}
	snapshot := s.conf.RuleSnapshot()
	m := Metadata{Version: snapshot.Version, RulesWriteEnable: s.conf.Web.RulesWriteEnable && s.conf.RuleStore() != nil && s.guard != nil, Source: "ES", TimeField: s.conf.Es.RangeTimeName, EventTimeKeys: s.conf.TimeKey, Columns: s.conf.ShowKeys, Rules: []Rule{}, Start: end - duration*1000, End: end, MaxLogs: maxLogs, MaxRange: maxRange}
	if file, ok := s.input.(*source.JSONL); ok {
		min, max, exists := file.TimeRange()
		m.Source = "Mock"
		m.Empty = !exists
		if exists {
			m.Start = time.UnixMilli(min).Truncate(time.Second).UnixMilli()
			if m.Start >= min {
				m.Start -= 1000
			}
			m.End = time.UnixMilli(max).Truncate(time.Second).UnixMilli()
			if m.End < max {
				m.End += 1000
			}
		}
	}
	m.Rules = snapshot.Rules

	return m
}

type Filter struct {
	Field  string   `json:"field"`
	Op     string   `json:"op"`
	Values []string `json:"values"`
}
type Query struct {
	Start    int64    `json:"start"`
	End      int64    `json:"end"`
	Keyword  string   `json:"keyword"`
	Rule     string   `json:"rule"`
	Rules    []string `json:"rules,omitempty"`
	State    string   `json:"state"`
	Filters  []Filter `json:"filters"`
	Page     int      `json:"page"`
	PageSize int      `json:"page_size"`
}
type Row struct {
	Time          int64             `json:"time"`
	State         string            `json:"state"`
	Rules         map[string]string `json:"rules"`
	AlertEligible bool              `json:"alert_eligible"`
	Data          json.RawMessage   `json:"data"`
}
type Counts struct {
	Unmatched int `json:"unmatched"`
	Pending   int `json:"pending"`
	Hit       int `json:"hit"`
}
type Bucket struct {
	Start int64 `json:"start"`
	End   int64 `json:"end"`
	Counts
}
type ValueCount struct {
	Value string `json:"value"`
	Count int    `json:"count"`
}
type Result struct {
	AlertPreview    AlertPreview            `json:"alert_preview"`
	RuleDefinitions []Rule                  `json:"rule_definitions"`
	Version         string                  `json:"version"`
	Computed        int                     `json:"computed"`
	Total           int                     `json:"total"`
	Page            int                     `json:"page"`
	PageSize        int                     `json:"page_size"`
	Rows            []Row                   `json:"rows"`
	Counts          Counts                  `json:"counts"`
	Buckets         []Bucket                `json:"buckets"`
	Fields          map[string][]ValueCount `json:"fields"`
	Rules           map[string]Counts       `json:"rules"`
}

func validState(state string) bool {
	return state == "" || state == stateUnmatched || state == statePending || state == stateHit
}

// Query validation deliberately checks all independent bounds before any I/O.
//
//nolint:gocyclo
func (s *Service) validate(q Query) error {
	return validateQueryRules(q, s.conf.GetRules())
}

//nolint:gocyclo
func validateQueryRules(q Query, rules []model.EventRule) error {
	if q.Start >= q.End || uint64(q.End)-uint64(q.Start) > uint64(maxRange) {
		return errors.New("时间范围必须递增且不超过 31 天")
	}
	if q.Page < 1 || q.Page > 10000 || q.PageSize < 1 || q.PageSize > 500 {
		return errors.New("分页参数无效，每页需为 1–500 条")
	}
	if !validState(q.State) || len(q.Keyword) > 1000 || len(q.Filters) > 20 {
		return errors.New("筛选参数无效")
	}
	for _, id := range q.selectedRules() {
		found := false
		for _, r := range rules {
			if r.GetUniqueID() == id {
				found = true
			}
		}
		if !found {
			return errors.New("规则不存在")
		}
	}
	for _, f := range q.Filters {
		if f.Field == "" || len(f.Field) > 200 || len(f.Values) == 0 || len(f.Values) > 50 || (f.Op != "eq" && f.Op != "ne" && f.Op != opContains && f.Op != "exists") {
			return errors.New("字段筛选参数无效")
		}
	}
	return nil
}
func (s *Service) Query(q Query) (Result, error) {
	return s.QueryContext(context.Background(), q)
}

// QueryContext evaluates a complete query window before applying display filters.
func (s *Service) QueryContext(ctx context.Context, q Query) (Result, error) {
	snapshot := s.conf.RuleSnapshot()
	rules := config.RuleModels(snapshot.Rules)
	result := Result{RuleDefinitions: snapshot.Rules, Version: snapshot.Version, Page: q.Page, PageSize: q.PageSize, Rows: []Row{}, Fields: map[string][]ValueCount{}, Rules: map[string]Counts{}}
	err := validateQueryRules(q, rules)
	if err != nil {
		return result, err
	}
	// Only explicitly selected rules participate in evaluation (including mutex).
	rules = config.RuleModels(selectedDefinitions(snapshot.Rules, q.Rules))
	conf := s.conf.ToEsConfig()
	conf.MaxResults = maxLogs
	var raw []json.RawMessage
	if input, ok := s.input.(interface {
		GetMessageByRangeContext(context.Context, int64, int64, *es.Config) ([]json.RawMessage, error)
	}); ok {
		raw, err = input.GetMessageByRangeContext(ctx, q.Start, q.End, conf)
	} else {
		raw, err = s.input.GetMessageByRange(q.Start, q.End, conf)
	}
	if err != nil {
		return result, fmt.Errorf("日志数据查询失败: %w", err)
	}
	if len(raw) > maxLogs {
		return result, errors.New("日志过多，请缩小时间范围")
	}
	err = ctx.Err()
	if err != nil {
		return result, err
	}
	events, err := flr.EvaluateRules(raw, s.conf.TimeKey, rules)
	if err != nil {
		return result, errors.New("规则计算失败，请检查规则表达式")
	}
	err = ctx.Err()
	if err != nil {
		return result, err
	}
	result.AlertPreview = s.alertPreview(events, q)
	result.Computed = len(events)
	q.Filters = mergeFilters(q.Filters)
	rows := make([]Row, 0, len(events))
	fields := map[string]map[string]int{}
	for _, rule := range rules {
		result.Rules[rule.GetUniqueID()] = Counts{}
	}
	for _, event := range events {
		row, err := s.eventRow(event)
		if err != nil {
			return result, err
		}
		row.State = queryState(row, q)
		if !matches(row, q) {
			continue
		}
		rows = append(rows, row)
		addCount(&result.Counts, row.State)
		for _, rule := range rules {
			c := result.Rules[rule.GetUniqueID()]
			addCount(&c, selectedState(row, rule.GetUniqueID()))
			result.Rules[rule.GetUniqueID()] = c
		}
		collectFields(fields, row.Data)
	}
	for key, values := range fields {
		list := make([]ValueCount, 0, len(values))
		for value, count := range values {
			list = append(list, ValueCount{value, count})
		}
		sort.Slice(list, func(i, j int) bool {
			if list[i].Count != list[j].Count {
				return list[i].Count > list[j].Count
			}
			return list[i].Value < list[j].Value
		})
		if len(list) > 10 {
			list = list[:10]
		}
		result.Fields[key] = list
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Time > rows[j].Time })
	result.Total = len(rows)
	result.Buckets = buckets(rows, q.Start, q.End)
	first := min((q.Page-1)*q.PageSize, len(rows))
	last := min(first+q.PageSize, len(rows))
	result.Rows = rows[first:last]
	return result, nil
}
func (s *Service) eventRow(event model.Event) (Row, error) {
	data, ok := event.GetData().(*common.JSONData)
	if !ok {
		return Row{}, errors.New("不支持的日志数据类型")
	}
	at, err := time.Parse(time.RFC3339Nano, gjson.GetBytes(data.Content, s.conf.Es.RangeTimeName).String())
	if err != nil {
		return Row{}, errors.New("日志查询时间字段无效")
	}
	row := Row{Time: at.UnixMilli(), State: stateUnmatched, Rules: map[string]string{}, AlertEligible: event.Valid(), Data: data.Content}
	for id := range event.GetMissRule() {
		row.Rules[id] = statePending
		row.State = statePending
	}
	for id := range event.GetHitRule() {
		row.Rules[id] = stateHit
		row.State = stateHit
	}
	return row, nil
}
func selectedState(row Row, rule string) string {
	if rule == "" {
		return row.State
	}
	if state, ok := row.Rules[rule]; ok {
		return state
	}
	return stateUnmatched
}
func matches(row Row, q Query) bool {
	if q.State != "" && row.State != q.State {
		return false
	}
	if q.Keyword != "" && !matchesKeyword(gjson.ParseBytes(row.Data), strings.ToLower(q.Keyword)) {
		return false
	}
	for _, f := range q.Filters {
		value := gjson.GetBytes(row.Data, f.Field)
		if f.Op == "exists" {
			if !value.Exists() {
				return false
			}
			continue
		}
		found := false
		for _, want := range f.Values {
			if (f.Op == opContains && value.Exists() && strings.Contains(value.String(), want)) || (f.Op != opContains && value.Exists() && value.String() == want) {
				found = true
			}
		}
		if (f.Op == "ne" && found) || (f.Op != "ne" && !found) {
			return false
		}
	}
	return true
}
func addCount(c *Counts, state string) {
	switch state {
	case stateHit:
		c.Hit++
	case statePending:
		c.Pending++
	default:
		c.Unmatched++
	}
}
func collectFields(fields map[string]map[string]int, raw json.RawMessage) {
	gjson.ParseBytes(raw).ForEach(func(key, value gjson.Result) bool {
		if value.IsObject() || value.IsArray() {
			return true
		}
		if fields[key.String()] == nil {
			fields[key.String()] = map[string]int{}
		}
		// Long values remain available in raw rows but do not become facet labels.
		text := value.String()
		if len(text) <= 200 {
			fields[key.String()][text]++
		}
		return true
	})
}
func buckets(rows []Row, start, end int64) []Bucket {
	step := max((end-start+29)/30, 1)
	out := make([]Bucket, 0, 30)
	for a := start; a < end; {
		b := end
		if step < end-a {
			b = a + step
		}
		out = append(out, Bucket{Start: a, End: b})
		a = b
	}
	for _, row := range rows {
		i := min(int((row.Time-start-1)/step), len(out)-1)
		if i >= 0 {
			addCount(&out[i].Counts, row.State)
		}
	}
	return out
}

func mergeFilters(filters []Filter) []Filter {
	result := make([]Filter, 0, len(filters))
	indices := map[string]int{}
	for _, filter := range filters {
		key := filter.Field + "\x00" + filter.Op
		if index, ok := indices[key]; ok {
			result[index].Values = append(result[index].Values, filter.Values...)
		} else {
			indices[key] = len(result)
			result = append(result, filter)
		}
	}
	return result
}
func matchesKeyword(value gjson.Result, keyword string) bool {
	if !value.IsObject() && !value.IsArray() {
		return strings.Contains(strings.ToLower(value.String()), keyword)
	}
	found := false
	value.ForEach(func(key, item gjson.Result) bool { found = matchesKeyword(item, keyword); return !found })
	return found
}

func (q Query) selectedRules() []string {
	if len(q.Rules) > 0 {
		return q.Rules
	}
	if q.Rule != "" {
		return []string{q.Rule}
	}
	return nil
}

func queryState(row Row, q Query) string {
	ids := q.selectedRules()
	if len(ids) == 0 {
		return row.State
	}
	state := stateUnmatched
	for _, id := range ids {
		if row.Rules[id] == stateHit {
			return stateHit
		}
		if row.Rules[id] == statePending {
			state = statePending
		}
	}
	return state
}
