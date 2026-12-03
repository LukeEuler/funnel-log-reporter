package dump

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

func TestRange(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.FixedZone("CST", 8*3600))
	start, end, err := Range("", "", 3600, now)
	if err != nil || end != now.UnixMilli() || end-start != 3600000 {
		t.Fatalf("default range: %d %d %v", start, end, err)
	}
	start, end, err = Range("2026-12-03T10:00:00+08:00", "2026-12-03T11:00:00+08:00", 0, now)
	if err != nil || end-start != 3600000 {
		t.Fatalf("explicit range: %v", err)
	}
	for _, tc := range [][3]string{{"x", "", "missing"}, {"", "x", "missing"}, {"x", "y", "invalid"}, {"2026-12-03T11:00:00Z", "2026-12-03T10:00:00Z", "reverse"}} {
		_, _, err = Range(tc[0], tc[1], 3600, now)
		if err == nil {
			t.Errorf("expected error: %s", tc[2])
		}
	}
	_, _, err = Range("", "", 0, now)
	if err == nil {
		t.Fatal("zero duration accepted")
	}
}

// The table exercises the complete export lifecycle for each failure mode.
//
//nolint:gocognit,gocyclo
func TestRun(t *testing.T) {
	for _, mode := range []string{"success", "http-error", "partial", "truncated", "missing-source", "timeout", "empty"} {
		t.Run(mode, func(t *testing.T) {
			pages, clears := 0, 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("X-Elastic-Product", "Elasticsearch")
				w.Header().Set("Content-Type", "application/json")
				if r.Method == http.MethodDelete {
					clears++
					_, _ = fmt.Fprint(w, `{"succeeded":true}`)
					return
				}
				if r.URL.Path == "/" {
					_, _ = fmt.Fprint(w, `{"version":{"number":"7.17.7"},"tagline":"You Know, for Search"}`)
					return
				}
				pages++
				if pages == 1 {
					if r.URL.Path != "/logs-*/_search" {
						t.Errorf("path = %s", r.URL.Path)
					}
					if r.URL.Query().Get("size") != "1" || r.URL.Query().Get("scroll") == "" {
						t.Errorf("pagination absent: %s", r.URL.RawQuery)
					}
					user, pass, ok := r.BasicAuth()
					if !ok || user != "test-user" || pass != "test-pass" {
						t.Error("missing configured authentication")
					}
					var body map[string]any
					decodeErr := json.NewDecoder(r.Body).Decode(&body)
					if decodeErr != nil {
						t.Error(decodeErr)
					}
					encoded, _ := json.Marshal(body)
					for _, want := range []string{`"terms":{"service":["api"]}`, `"gt":`, `"lte":`, `"timestamp"`} {
						if !strings.Contains(string(encoded), want) {
							t.Errorf("query missing %s: %s", want, encoded)
						}
					}
				} else if r.URL.Path != "/_search/scroll" {
					t.Errorf("unexpected path %s", r.URL.Path)
				}
				if mode == "http-error" && pages == 2 {
					w.WriteHeader(500)
					_, _ = fmt.Fprint(w, `{"error":"failed"}`)
					return
				}
				failed := 0
				if mode == "partial" {
					failed = 1
				}
				hits := `[]`
				if pages < 3 && (mode != "truncated" || pages != 2) {
					hits = fmt.Sprintf(`[{"_source":{"timestamp":%d,"message":"line\ntext"}}]`, pages)
				}
				total := 2
				if mode == "empty" {
					hits = `[]`
					total = 0
				}
				if mode == "missing-source" {
					hits = `[{"_id":"missing"}]`
				}
				_, _ = fmt.Fprintf(w, `{"_scroll_id":"page-%d","timed_out":%t,"_shards":{"failed":%d},"hits":{"total":{"value":%d,"relation":"eq"},"hits":%s}}`, pages, mode == "timeout", failed, total, hits)
			}))
			defer server.Close()
			conf := &config.Config{Duration: 3600, Hi: true}
			conf.Es.Address = []string{server.URL}
			conf.Es.Username = "test-user"
			conf.Es.Password = "test-pass"
			conf.Es.Index = "logs-*"
			conf.Es.Size = 1
			conf.Es.RangeTimeName = "timestamp"
			conf.Es.Term = append(conf.Es.Term, struct {
				Key    string   `toml:"key"`
				Values []string `toml:"values"`
			}{Key: "service", Values: []string{"api"}})
			conf.Ding.Enable = true
			conf.Ding.URL = server.URL + "/unexpected-notification"
			conf.Lark.Enable = true
			conf.Lark.URL = server.URL + "/unexpected-notification"
			dir := t.TempDir()
			out := filepath.Join(dir, "logs.jsonl")
			count, err := Run(context.Background(), conf, "", "", out, time.Now())
			if mode == "success" || mode == "empty" {
				expected := 2
				if mode == "empty" {
					expected = 0
				}
				if err != nil || count != expected {
					t.Fatalf("count=%d err=%v", count, err)
				}
				data, err := os.ReadFile(out)
				if err != nil {
					t.Fatal(err)
				}
				lines := strings.Split(strings.TrimSpace(string(data)), "\n")
				if mode == "empty" {
					lines = nil
					if len(data) != 0 {
						t.Fatal("expected empty file")
					}
				}
				if len(lines) != expected {
					t.Fatalf("expected 2 JSONL lines: %s", data)
				}
				for _, line := range lines {
					if !json.Valid([]byte(line)) {
						t.Errorf("invalid JSONL: %s", line)
					}
				}
				_, err = Run(context.Background(), conf, "", "", out, time.Now())
				if err == nil {
					t.Error("overwrote existing file")
				}
			} else {
				if err == nil {
					t.Fatal("expected error")
				}
				_, err = os.Stat(out)
				if !os.IsNotExist(err) {
					t.Error("partial output published")
				}
			}
			matches, _ := filepath.Glob(filepath.Join(dir, ".flr-dump-*"))
			if len(matches) != 0 {
				t.Error("temporary file leaked")
			}
			if clears != 1 {
				t.Errorf("clear scroll calls = %d", clears)
			}
		})
	}
}
