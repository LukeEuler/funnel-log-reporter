package flr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/BurntSushi/toml"

	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/es"
)

type ruleTestSource struct{ next []json.RawMessage }

func (s *ruleTestSource) GetMessageByRange(_, _ int64, _ *es.Config) ([]json.RawMessage, error) {
	out := s.next
	s.next = nil
	return out, nil
}

//nolint:gocyclo // Verify cache, watermark, group and notification state as one transaction.
func TestApplyRulesRebasesCacheWithoutNotifications(t *testing.T) {
	text := `duration_s=60
time_key=["time"]
group_keys=[["service"]]
show_keys=["message"]
[es]
range_time_name="time"
size=100
[rules.a]
content="level = 'error'"
times=100
duration=60
`
	path := filepath.Join(t.TempDir(), "config.toml")
	err := os.WriteFile(path, []byte(text), 0600)
	if err != nil {
		t.Fatal(err)
	}
	conf := &config.Config{}
	_, err = toml.Decode(text, conf)
	if err != nil {
		t.Fatal(err)
	}
	store, err := conf.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	old := config.Conf
	config.Conf = conf
	t.Cleanup(func() { config.Conf = old })
	input := &ruleTestSource{}
	p, err := NewProcessorWithSource(input)
	if err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { calls.Add(1); _, _ = w.Write([]byte(`{"code":0}`)) }))
	defer server.Close()
	p.consumer.SetLark(server.URL, "")
	now := time.Now().Truncate(time.Second)
	raw := func(at time.Time) json.RawMessage {
		return json.RawMessage(fmt.Sprintf(`{"time":%q,"level":"error","service":"demo","message":"synthetic"}`, at.UTC().Format(time.RFC3339)))
	}
	p.lastMessages = []json.RawMessage{raw(now.Add(-4 * time.Second)), raw(now.Add(-3 * time.Second))}
	p.lastGroupEventsRecord = map[string]int64{"existing": 123}
	whispered := p.lastWhisper
	rules := []config.Rule{{ID: "a", Content: "level = 'error'", Duration: 60, Times: 0}}
	result, err := store.Apply(context.Background(), store.Snapshot().Version, rules, p.ApplyRules)
	if err != nil || result.Recomputed != 2 || calls.Load() != 0 || p.lastLogs != 2 || p.lastEventTime != now.Add(-3*time.Second).Unix() || p.lastGroupEventsRecord["existing"] != 123 || !p.lastWhisper.Equal(whispered) {
		t.Fatalf("silent rebase failed: %+v %v %+v", result, err, p)
	}
	p.work()
	if calls.Load() != 0 {
		t.Fatal("cached logs replayed")
	}
	input.next = []json.RawMessage{raw(now.Add(-time.Second))}
	p.work()
	if calls.Load() != 1 {
		t.Fatalf("new log not notified: %d", calls.Load())
	}
	// Removing alert eligibility is a silent baseline update, not recovery mail.
	rules[0].Times = 100
	_, err = store.Apply(context.Background(), store.Snapshot().Version, rules, p.ApplyRules)
	if err != nil {
		t.Fatal(err)
	}
	p.work()
	if calls.Load() != 1 || p.lastLogs != 0 {
		t.Fatal("rule application triggered recovery notification")
	}
	previousTime, previousCount := p.lastEventTime, p.lastLogs
	_, err = p.ApplyRules([]config.Rule{}, func() error { return errors.New("disk failure") })
	if err == nil || p.lastEventTime != previousTime || p.lastLogs != previousCount || calls.Load() != 1 {
		t.Fatal("failed commit changed dedup state")
	}
	target, err := config.NewRuleHistoryReader(path).Get(result.Version)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.Rollback(context.Background(), store.Snapshot().Version, target.Version, target.Digest, p.ApplyRules, func(_ []config.Rule) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	p.work()
	if calls.Load() != 1 || p.lastLogs != 3 {
		t.Fatal("rollback replayed cache or failed to recalculate it")
	}
}
