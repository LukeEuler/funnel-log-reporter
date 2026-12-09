package web

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/es"
)

func TestRuleSyntaxWithoutLogs(t *testing.T) {
	for _, content := range []string{"", "level =", "level = 'error' garbage", "level = 'error' @", "(level +", "level = 'unclosed", "level + )"} {
		v := ValidateRules([]Rule{{ID: "a", Content: content}})
		if v.Valid || len(v.Errors) == 0 || v.Errors[0].Field != "content" || v.Errors[0].Line < 1 {
			t.Errorf("invalid syntax accepted or no position: %q %+v", content, v)
		}
	}
	for _, content := range []string{"level +", "!(level = 'error') | message > 'hello'", "a.b = 'x' & level +"} {
		if v := ValidateRules([]Rule{{ID: "a", Content: content}}); !v.Valid {
			t.Errorf("valid zero-valued rule rejected: %+v", v)
		}
	}
	for _, rules := range [][]Rule{nil, {{ID: "a", Content: "x +"}, {ID: "a", Content: "x +"}}, {{ID: "", Content: "x +"}}, {{ID: "a", Content: "x +", Start: 2, End: 1}}, {{ID: "a", Content: "x +", Duration: -1}}, {{ID: "a", Content: "x +", Times: -1}}} {
		if ValidateRules(rules).Valid {
			t.Errorf("invalid fields accepted: %+v", rules)
		}
	}
	if !ValidateRules([]Rule{}).Valid {
		t.Fatal("empty array should be a valid rule set")
	}
}

type countedInput struct {
	raw   []json.RawMessage
	calls int
}

func (c *countedInput) GetMessageByRange(_, _ int64, _ *es.Config) ([]json.RawMessage, error) {
	c.calls++
	return c.raw, nil
}

