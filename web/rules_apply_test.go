package web

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/BurntSushi/toml"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/es"
)

func writableService(t *testing.T) *Service {
	t.Helper()
	s := testService(t)
	data, err := toml.Marshal(s.conf)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "config.toml")
	err = os.WriteFile(path, data, 0600)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.conf.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	s.conf.Web.RulesWriteEnable = true
	s.SetRuleHistory(config.NewRuleHistoryReader(path))
	s.SetRuleGuard(func(_ []config.Rule, commit func() error) (int, error) { return 4, commit() })
	return s
}
func applyRequest(t *testing.T, s *Service, base, origin string) *httptest.ResponseRecorder {
	t.Helper()
	data, err := json.Marshal(map[string]any{"base_version": base, "rules": s.Metadata().Rules})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "http://localhost/api/rules/apply", strings.NewReader(string(data)))
	req.Header.Set("Content-Type", "application/json")
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	return w
}
func TestRuleApplyHTTPGateConflictAndOrigin(t *testing.T) {
	s := writableService(t)
	base := s.Metadata().Version
	w := applyRequest(t, s, base, "https://other.example")
	if w.Code != 403 {
		t.Fatalf("cross origin: %d", w.Code)
	}
	w = applyRequest(t, s, base, "http://localhost")
	if w.Code != 200 {
		t.Fatalf("apply: %d %s", w.Code, w.Body)
	}
	w = applyRequest(t, s, base, "")
	if w.Code != 409 {
		t.Fatalf("stale: %d %s", w.Code, w.Body)
	}
	s.conf.Web.RulesWriteEnable = false
	w = applyRequest(t, s, s.Metadata().Version, "")
	if w.Code != 403 {
		t.Fatalf("disabled: %d", w.Code)
	}
}

type switchSource struct {
	once  sync.Once
	apply func()
}

func (s *switchSource) GetMessageByRange(_, _ int64, _ *es.Config) ([]json.RawMessage, error) {
	s.once.Do(s.apply)
	return []json.RawMessage{json.RawMessage(`{"@timestamp":"2026-12-03T10:00:00Z","time":"2026-12-03T10:00:00Z","level":"error"}`)}, nil
}
func TestQueryCapturesOneRuleVersionBeforeIO(t *testing.T) {
	s := writableService(t)
	base := s.Metadata().Version
	q := defaultQuery(s)
	s.input = &switchSource{apply: func() {
		_, err := s.conf.RuleStore().Apply(context.Background(), base, []Rule{}, s.guard)
		if err != nil {
			t.Error(err)
		}
	}}
	r, err := s.Query(q)
	if err != nil || r.Version != base || r.Counts.Pending != 1 || len(r.Rules) != 2 || len(r.RuleDefinitions) != 2 {
		t.Fatalf("mixed rule snapshots: %+v %v", r, err)
	}
	after, err := s.Query(q)
	if err != nil || after.Version == base || after.Counts.Unmatched != 1 || len(after.Rules) != 0 || len(after.RuleDefinitions) != 0 {
		t.Fatalf("new snapshot not visible: %+v %v", after, err)
	}
}

func TestConcurrentRuleApplicationQueryPreviewAndAlert(t *testing.T) {
	s := writableService(t)
	q := defaultQuery(s)
	old := config.Conf
	config.Conf = s.conf
	p, err := flr.NewProcessorWithSource(s.input)
	if err != nil {
		t.Fatal(err)
	}
	s.SetRuleGuard(p.ApplyRules)
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() { defer close(done); p.Loop(stop) }()
	t.Cleanup(func() { close(stop); <-done; config.Conf = old })
	draft := s.Metadata().Rules
	var wg sync.WaitGroup
	wg.Go(func() {
		for i := range 12 {
			rules := s.Metadata().Rules
			rules[0].Times = i % 2
			_, applyErr := s.conf.RuleStore().Apply(context.Background(), s.Metadata().Version, rules, s.guard)
			if applyErr != nil {
				t.Error(applyErr)
			}
		}
	})
	for range 3 {
		wg.Go(func() {
			for range 12 {
				r, queryErr := s.Query(q)
				if queryErr != nil || r.Computed != 4 || r.Counts.Hit+r.Counts.Pending+r.Counts.Unmatched != 4 {
					t.Errorf("query during update: %+v %v", r, queryErr)
				}
			}
		})
		wg.Go(func() {
			for range 12 {
				r, previewErr := s.PreviewContext(context.Background(), PreviewRequest{q, draft})
				if previewErr != nil || r.Computed != 4 || r.Before.Hit+r.Before.Pending+r.Before.Unmatched != 4 {
					t.Errorf("preview during update: %+v %v", r, previewErr)
				}
			}
		})
	}
	wg.Wait()
}
