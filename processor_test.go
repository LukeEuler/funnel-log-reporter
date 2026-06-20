package flr

import (
	"strings"
	"testing"

	"github.com/LukeEuler/funnel/model"
)

type fakeEvent struct {
	values   map[string]string
	time     int64
	hitRules map[string]model.EventRule
}

func (e fakeEvent) KeyExist(key string) bool {
	_, ok := e.values[key]
	return ok
}

func (e fakeEvent) GetValueString(key string) (string, bool) {
	value, ok := e.values[key]
	return value, ok
}

func (e fakeEvent) ValueEqual(key string, value string) bool {
	actual, ok := e.values[key]
	return ok && actual == value
}

func (e fakeEvent) ValueContains(key string, value string) bool {
	actual, ok := e.values[key]
	return ok && strings.Contains(actual, value)
}

func (e fakeEvent) SetRule(model.Rule, bool) {}

func (e fakeEvent) Match(model.Rule) bool {
	return false
}

func (e fakeEvent) GetTime() int64 {
	return e.time
}

func (e fakeEvent) GetData() model.EventData {
	return e
}

func (e fakeEvent) GetHitRule() map[string]model.EventRule {
	return e.hitRules
}

func (e fakeEvent) GetMissRule() map[string]model.EventRule {
	return nil
}

func (e fakeEvent) Valid() bool {
	return true
}

type fakeRule struct {
	id       string
	content  string
	duration int64
	times    int
}

func (r fakeRule) GetUniqueID() string {
	return r.id
}

func (r fakeRule) GetName() string {
	return r.id
}

func (r fakeRule) GetContent() string {
	return r.content
}

func (r fakeRule) GetLevel() int {
	return 0
}

func (r fakeRule) IsMutex() bool {
	return false
}

func (r fakeRule) GetStart() int64 {
	return 0
}

func (r fakeRule) GetEnd() int64 {
	return 0
}

func (r fakeRule) GetDuration() int64 {
	return r.duration
}

func (r fakeRule) GetTimes() int {
	return r.times
}

func TestGroupLogsAppendsRuleInfoFromLastGroupEvent(t *testing.T) {
	p := &Processor{}
	events := []model.Event{
		fakeEvent{
			values: map[string]string{
				"service": "api",
				"message": "first",
			},
			time: 1,
			hitRules: map[string]model.EventRule{
				"z": fakeRule{id: "z", content: "first rule", duration: 50, times: 1},
			},
		},
		fakeEvent{
			values: map[string]string{
				"service": "api",
				"message": "last",
			},
			time: 2,
			hitRules: map[string]model.EventRule{
				"b": fakeRule{id: "b", content: "later rule", duration: 3000, times: 30},
				"a": fakeRule{id: "a", content: "stable first rule", duration: 1500, times: 20},
			},
		},
	}

	content, ok := p.groupLogs(events, [][]string{{"service"}}, []string{"message"})
	if !ok {
		t.Fatal("expected group logs to be generated")
	}

	assertContains(t, content, "[api] errors 2\n")
	assertContains(t, content, "message: last\n")
	assertContains(t, content, "rule: stable first rule\n")
	assertContains(t, content, "threshold: 20次/25分钟\n")
	if strings.Contains(content, "rule: first rule\n") {
		t.Fatalf("expected rule info from last event only, got:\n%s", content)
	}
}

func TestGroupLogsSkipsRuleInfoWhenLastGroupEventHasNoHitRule(t *testing.T) {
	p := &Processor{}
	events := []model.Event{
		fakeEvent{
			values: map[string]string{
				"service": "api",
				"message": "first",
			},
			time: 1,
			hitRules: map[string]model.EventRule{
				"a": fakeRule{id: "a", content: "first rule", duration: 60, times: 2},
			},
		},
		fakeEvent{
			values: map[string]string{
				"service": "api",
				"message": "last",
			},
			time:     2,
			hitRules: nil,
		},
	}

	content, ok := p.groupLogs(events, [][]string{{"service"}}, []string{"message"})
	if !ok {
		t.Fatal("expected group logs to be generated")
	}

	assertContains(t, content, "message: last\n")
	if strings.Contains(content, "rule:") || strings.Contains(content, "threshold:") {
		t.Fatalf("expected no rule info for last event without hit rule, got:\n%s", content)
	}
}

func TestFormatRuleDuration(t *testing.T) {
	cases := map[int64]string{
		50:    "50秒",
		100:   "100秒",
		1500:  "25分钟",
		7200:  "2小时",
		86400: "24小时",
	}

	for input, expected := range cases {
		actual := formatRuleDuration(input)
		if actual != expected {
			t.Fatalf("formatRuleDuration(%d) = %q, want %q", input, actual, expected)
		}
	}
}

func assertContains(t *testing.T, text, want string) {
	t.Helper()
	if !strings.Contains(text, want) {
		t.Fatalf("expected content to contain %q, got:\n%s", want, text)
	}
}