//nolint:gocyclo // Exercise pairing, filtering and immutability against one shared fixture.
func TestPreviewSingleReadDuplicateIdentityAndNoMutation(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	raw, err := s.input.GetMessageByRange(q.Start, q.End, s.conf.ToEsConfig())
	if err != nil {
		t.Fatal(err)
	}
	// Deliberately reverse order and duplicate identical bytes at the same time.
	input := &countedInput{raw: []json.RawMessage{raw[3], raw[0], raw[0], raw[2], raw[1]}}
	s.input = input
	base := s.Metadata().Rules
	original, _ := json.Marshal(s.conf)
	draft := append([]Rule{}, base...)
	for i := range draft {
		if draft[i].ID == "errors" {
			draft[i].Times = 3
		}
		if draft[i].ID == "warnings" {
			draft[i].Content = "level = 'info'"
			draft[i].Times = 0
		}
	}
	for n := 1; n <= 2; n++ {
		r, err := s.PreviewContext(context.Background(), PreviewRequest{q, draft})
		if err != nil {
			t.Fatal(err)
		}
		if input.calls != n || r.Computed != 5 || r.Before.Hit != 3 || r.After.Pending != 3 || r.After.Hit != 1 || r.Changed != 5 {
			t.Fatalf("comparison: %+v calls %d", r, input.calls)
		}
		seen := map[int]bool{}
		for _, pair := range r.Rows {
			if seen[pair.ID] || !reflect.DeepEqual(pair.After.Data, input.raw[pair.ID]) || !reflect.DeepEqual(pair.Before.Data, pair.After.Data) {
				t.Fatalf("identity mismatch: %+v", pair)
			}
			seen[pair.ID] = true
		}
		if r.BaseVersion != ruleVersion(base) {
			t.Fatal("incorrect baseline")
		}
	}
	now, _ := json.Marshal(s.conf)
	if string(now) != string(original) {
		t.Fatal("preview modified configuration")
	}
	q.State = statePending
	q.PageSize = 1
	r, err := s.PreviewContext(context.Background(), PreviewRequest{q, draft})
	if err != nil || r.Total != 3 || len(r.Rows) != 1 || r.Before.Hit != 3 {
		t.Fatalf("post-evaluation filtering: %+v %v", r, err)
	}
}
func TestPreviewMutexThresholdTimeAndEmptyDraft(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	draft := []Rule{{ID: "first", Content: "level = 'error'", Duration: 60, Times: 2, Level: 0, Mutex: true}, {ID: "second", Content: "level = 'error'", Duration: 60, Times: 0, Level: 1}}
	r, err := s.PreviewContext(context.Background(), PreviewRequest{q, draft})
	if err != nil || r.AfterRules["first"].Pending != 2 || r.AfterRules["second"].Hit != 0 {
		t.Fatalf("mutex/equality: %+v %v", r, err)
	}
	draft[0].Times = 1
	draft[0].Start = r.Rows[len(r.Rows)-1].After.Time / 1000
	draft[0].End = draft[0].Start + 1
	r, err = s.PreviewContext(context.Background(), PreviewRequest{q, draft})
	if err != nil || r.AfterRules["first"].Hit != 2 {
		t.Fatalf("inclusive time/strict threshold: %+v %v", r, err)
	}
	draft[0].End = draft[0].Start
	r, err = s.PreviewContext(context.Background(), PreviewRequest{q, draft})
	if err != nil || r.AfterRules["first"].Pending != 1 || r.AfterRules["second"].Hit != 1 {
		t.Fatalf("time boundary/mutex: %+v %v", r, err)
	}
	r, err = s.PreviewContext(context.Background(), PreviewRequest{q, []Rule{}})
	if err != nil || r.After.Unmatched != 4 {
		t.Fatalf("empty rules: %+v %v", r, err)
	}
}
func TestRuleHTTPValidationAndPreview(t *testing.T) {
	s := testService(t)
	h := s.Handler()
	for _, body := range []string{`{"rules":[{"id":"a","content":"x +","times":1.5}]}`, `{"rules":[]} {}`, `{"rules":[],"unknown":1}`} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/rules/validate", strings.NewReader(body)))
		if w.Code != 400 {
			t.Fatalf("invalid body: %d %s", w.Code, w.Body)
		}
	}
	for _, path := range []string{"/api/rules/validate", "/api/rules/preview"} {
		body := map[string]any{"rules": s.Metadata().Rules}
		if strings.HasSuffix(path, "preview") {
			body["query"] = defaultQuery(s)
		}
		raw, _ := json.Marshal(body)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, strings.NewReader(string(raw))))
		if w.Code != 200 || strings.Contains(w.Body.String(), "DO_NOT_EXPOSE") {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body)
		}
	}
	s.busy <- struct{}{}
	defer func() { <-s.busy }()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/rules/preview", strings.NewReader(`{"rules":[]}`)))
	if w.Code != 429 {
		t.Fatalf("busy: %d", w.Code)
	}
}
func TestConcurrentPreviewAndAlert(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	rules := s.Metadata().Rules
	raw, err := s.input.GetMessageByRange(q.Start, q.End, s.conf.ToEsConfig())
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			_, err := s.PreviewContext(context.Background(), PreviewRequest{q, rules})
			if err != nil {
				t.Error(err)
			}
		})
		wg.Go(func() {
			_, err := flr.Evaluate(raw, s.conf)
			if err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = s.PreviewContext(ctx, PreviewRequest{q, rules})
	if err != context.Canceled {
		t.Fatalf("cancellation: %v", err)
	}
}

func TestPreviewAllColorTransitions(t *testing.T) {
	cases := [][2]string{
		{stateUnmatched, stateUnmatched}, {stateUnmatched, statePending}, {stateUnmatched, stateHit},
		{statePending, stateUnmatched}, {statePending, statePending}, {statePending, stateHit},
		{stateHit, stateUnmatched}, {stateHit, statePending}, {stateHit, stateHit},
	}
	for _, states := range cases {
		before, after := states[0], states[1]
		t.Run(before+"_to_"+after, func(t *testing.T) {
			s := testService(t)
			q := defaultQuery(s)
			raw, err := s.input.GetMessageByRange(q.Start, q.End, s.conf.ToEsConfig())
			if err != nil {
				t.Fatal(err)
			}
			s.input = &countedInput{raw: raw[:1]}
			delete(s.conf.Rules, "warnings")
			rule := s.conf.Rules["errors"]
			rule.Times = 0
			if before == stateUnmatched {
				rule.Content = "level = 'info'"
			}
			if before == statePending {
				rule.Times = 1
			}
			draft := []Rule{{ID: "errors", Content: "level = 'error'", Duration: 60}}
			if after == stateUnmatched {
				draft[0].Content = "level = 'info'"
			}
			if after == statePending {
				draft[0].Times = 1
			}
			result, err := s.PreviewContext(context.Background(), PreviewRequest{q, draft})
			if err != nil {
				t.Fatal(err)
			}
			pair := result.Rows[0]
			if pair.Before.State != before || pair.After.State != after || pair.Changed != (before != after) {
				t.Fatalf("transition: %+v", pair)
			}
		})
	}
}

func TestPreviewDurationBoundaryAndInvalidEmptyWindow(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	raw, err := s.input.GetMessageByRange(q.Start, q.End, s.conf.ToEsConfig())
	if err != nil {
		t.Fatal(err)
	}
	s.input = &countedInput{raw: raw[:2]}
	for _, duration := range []int64{0, 1} {
		r, err := s.PreviewContext(context.Background(), PreviewRequest{q, []Rule{{ID: "a", Content: "level = 'error'", Duration: duration, Times: 1}}})
		if err != nil || r.After.Hit != 2 {
			t.Fatalf("inclusive/normalized duration: %+v %v", r, err)
		}
	}
	input := &countedInput{}
	s.input = input
	_, err = s.PreviewContext(context.Background(), PreviewRequest{q, []Rule{{ID: "a", Content: "level ="}}})
	if err == nil || input.calls != 0 {
		t.Fatal("invalid syntax should fail before source access")
	}
	r, err := s.PreviewContext(context.Background(), PreviewRequest{q, []Rule{{ID: "a", Content: "level +"}}})
	if err != nil || r.Computed != 0 || len(r.Rows) != 0 {
		t.Fatalf("valid empty window: %+v %v", r, err)
	}
}
