package source

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sort"
	"time"

	"github.com/tidwall/gjson"

	"github.com/LukeEuler/funnel-log-reporter/es"
)

type record struct {
	timestamp int64
	data      json.RawMessage
}

// JSONL is an immutable, in-memory snapshot of previously filtered ES logs.
type JSONL struct {
	timeKey string
	records []record
}

// OpenJSONL validates every nonblank line and sorts records by the configured
// RFC3339 timestamp field. The input file is never modified.
func OpenJSONL(path, timeKey string) (*JSONL, error) {
	if timeKey == "" {
		return nil, errors.New("mock time field must not be empty")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close() // nolint:errcheck
	input := &JSONL{timeKey: timeKey}
	r := bufio.NewReader(f)
	for line := 1; ; line++ {
		data, readErr := r.ReadBytes('\n')
		if readErr != nil && !errors.Is(readErr, io.EOF) {
			return nil, fmt.Errorf("read mock line %d: %w", line, readErr)
		}
		data = bytes.TrimSpace(data)
		if len(data) > 0 {
			item, err := parseRecord(data, timeKey, line)
			if err != nil {
				return nil, err
			}
			input.records = append(input.records, item)
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
	}
	sort.SliceStable(input.records, func(i, j int) bool {
		return input.records[i].timestamp < input.records[j].timestamp
	})
	return input, nil
}

func parseRecord(data []byte, timeKey string, line int) (record, error) {
	if data[0] != '{' || !json.Valid(data) {
		return record{}, fmt.Errorf("mock line %d: expected a valid JSON object", line)
	}
	value := gjson.GetBytes(data, timeKey)
	if value.Type != gjson.String {
		return record{}, fmt.Errorf("mock line %d: time field %s must be an RFC3339 string", line, timeKey)
	}
	at, err := time.Parse(time.RFC3339Nano, value.String())
	if err != nil {
		return record{}, fmt.Errorf("mock line %d: invalid RFC3339 time field %s", line, timeKey)
	}
	return record{timestamp: at.UnixMilli(), data: bytes.Clone(data)}, nil
}

// TimeRange reports the actual minimum and maximum timestamps in milliseconds.
// ok is false for an empty snapshot. Query from min-1 to include the first log.
func (s *JSONL) TimeRange() (min, max int64, ok bool) {
	if len(s.records) == 0 {
		return 0, 0, false
	}
	return s.records[0].timestamp, s.records[len(s.records)-1].timestamp, true
}

// GetMessageByRange reads (start, end]. Size is an ES page size, not a result
// limit; Terms are already applied when the snapshot is exported from ES.
func (s *JSONL) GetMessageByRange(start, end int64, conf *es.Config) ([]json.RawMessage, error) {
	if conf == nil || conf.RangeTimeName != s.timeKey {
		return nil, errors.New("mock query time field differs from loaded snapshot")
	}
	if start > end || conf.Size <= 0 {
		return nil, errors.New("invalid mock query range or non-positive size")
	}
	first := sort.Search(len(s.records), func(i int) bool { return s.records[i].timestamp > start })
	last := sort.Search(len(s.records), func(i int) bool { return s.records[i].timestamp > end })
	if conf.MaxResults > 0 && last-first > conf.MaxResults {
		return nil, fmt.Errorf("query exceeds %d logs; narrow the time range", conf.MaxResults)
	}
	result := make([]json.RawMessage, 0, last-first)
	for _, item := range s.records[first:last] {
		result = append(result, bytes.Clone(item.data))
	}
	return result, nil
}

var _ Reader = (*JSONL)(nil)
