package source

import (
	"bytes"
	"encoding/json"
	"errors"
	"sort"
	"time"

	"github.com/tidwall/gjson"
)

type timeEdit struct {
	start, end int
	value      []byte
}

// AlignTo returns a new snapshot, placing its latest query timestamp just before
// now. A whole-second offset preserves subsecond intervals and engine seconds.
// Only valid RFC3339 query/event fields change; neither the file nor s changes.
func (s *JSONL) AlignTo(now time.Time, eventKeys ...string) (*JSONL, int64, error) {
	if now.Year() < 0 || now.Year() > 9999 {
		return nil, 0, errors.New("mock alignment target must be an RFC3339 time")
	}
	result := &JSONL{timeKey: s.timeKey, records: make([]record, 0, len(s.records))}
	if len(s.records) == 0 {
		return result, 0, nil
	}
	latest := time.UnixMilli(s.records[len(s.records)-1].timestamp)
	offset := now.Unix() - latest.Unix() - 1
	if len(eventKeys) == 0 {
		eventKeys = []string{"time"}
	}
	keys := append([]string{s.timeKey}, eventKeys...)
	for _, item := range s.records {
		raw, err := shiftTimes(item.data, keys, offset)
		if err != nil {
			return nil, 0, err
		}
		result.records = append(result.records, record{timestamp: item.timestamp + offset*1000, data: raw})
	}
	return result, offset, nil
}

func shiftTimes(raw []byte, keys []string, offset int64) ([]byte, error) {
	edits := []timeEdit{}
	seen := map[int]bool{}
	for _, key := range keys {
		value := gjson.GetBytes(raw, key)
		if value.Type != gjson.String || seen[value.Index] {
			continue
		}
		if value.Index < 0 || value.Index+len(value.Raw) > len(raw) || !bytes.Equal(raw[value.Index:value.Index+len(value.Raw)], []byte(value.Raw)) {
			return nil, errors.New("mock time fields must reference original JSON strings")
		}
		at, err := time.Parse(time.RFC3339Nano, value.String())
		if err != nil {
			continue
		}
		shifted := time.Unix(at.Unix()+offset, int64(at.Nanosecond())).UTC()
		if shifted.Year() < 0 || shifted.Year() > 9999 {
			return nil, errors.New("mock time alignment exceeds RFC3339 year range")
		}
		text, err := json.Marshal(shifted.Format(time.RFC3339Nano))
		if err != nil {
			return nil, err
		}
		seen[value.Index] = true
		edits = append(edits, timeEdit{value.Index, value.Index + len(value.Raw), text})
	}
	sort.Slice(edits, func(i, j int) bool { return edits[i].start > edits[j].start })
	out := bytes.Clone(raw)
	for _, edit := range edits {
		out = append(out[:edit.start], append(edit.value, out[edit.end:]...)...)
	}
	return out, nil
}
