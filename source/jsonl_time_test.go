package source

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/tidwall/gjson"

	"github.com/LukeEuler/funnel-log-reporter/es"
)

func TestJSONLAlignmentPreservesIntervalsAndOriginal(t *testing.T) {
	text := `{ "at":"2020-01-01T08:00:01.987654321+08:00", "event":{"at":"2020-01-01T00:00:01.123456789Z"}, "huge":9007199254740993, "message":"at stays in this text" }` + "\n" + `{"at":"2020-01-01T00:00:00.000000001Z","event":{"at":"2019-12-31T23:59:58.999999999Z"},"huge":9007199254740995}`
	path := snapshot(t, text)
	s, err := OpenJSONL(path, "at")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 4, 10, 0, 0, 500000000, time.UTC)
	aligned, offset, err := s.AlignTo(now, "event.at", "at", "event.at")
	if err != nil {
		t.Fatal(err)
	}
	original, _ := s.GetMessageByRange(0, now.UnixMilli(), &es.Config{RangeTimeName: "at", Size: 100})
	min, max, ok := aligned.TimeRange()
	if !ok || max >= now.UnixMilli() || max < now.Add(-2*time.Second).UnixMilli() || max-min != 1987 {
		t.Fatalf("aligned range: %d %d %v", min, max, ok)
	}
	rows, err := aligned.GetMessageByRange(min-1, max, &es.Config{RangeTimeName: "at", Size: 100})
	if err != nil {
		t.Fatal(err)
	}
	for i, row := range rows {
		for _, key := range []string{"at", "event.at"} {
			before, parseErr := time.Parse(time.RFC3339Nano, gjson.GetBytes(original[i], key).String())
			if parseErr != nil {
				t.Fatal(parseErr)
			}
			after, parseErr := time.Parse(time.RFC3339Nano, gjson.GetBytes(row, key).String())
			if parseErr != nil {
				t.Fatal(parseErr)
			}
			if after.Unix()-before.Unix() != offset || after.Nanosecond() != before.Nanosecond() {
				t.Fatalf("time interval changed: %s", key)
			}
		}
		if gjson.GetBytes(row, "huge").Raw != gjson.GetBytes(original[i], "huge").Raw {
			t.Fatal("large integer precision lost")
		}
	}
	bytes, err := os.ReadFile(path)
	if err != nil || string(bytes) != text {
		t.Fatal("file was modified")
	}
	again, _ := s.GetMessageByRange(0, now.UnixMilli(), &es.Config{RangeTimeName: "at", Size: 100})
	if string(again[0]) != string(original[0]) || string(again[1]) != string(original[1]) {
		t.Fatal("original snapshot modified")
	}
}
func TestJSONLAlignmentFallbackInvalidFieldsAndNegativeOffset(t *testing.T) {
	s, err := OpenJSONL(snapshot(t, `{"at":"2030-01-01T00:00:00Z","time":"2030-01-01T00:00:02Z","invalid":"do-not-expose","missing":null}`), "at")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	shifted, offset, err := s.AlignTo(now)
	if err != nil || offset >= 0 {
		t.Fatalf("negative offset: %d %v", offset, err)
	}
	data := shifted.records[0].data
	at, _ := time.Parse(time.RFC3339, gjson.GetBytes(data, "at").String())
	event, _ := time.Parse(time.RFC3339, gjson.GetBytes(data, "time").String())
	if event.Sub(at) != 2*time.Second || !at.Equal(now.Add(-time.Second)) {
		t.Fatal("default event time not aligned")
	}
	shifted, _, err = s.AlignTo(now, "missing", "invalid")
	if err != nil {
		t.Fatal(err)
	}
	if gjson.GetBytes(shifted.records[0].data, "invalid").String() != "do-not-expose" || gjson.GetBytes(shifted.records[0].data, "time").String() != "2030-01-01T00:00:02Z" {
		t.Fatal("non-selected or invalid field changed")
	}
	empty, err := OpenJSONL(snapshot(t, "\n"), "at")
	if err != nil {
		t.Fatal(err)
	}
	aligned, offset, err := empty.AlignTo(now)
	if err != nil || offset != 0 || len(aligned.records) != 0 {
		t.Fatal("empty alignment failed")
	}
}
func TestJSONLAlignmentEscapedKeyAndUnsupportedYear(t *testing.T) {
	s, err := OpenJSONL(snapshot(t, `{"@timestamp":"2020-01-01T00:00:00Z","event.time":"2020-01-01T00:00:01Z","odd":"9999-12-31T23:59:59Z"}`), "@timestamp")
	if err != nil {
		t.Fatal(err)
	}
	aligned, _, err := s.AlignTo(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), `event\.time`)
	if err != nil {
		t.Fatal(err)
	}
	if gjson.GetBytes(aligned.records[0].data, `event\.time`).String() == "2020-01-01T00:00:01Z" {
		t.Fatal("escaped dotted key not shifted")
	}
	_, _, err = s.AlignTo(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), "odd")
	if err == nil || strings.Contains(err.Error(), "9999") {
		t.Fatal("overflow accepted or leaked log data")
	}
}
