package source

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/LukeEuler/funnel-log-reporter/es"
)

func snapshot(t *testing.T, text string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "logs.jsonl")
	err := os.WriteFile(path, []byte(text), 0600)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func TestJSONLQuery(t *testing.T) {
	path := snapshot(t, "\n"+`{"at":"1970-01-01T00:00:00.003Z","id":3}`+"\n"+`{"at":"1970-01-01T00:00:00.001Z","id":1}`+"\n"+`{"at":"1970-01-01T00:00:00.002Z","id":2}`)
	s, err := OpenJSONL(path, "at")
	if err != nil {
		t.Fatal(err)
	}
	min, max, ok := s.TimeRange()
	if !ok || min != 1 || max != 3 {
		t.Fatalf("bounds %d %d %v", min, max, ok)
	}
	conf := &es.Config{RangeTimeName: "at", Size: 1}
	result, err := s.GetMessageByRange(1, 3, conf)
	if err != nil || len(result) != 2 {
		t.Fatalf("query: %s %v", result, err)
	}
	if !strings.Contains(string(result[0]), `"id":2`) || !strings.Contains(string(result[1]), `"id":3`) {
		t.Fatalf("incorrect ordering/bounds: %s", result)
	}
	result[0][0] = '!'
	again, err := s.GetMessageByRange(1, 3, conf)
	if err != nil || !json.Valid(again[0]) {
		t.Fatal("query result mutated snapshot")
	}
	empty, err := s.GetMessageByRange(2, 2, conf)
	if err != nil || len(empty) != 0 {
		t.Fatal("equal endpoints should be empty")
	}
	all, err := s.GetMessageByRange(0, 3, conf)
	if err != nil || len(all) != 3 {
		t.Fatal("size must not truncate file results")
	}
	for _, c := range []*es.Config{nil, {RangeTimeName: "wrong", Size: 1}, {RangeTimeName: "at", Size: 0}} {
		_, err = s.GetMessageByRange(0, 3, c)
		if err == nil {
			t.Fatal("invalid config accepted")
		}
	}
	_, err = s.GetMessageByRange(3, 1, conf)
	if err == nil {
		t.Fatal("reversed range accepted")
	}
}

func TestJSONLInvalidLines(t *testing.T) {
	for _, text := range []string{`{`, `null`, `[]`, `{}`, `{"at":42}`, `{"at":"secret-invalid-time"}`} {
		_, err := OpenJSONL(snapshot(t, "\n"+text), "at")
		if err == nil || !strings.Contains(err.Error(), "line 2") {
			t.Fatalf("expected line error, got %v", err)
		}
		if strings.Contains(err.Error(), "secret-invalid-time") {
			t.Fatal("error exposed log data")
		}
	}
}

func TestJSONLEmptyAndLargeRecords(t *testing.T) {
	empty, err := OpenJSONL(snapshot(t, "\n\n"), "at")
	if err != nil {
		t.Fatal(err)
	}
	_, _, ok := empty.TimeRange()
	if ok {
		t.Fatal("empty snapshot has bounds")
	}
	text := `{"at":"1970-01-01T00:00:00.001Z","message":"` + strings.Repeat("x", 128*1024) + `"}`
	large, err := OpenJSONL(snapshot(t, text), "at")
	if err != nil {
		t.Fatal(err)
	}
	data, err := large.GetMessageByRange(0, 1, &es.Config{RangeTimeName: "at", Size: 1})
	if err != nil || len(data) != 1 || string(data[0]) != text {
		t.Fatal("large record was truncated or modified")
	}
}

func TestJSONLWebLimit(t *testing.T) {
	input, err := OpenJSONL(snapshot(t, `{"at":"1970-01-01T00:00:00.001Z"}`+"\n"+`{"at":"1970-01-01T00:00:00.002Z"}`), "at")
	if err != nil {
		t.Fatal(err)
	}
	data, err := input.GetMessageByRange(0, 2, &es.Config{RangeTimeName: "at", Size: 1, MaxResults: 1})
	if err == nil || data != nil {
		t.Fatal("oversized mock query was not rejected")
	}
}
