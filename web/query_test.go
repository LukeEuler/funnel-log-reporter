package web

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/BurntSushi/toml"
	"github.com/tidwall/gjson"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/source"
)

func testService(t *testing.T) *Service {
	t.Helper()
	conf := &config.Config{}
	_, err := toml.Decode(`duration_s = 3600
 time_key = ["time"]
 show_keys = ["level", "message"]
 [es]
 size = 1
 range_time_name = "@timestamp"
 username = "DO_NOT_EXPOSE_USER"
 password = "DO_NOT_EXPOSE_PASSWORD"
 [rules.errors]
 name = "错误"
 content = "level = 'error'"
 duration = 60
 times = 1
 [rules.warnings]
 name = "警告"
 content = "level = 'warn'"
 duration = 60
 times = 10
 `, conf)
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)
	var lines []string
	for i, level := range []string{"error", "error", "warn", "info"} {
		at := base.Add(time.Duration(i) * time.Second).Format(time.RFC3339Nano)
		data, err := json.Marshal(map[string]string{"@timestamp": at, "time": at, "level": level, "message": fmt.Sprintf("message %d <script>alert(1)</script>", i)})
		if err != nil {
			t.Fatal(err)
		}
		lines = append(lines, string(data))
	}
	path := filepath.Join(t.TempDir(), "mock.jsonl")
	err = os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0600)
	if err != nil {
		t.Fatal(err)
	}
	file, err := source.OpenJSONL(path, "@timestamp")
	if err != nil {
		t.Fatal(err)
	}
	return New(conf, file)
}
func defaultQuery(s *Service) Query {
	m := s.Metadata()
	return Query{Start: m.Start, End: m.End, Page: 1, PageSize: 25}
}

