package flr

import (
	"encoding/json"
	"sort"
	"sync"

	"github.com/LukeEuler/funnel/common"
	"github.com/LukeEuler/funnel/event"
	"github.com/LukeEuler/funnel/model"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

// funnel's parser has a package-global mutable listener. Serialize all callers,
// including the alert loop, while keeping each request's data and rules separate.
var evaluationMu sync.Mutex

// Evaluate uses the same rule engine for the alert loop and read-only Web queries.
func Evaluate(raw []json.RawMessage, conf *config.Config) ([]model.Event, error) {
	return EvaluateRules(raw, conf.TimeKey, conf.GetRules())
}

// EvaluateRules builds independent data for every calculation and never modifies
// the supplied rule slice. JSONData pointers retain input identity after sorting.
func EvaluateRules(raw []json.RawMessage, timeKeys []string, rules []model.EventRule) ([]model.Event, error) {
	data := make([]model.EventData, 0, len(raw))
	for _, item := range raw {
		data = append(data, common.NewJSONData(item).SetTimeKeys(timeKeys...))
	}
	return EvaluateData(data, rules)
}

// EvaluateData serializes access to funnel's shared listener.
func EvaluateData(data []model.EventData, rules []model.EventRule) ([]model.Event, error) {
	rules = append([]model.EventRule(nil), rules...)
	sort.SliceStable(rules, func(i, j int) bool {
		if rules[i].GetLevel() != rules[j].GetLevel() {
			return rules[i].GetLevel() < rules[j].GetLevel()
		}
		return rules[i].GetUniqueID() < rules[j].GetUniqueID()
	})
	evaluationMu.Lock()
	defer evaluationMu.Unlock()
	return event.Draw(data, rules)
}
