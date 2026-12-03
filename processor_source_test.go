package flr

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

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