// This integration case checks that sequential display filters preserve engine results.
//
//nolint:gocyclo
func TestQueryColorsAndFilters(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	result, err := s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	if result.Computed != 4 || result.Total != 4 || result.Counts != (Counts{Unmatched: 1, Pending: 1, Hit: 2}) {
		t.Fatalf("unexpected result: %+v", result)
	}
	q.Keyword = "message 0"
	filtered, err := s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	if filtered.Total != 1 || filtered.Rows[0].State != "hit" || filtered.Computed != 4 {
		t.Fatalf("filter changed engine state: %+v", filtered)
	}
	q.Keyword = ""
	q.Rule = "errors"
	q.State = "unmatched"
	filtered, err = s.Query(q)
	if err != nil || filtered.Total != 2 {
		t.Fatalf("unmatched rule filter: %+v %v", filtered, err)
	}
	q.Rule = ""
	q.State = ""
	q.Filters = []Filter{{Field: "level", Op: "eq", Values: []string{"error", "warn"}}}
	q.PageSize = 1
	filtered, err = s.Query(q)
	if err != nil || filtered.Total != 3 || len(filtered.Rows) != 1 {
		t.Fatalf("pagination/OR filter: %+v %v", filtered, err)
	}
	sum := 0
	for _, b := range filtered.Buckets {
		sum += b.Hit + b.Pending + b.Unmatched
	}
	if sum != 3 {
		t.Fatalf("histogram counted page only: %d", sum)
	}
	q.Filters = append(q.Filters, Filter{Field: "message", Op: "contains", Values: []string{"message 2"}})
	filtered, err = s.Query(q)
	if err != nil || filtered.Total != 1 || filtered.Counts.Pending != 1 {
		t.Fatalf("AND filter: %+v %v", filtered, err)
	}
	q.Filters = []Filter{{Field: "level", Op: "ne", Values: []string{"error"}}}
	filtered, err = s.Query(q)
	if err != nil || filtered.Total != 2 {
		t.Fatalf("not equal: %+v %v", filtered, err)
	}
}
func TestMetadataAndHTTP(t *testing.T) {
	s := testService(t)
	m := s.Metadata()
	if m.Source != "Mock" || len(m.Rules) != 2 || m.Empty {
		t.Fatalf("metadata: %+v", m)
	}
	h := s.Handler()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/meta", nil))
	if strings.Contains(w.Body.String(), "DO_NOT_EXPOSE") {
		t.Fatal("metadata exposed credentials")
	}
	paths := []string{"/"}
	walkErr := fs.WalkDir(assets, "dist", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.IsDir() && path != "dist/index.html" {
			paths = append(paths, strings.TrimPrefix(path, "dist"))
		}
		return nil
	})
	if walkErr != nil {
		t.Fatal(walkErr)
	}
	for _, path := range paths {
		w = httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != 200 || w.Body.Len() == 0 {
			t.Errorf("%s: status %d, bytes %d", path, w.Code, w.Body.Len())
		}
	}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/assets/missing.js", nil))
	if w.Code != http.StatusNotFound {
		t.Fatalf("missing asset: %d", w.Code)
	}
	q := defaultQuery(s)
	body, err := json.Marshal(q)
	if err != nil {
		t.Fatal(err)
	}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/query", strings.NewReader(string(body))))
	if w.Code != 200 {
		t.Fatalf("query status %d: %s", w.Code, w.Body)
	}
	for _, body := range []string{`{}`, `{"unknown":1}`, `{} {}`, `not-json`} {
		w = httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/query", strings.NewReader(body)))
		if w.Code != 400 {
			t.Errorf("invalid body status %d", w.Code)
		}
	}
	s.busy <- struct{}{}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/query", strings.NewReader(string(body))))
	<-s.busy
	if w.Code != 429 {
		t.Fatalf("expected busy status, got %d", w.Code)
	}
}
func TestQueryValidation(t *testing.T) {
	s := testService(t)
	for _, change := range []func(*Query){func(q *Query) { q.End = q.Start }, func(q *Query) { q.End = q.Start + maxRange + 1 }, func(q *Query) { q.Page = 0 }, func(q *Query) { q.PageSize = 501 }, func(q *Query) { q.Rule = "missing" }, func(q *Query) { q.State = "invalid" }, func(q *Query) { q.Filters = []Filter{{Field: "level", Op: "bad", Values: []string{"error"}}} }} {
		q := defaultQuery(s)
		change(&q)
		_, err := s.Query(q)
		if err == nil {
			t.Fatalf("invalid query accepted: %+v", q)
		}
	}
}

func TestThresholdAndOverlappingRules(t *testing.T) {
	s := testService(t)
	s.conf.Rules["warnings"].Content = "level = 'error'"
	q := defaultQuery(s)
	result, err := s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range result.Rows {
		if row.Rules["errors"] == stateHit && (row.State != stateHit || row.Rules["warnings"] != statePending) {
			t.Fatalf("incorrect multi-rule state: %+v", row)
		}
	}
	q.Rule = "warnings"
	q.State = statePending
	result, err = s.Query(q)
	if err != nil || result.Total != 2 {
		t.Fatalf("per-rule coloring: %+v %v", result, err)
	}
	s.conf.Rules["errors"].Times = 2
	q.Rule = "errors"
	result, err = s.Query(q)
	if err != nil || result.Counts.Hit != 0 || result.Counts.Pending != 2 {
		t.Fatalf("threshold equality must remain pending: %+v %v", result, err)
	}
}

func TestMergedFieldFiltersAndUnicode(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	q.Filters = []Filter{{Field: "level", Op: "eq", Values: []string{"error"}}, {Field: "level", Op: "eq", Values: []string{"warn"}}}
	result, err := s.Query(q)
	if err != nil || result.Total != 3 {
		t.Fatalf("same field OR failed: %+v %v", result, err)
	}
	if !matchesKeyword(gjson.Parse(`{"nested":{"message":"\u65e5\u5fd7"}}`), "日志") {
		t.Fatal("escaped unicode keyword not decoded")
	}
}

