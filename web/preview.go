package web

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"sort"

	"github.com/LukeEuler/funnel/common"
	"github.com/LukeEuler/funnel/model"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/es"
)

type PreviewRequest struct {
	Query Query  `json:"query"`
	Rules []Rule `json:"rules"`
}
type Comparison struct {
	ID      int  `json:"id"`
	Before  Row  `json:"before"`
	After   Row  `json:"after"`
	Changed bool `json:"changed"`
}
type Preview struct {
	BaseVersion string            `json:"base_version"`
	Start       int64             `json:"start"`
	End         int64             `json:"end"`
	Computed    int               `json:"computed"`
	Total       int               `json:"total"`
	Changed     int               `json:"changed"`
	Page        int               `json:"page"`
	PageSize    int               `json:"page_size"`
	Before      Counts            `json:"before"`
	After       Counts            `json:"after"`
	BeforeRules map[string]Counts `json:"before_rules"`
	AfterRules  map[string]Counts `json:"after_rules"`
	Rows        []Comparison      `json:"rows"`
}

func (s *Service) readWindow(ctx context.Context, q Query) ([]json.RawMessage, error) {
	err := ctx.Err()
	if err != nil {
		return nil, err
	}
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
		return nil, errors.New("日志数据查询失败")
	}
	if len(raw) > maxLogs {
		return nil, errors.New("日志过多，请缩小时间范围")
	}
	return raw, ctx.Err()
}
func (s *Service) previewRows(ctx context.Context, raw []json.RawMessage, rules []Rule) ([]Row, error) {
	data := make([]model.EventData, 0, len(raw))
	ids := map[model.EventData]int{}
	for i, item := range raw {
		d := common.NewJSONData(item).SetTimeKeys(s.conf.TimeKey...)
		data = append(data, d)
		ids[d] = i
	}
	err := ctx.Err()
	if err != nil {
		return nil, err
	}
	events, err := flr.EvaluateData(data, ruleModels(rules))
	if err != nil {
		return nil, errors.New("规则计算失败，请检查规则表达式")
	}
	rows := make([]Row, len(raw))
	for _, e := range events {
		row, err := s.eventRow(e)
		if err != nil {
			return nil, err
		}
		rows[ids[e.GetData()]] = row
	}
	return rows, ctx.Err()
}
func countsFor(rules []Rule) map[string]Counts {
	out := map[string]Counts{}
	for _, r := range rules {
		out[r.ID] = Counts{}
	}
	return out
}
func countRules(counts map[string]Counts, row Row) {
	for id, c := range counts {
		addCount(&c, selectedState(row, id))
		counts[id] = c
	}
}
func (s *Service) PreviewContext(ctx context.Context, p PreviewRequest) (Preview, error) {
	result := Preview{Rows: []Comparison{}}
	if !ValidateRules(p.Rules).Valid {
		return result, errors.New("草稿校验失败")
	}
	snapshot := s.conf.RuleSnapshot()
	base := snapshot.Rules
	if !ValidateRules(base).Valid {
		return result, errors.New("正式规则语法或字段无效，请检查配置")
	}
	q := p.Query
	validationQuery := q
	validationQuery.Rule = ""
	validationQuery.Rules = nil
	err := s.validate(validationQuery)
	if err != nil {
		return result, err
	}
	for _, id := range q.selectedRules() {
		found := false
		for _, r := range append(append([]Rule{}, base...), p.Rules...) {
			if r.ID == id {
				found = true
			}
		}
		if !found {
			return result, errors.New("规则不存在")
		}
	}
	raw, err := s.readWindow(ctx, q)
	if err != nil {
		return result, err
	}
	before, err := s.previewRows(ctx, raw, selectedDefinitions(base, q.Rules))
	if err != nil {
		return result, err
	}
	after, err := s.previewRows(ctx, raw, selectedDefinitions(p.Rules, q.Rules))
	if err != nil {
		return result, err
	}
	result.BaseVersion = snapshot.Version
	result.Start = q.Start
	result.End = q.End
	result.Computed = len(raw)
	result.Page = q.Page
	result.PageSize = q.PageSize
	result.BeforeRules = countsFor(base)
	result.AfterRules = countsFor(p.Rules)
	q.Filters = mergeFilters(q.Filters)
	for i, a := range after {
		b := before[i]
		changed := b.State != a.State || !reflect.DeepEqual(b.Rules, a.Rules)
		a.State = queryState(a, q)
		b.State = queryState(b, q)
		if !matches(a, q) {
			continue
		}
		addCount(&result.Before, b.State)
		addCount(&result.After, a.State)
		countRules(result.BeforeRules, b)
		countRules(result.AfterRules, a)
		if changed {
			result.Changed++
		}
		result.Rows = append(result.Rows, Comparison{i, b, a, changed})
	}
	sort.SliceStable(result.Rows, func(i, j int) bool { return result.Rows[i].After.Time > result.Rows[j].After.Time })
	result.Total = len(result.Rows)
	first := min((q.Page-1)*q.PageSize, len(result.Rows))
	last := min(first+q.PageSize, len(result.Rows))
	result.Rows = result.Rows[first:last]
	return result, nil
}

func selectedDefinitions(rules []Rule, ids []string) []Rule {
	if len(ids) == 0 {
		return rules
	}
	selected := make([]Rule, 0, len(ids))
	for _, r := range rules {
		if slices.Contains(ids, r.ID) {
			selected = append(selected, r)
		}
	}
	return selected
}
