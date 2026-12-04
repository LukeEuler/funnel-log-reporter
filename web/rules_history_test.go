package web

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

func rollbackRequest(t *testing.T, s *Service, body map[string]any, origin string) *httptest.ResponseRecorder {
	t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "http://localhost/api/rules/rollback", strings.NewReader(string(data)))
	req.Header.Set("Content-Type", "application/json")
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, req)
	return w
}
func TestHistoryAndRollbackHTTP(t *testing.T) {
	s := writableService(t)
	baseline := s.conf.RuleSnapshot()
	rules := append([]Rule{}, baseline.Rules...)
	rules[0].Times = 100
	_, err := s.conf.RuleStore().Apply(context.Background(), baseline.Version, rules, s.guard)
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/rules/history", "/api/rules/history/" + baseline.Version} {
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != 200 || strings.Contains(w.Body.String(), "DO_NOT_EXPOSE") || strings.Contains(w.Body.String(), "file_hash") {
			t.Fatalf("public history: %d %s", w.Code, w.Body)
		}
	}
	body := map[string]any{"base_version": s.Metadata().Version, "target_version": baseline.Version, "target_digest": config.RulesDigest(baseline.Rules)}
	w := rollbackRequest(t, s, body, "http://other.example")
	if w.Code != 403 {
		t.Fatalf("origin: %d", w.Code)
	}
	w = rollbackRequest(t, s, body, "http://localhost")
	if w.Code != 200 {
		t.Fatalf("rollback: %d %s", w.Code, w.Body)
	}
	if config.RulesDigest(s.conf.RuleSnapshot().Rules) != config.RulesDigest(baseline.Rules) {
		t.Fatal("did not restore baseline")
	}
	w = rollbackRequest(t, s, body, "")
	if w.Code != 409 {
		t.Fatalf("stale: %d %s", w.Code, w.Body)
	}
	body["rules"] = []Rule{}
	w = rollbackRequest(t, s, body, "")
	if w.Code != 400 {
		t.Fatal("accepted client-supplied history rules")
	}
	delete(body, "rules")
	s.conf.Web.RulesWriteEnable = false
	w = rollbackRequest(t, s, body, "")
	if w.Code != 403 {
		t.Fatal("write disabled accepted rollback")
	}
	w = httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/rules/history", nil))
	if w.Code != 200 {
		t.Fatal("write disabled prevented read")
	}
}
func TestHistoryInvalidTargetAndBusyRollback(t *testing.T) {
	s := writableService(t)
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/rules/history/not-a-version", nil))
	if w.Code != 409 {
		t.Fatalf("invalid target: %d", w.Code)
	}
	s.busy <- struct{}{}
	w = rollbackRequest(t, s, map[string]any{}, "")
	<-s.busy
	if w.Code != 429 {
		t.Fatalf("busy: %d", w.Code)
	}
	plain := testService(t)
	w = httptest.NewRecorder()
	plain.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/rules/history", nil))
	if w.Code != 404 {
		t.Fatal("unconfigured reader should not use client paths")
	}
}