func TestConcurrentWebAndAlertEvaluation(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	raw, err := s.input.GetMessageByRange(q.Start, q.End, s.conf.ToEsConfig())
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			_, queryErr := s.Query(q)
			if queryErr != nil {
				t.Error(queryErr)
			}
		})
		wg.Go(func() {
			_, evalErr := flr.Evaluate(raw, s.conf)
			if evalErr != nil {
				t.Error(evalErr)
			}
		})
	}
	wg.Wait()
}

func TestQueryCanceled(t *testing.T) {
	s := testService(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := s.QueryContext(ctx, defaultQuery(s))
	if err != context.Canceled {
		t.Fatalf("expected canceled query, got %v", err)
	}
}

func TestFieldExistenceDisplayFilter(t *testing.T) {
	for _, tc := range []struct {
		data string
		want bool
	}{
		{`{"request":{"id":42}}`, true},
		{`{"request":{"id":0}}`, true},
		{`{"request":{"id":""}}`, true},
		{`{"request":{}}`, false},
		{`{}`, false},
	} {
		q := Query{Filters: []Filter{{Field: "request.id", Op: "exists", Values: []string{""}}}}
		if got := matches(Row{Data: []byte(tc.data)}, q); got != tc.want {
			t.Errorf("data %s: got %v want %v", tc.data, got, tc.want)
		}
	}
}

func TestMockSecondRangeIncludesFirstAndLastLogs(t *testing.T) {
	for _, stamps := range [][]string{
		{"2026-12-03T10:00:00.000Z", "2026-12-03T10:00:02.999Z"},
		{"2026-12-03T10:00:00.100Z", "2026-12-03T10:00:00.900Z"},
		{"2026-12-03T10:00:00.000Z"},
	} {
		t.Run(strings.Join(stamps, ","), func(t *testing.T) {
			s := testService(t)
			var lines []string
			for _, at := range stamps {
				lines = append(lines, fmt.Sprintf(`{"@timestamp":%q,"time":%q,"level":"info"}`, at, at))
			}
			path := filepath.Join(t.TempDir(), "seconds.jsonl")
			err := os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0600)
			if err != nil {
				t.Fatal(err)
			}
			s.input, err = source.OpenJSONL(path, "@timestamp")
			if err != nil {
				t.Fatal(err)
			}
			m := s.Metadata()
			first, err := time.Parse(time.RFC3339Nano, stamps[0])
			if err != nil {
				t.Fatal(err)
			}
			last, err := time.Parse(time.RFC3339Nano, stamps[len(stamps)-1])
			if err != nil {
				t.Fatal(err)
			}
			if m.Start%1000 != 0 || m.End%1000 != 0 || m.Start >= first.UnixMilli() || m.End < last.UnixMilli() {
				t.Fatalf("invalid bounds %+v", m)
			}
			result, err := s.Query(defaultQuery(s))
			if err != nil {
				t.Fatal(err)
			}
			if result.Total != len(stamps) {
				t.Fatalf("lost boundary logs: %d want %d", result.Total, len(stamps))
			}
		})
	}
}

func TestQuerySelectedRules(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	for _, tc := range []struct {
		ids    []string
		counts Counts
	}{
		{[]string{"warnings"}, Counts{Unmatched: 3, Pending: 1}},
		{[]string{"errors", "warnings"}, Counts{Unmatched: 1, Pending: 1, Hit: 2}},
		{nil, Counts{Unmatched: 1, Pending: 1, Hit: 2}},
	} {
		q.Rules = tc.ids
		got, err := s.Query(q)
		if err != nil || got.Counts != tc.counts {
			t.Fatalf("rules %v: counts %+v, error %v", tc.ids, got.Counts, err)
		}
		if len(tc.ids) == 1 {
			for _, row := range got.Rows {
				if _, ok := row.Rules["errors"]; ok {
					t.Fatal("unselected rule was evaluated")
				}
			}
		}
	}
	q.Rules = []string{"errors", "missing"}
	_, err := s.Query(q)
	if err == nil {
		t.Fatal("unknown selected rule accepted")
	}
}
