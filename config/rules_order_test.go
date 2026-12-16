package config

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/BurntSushi/toml"
)

func TestRuleDeclarationNumbersDoNotAffectExecutionOrDigest(t *testing.T) {
	raw := `[rules."z.id"]
content = "level = 'error'"
level = 9
[rules.a]
content = "level = 'warn'"
level = 0
`
	var c Config
	md, err := toml.Decode(raw, &c)
	if err != nil {
		t.Fatal(err)
	}
	c.ruleOrder = ruleDeclarationOrder(md)
	rules := c.RuleSnapshot().Rules
	if rules[0].ID != "a" || rules[0].Number != 2 || rules[1].Number != 1 {
		t.Fatalf("execution/display order mixed: %+v", rules)
	}
	digest := RulesDigest(rules)
	rules[0].Number = 77
	if RulesDigest(rules) != digest {
		t.Fatal("display number changed rule digest")
	}
	var implicit Config
	md, err = toml.Decode(`rules."q.x".content = "level = 'error'"
rules.b.content = "level = 'warn'"`, &implicit)
	if err != nil {
		t.Fatal(err)
	}
	implicit.ruleOrder = ruleDeclarationOrder(md)
	for _, r := range implicit.RuleSnapshot().Rules {
		if (r.ID == "q.x" && r.Number != 1) || (r.ID == "b" && r.Number != 2) {
			t.Fatalf("implicit declaration order lost: %+v", r)
		}
	}
}

func TestRuleNumbersSurviveEditsAndRestartUsesFileOrder(t *testing.T) {
	raw := `[rules.z]
content = "level = 'error'"
[rules.a]
content = "level = 'warn'"
`
	path := filepath.Join(t.TempDir(), "config.toml")
	err := os.WriteFile(path, []byte(raw), 0600)
	if err != nil {
		t.Fatal(err)
	}
	var c Config
	_, err = toml.Decode(raw, &c)
	if err != nil {
		t.Fatal(err)
	}
	store, err := c.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	check := func(want map[string]int) {
		t.Helper()
		for _, r := range store.Snapshot().Rules {
			if want[r.ID] != r.Number {
				t.Fatalf("number mismatch: %+v want %v", r, want)
			}
		}
	}
	check(map[string]int{"z": 1, "a": 2})
	rules := store.Snapshot().Rules
	rules = append(rules, Rule{ID: "new", Content: "level = 'info'", Number: 999})
	_, err = store.Apply(context.Background(), store.Snapshot().Version, rules, testGuard)
	if err != nil {
		t.Fatal(err)
	}
	check(map[string]int{"z": 1, "a": 2, "new": 3})
	rules = []Rule{{ID: "a", Content: "level = 'warn'"}, {ID: "new", Content: "level = 'info'"}, {ID: "last", Content: "level = 'debug'"}}
	_, err = store.Apply(context.Background(), store.Snapshot().Version, rules, testGuard)
	if err != nil {
		t.Fatal(err)
	}
	check(map[string]int{"a": 2, "new": 3, "last": 4})
	var restarted Config
	_, err = restarted.OpenRuleStore(path)
	if err == nil {
		t.Fatal("expected conflict with empty startup configuration")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = toml.Decode(string(data), &restarted)
	if err != nil {
		t.Fatal(err)
	}
	reopened, err := restarted.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range reopened.Snapshot().Rules {
		if r.Number != map[string]int{"a": 1, "new": 2, "last": 3}[r.ID] {
			t.Fatalf("restart order: %+v", r)
		}
	}
}
