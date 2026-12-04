package flr

import (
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
	"github.com/LukeEuler/funnel-log-reporter/source"
)

func TestProcessorFileSourcePreservesNotifications(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.jsonl")
	err := os.WriteFile(path, []byte(`{"at":"2026-12-03T00:00:00Z"}`), 0600)
	if err != nil {
		t.Fatal(err)
	}
	input, err := source.OpenJSONL(path, "at")
	if err != nil {
		t.Fatal(err)
	}
	notifications := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		notifications++
		if r.Method != http.MethodPost {
			t.Errorf("unexpected method %s", r.Method)
		}
		_, _ = w.Write([]byte(`{"code":0}`))
	}))
	defer server.Close()
	old := config.Conf
	t.Cleanup(func() { config.Conf = old })
	conf := &config.Config{Hi: true}
	// This address fails during ES construction, proving that file input bypasses it.
	conf.Es.Address = []string{"://invalid"}
	conf.Lark.Enable = true
	conf.Lark.URL = server.URL
	config.Conf = conf
	p, err := NewProcessorWithSource(input)
	if err != nil {
		t.Fatal(err)
	}
	if p.producer != input {
		t.Fatal("file source was replaced")
	}
	if notifications != 1 {
		t.Fatalf("startup notifications=%d, want 1", notifications)
	}
	err = p.consumer.Send("test", "blue", "test", false)
	if err != nil || notifications != 2 {
		t.Fatalf("notification behavior changed: calls=%d err=%v", notifications, err)
	}
	_, err = NewProcessor()
	if err == nil {
		t.Fatal("default mode did not construct configured ES client")
	}
}

func TestAlignedMockAlertsWithOriginalThresholdSemantics(t *testing.T) {
	path := filepath.Join(t.TempDir(), "historical.jsonl")
	data := `{"@timestamp":"2020-01-01T00:00:00.500Z","event":{"time":"2020-01-01T00:00:00.500Z"},"level":"error","service":"demo","message":"synthetic"}` + "\n" + `{"@timestamp":"2020-01-01T00:00:01.500Z","event":{"time":"2020-01-01T00:00:01.500Z"},"level":"error","service":"demo","message":"synthetic"}`
	err := os.WriteFile(path, []byte(data), 0600)
	if err != nil {
		t.Fatal(err)
	}
	input, err := source.OpenJSONL(path, "@timestamp")
	if err != nil {
		t.Fatal(err)
	}
	conf := &config.Config{}
	_, err = toml.Decode(`duration_s=60
time_key=["event.time"]
group_keys=[["service"]]
show_keys=["message"]
[es]
range_time_name="@timestamp"
size=100
[rules.error]
content="level = 'error'"
duration=1
times=1
`, conf)
	if err != nil {
		t.Fatal(err)
	}
	old := config.Conf
	config.Conf = conf
	t.Cleanup(func() { config.Conf = old })
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { calls.Add(1); _, _ = fmt.Fprint(w, `{"code":0}`) }))
	defer server.Close()
	p, err := NewProcessorWithSource(input)
	if err != nil {
		t.Fatal(err)
	}
	p.consumer.SetLark(server.URL, "")
	p.work()
	if len(p.lastMessages) != 0 || calls.Load() != 0 {
		t.Fatal("original historical logs entered current window")
	}
	aligned, _, err := input.AlignTo(time.Now(), conf.TimeKey...)
	if err != nil {
		t.Fatal(err)
	}
	p.producer = aligned
	p.work()
	if len(p.lastMessages) != 2 || p.lastLogs != 2 || calls.Load() != 1 {
		t.Fatalf("aligned mock failed to alert: cached=%d valid=%d sent=%d", len(p.lastMessages), p.lastLogs, calls.Load())
	}
	p.work()
	if calls.Load() != 1 {
		t.Fatal("unchanged static snapshot sent duplicate notification")
	}
}
