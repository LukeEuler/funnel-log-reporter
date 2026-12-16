package config

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"sort"

	"github.com/LukeEuler/funnel/common"
	"github.com/LukeEuler/funnel/model"
)

// Rule contains only public rule fields, never connection or notification data.
type Rule struct {
	Number   int    `json:"number,omitempty" toml:"-"`
	ID       string `json:"id" toml:"-"`
	Name     string `json:"name" toml:"name"`
	Content  string `json:"content" toml:"content"`
	Level    int    `json:"level" toml:"level"`
	Mutex    bool   `json:"mutex" toml:"mutex"`
	Start    int64  `json:"start" toml:"start"`
	End      int64  `json:"end" toml:"end"`
	Duration int64  `json:"duration" toml:"duration"`
	Times    int    `json:"times" toml:"times"`
}
type RuleSnapshot struct {
	Version string `json:"version"`
	Rules   []Rule `json:"rules"`
}

func RuleModels(rules []Rule) []model.EventRule {
	out := make([]model.EventRule, 0, len(rules))
	for _, r := range rules {
		out = append(out, &common.EventRuleInfo{RuleInfo: &common.RuleInfo{ID: r.ID, Name: r.Name, Content: r.Content}, Level: r.Level, Mutex: r.Mutex, Start: r.Start, End: r.End, Duration: r.Duration, Times: r.Times})
	}
	return out
}
func canonicalRules(rules []Rule) []Rule {
	out := append([]Rule{}, rules...)
	sort.Slice(out, func(i, j int) bool {
		if out[i].Level != out[j].Level {
			return out[i].Level < out[j].Level
		}
		return out[i].ID < out[j].ID
	})
	return out
}
func RulesDigest(rules []Rule) string {
	clean := canonicalRules(rules)
	for i := range clean {
		clean[i].Number = 0
	}
	data, _ := json.Marshal(clean)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
func (c *Config) RuleSnapshot() RuleSnapshot {
	if c.ruleStore != nil {
		return c.ruleStore.Snapshot()
	}
	rules := make([]Rule, 0, len(c.Rules))
	for id, r := range c.Rules {
		rules = append(rules, Rule{ID: id, Name: r.Name, Content: r.Content, Level: r.Level, Mutex: r.Mutex, Start: r.Start, End: r.End, Duration: r.Duration, Times: r.Times})
	}
	rules = canonicalRules(rules)
	assignInitialNumbers(rules, c.ruleOrder)
	return RuleSnapshot{Version: RulesDigest(rules), Rules: rules}
}

// OpenRuleStore is a startup operation. Config and its non-rule fields remain
// immutable after this call; all runtime rule readers use atomic snapshots.
func (c *Config) OpenRuleStore(path string) (*RuleStore, error) {
	store, err := openRuleStore(path, c.RuleSnapshot())
	if err != nil {
		return nil, err
	}
	c.ruleStore = store
	return store, nil
}
func (c *Config) RuleStore() *RuleStore { return c.ruleStore }
