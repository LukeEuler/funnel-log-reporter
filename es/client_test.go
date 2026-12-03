package es

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/elastic/go-elasticsearch/v7"
)

type rangeTransport struct {
	t          *testing.T
	timestamps []int64
	calls      int
}

// RoundTrip emulates Search in memory, including its left-open, right-closed time range and size cap.
func (f *rangeTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.Path == "/" {
		w := httptest.NewRecorder()
		w.Header().Set("X-Elastic-Product", "Elasticsearch")
		_, err := w.WriteString(`{"version":{"number":"7.17.7"},"tagline":"You Know, for Search"}`)
		return w.Result(), err
	}
	f.calls++
	if f.calls > 100 {
		return nil, errors.New("query did not converge")
	}
	if req.URL.Path != "/logs/_search" || req.Method != http.MethodPost {
		f.t.Fatalf("unexpected request: %s %s", req.Method, req.URL.Path)
	}
	var body struct {
		Query struct {
			Bool struct {
				Must []struct {
					Range map[string]timeRange `json:"range"`
					Terms map[string][]string  `json:"terms"`
				} `json:"must"`
			} `json:"bool"`
		} `json:"query"`
	}
	err := json.NewDecoder(req.Body).Decode(&body)
	if err != nil {
		return nil, err
	}
	if len(body.Query.Bool.Must) != 2 || !reflect.DeepEqual(body.Query.Bool.Must[1].Terms["service"], []string{"api"}) {
		f.t.Fatal("query did not preserve terms")
	}
	window, ok := body.Query.Bool.Must[0].Range["timestamp"]
	if !ok || window.Gt > window.Lte {
		f.t.Fatal("invalid time range")
	}
	if req.URL.Query().Get("sort") != "timestamp:asc" {
		f.t.Fatal("query did not preserve sort")
	}
	size, err := strconv.Atoi(req.URL.Query().Get("size"))
	if err != nil {
		return nil, err
	}
	hits := make([]map[string]any, 0)
	total := 0
	for id, timestamp := range f.timestamps {
		if timestamp <= window.Gt || timestamp > window.Lte {
			continue
		}
		total++
		if len(hits) < size {
			hits = append(hits, map[string]any{"_source": map[string]any{"id": id, "timestamp": timestamp}})
		}
	}
	w := httptest.NewRecorder()
	w.Header().Set("X-Elastic-Product", "Elasticsearch")
	err = json.NewEncoder(w).Encode(map[string]any{
		"hits": map[string]any{"total": map[string]any{"value": total, "relation": "eq"}, "hits": hits},
	})
	return w.Result(), err
}

func TestGetMessageByRangePartitions(t *testing.T) {
	for _, tc := range []struct {
		name       string
		timestamps []int64
		from, to   int64
		size       int
	}{
		{"shared-boundary", []int64{0, 1, 2, 3, 4}, 0, 4, 3},
		{"uneven-partitions", []int64{0, 1, 2, 3, 4, 5, 6, 7}, 0, 7, 2},
		{"adjacent-milliseconds", []int64{0, 0, 1, 1}, -1, 1, 2},
		{"single-millisecond", []int64{4, 4}, 3, 4, 2},
		{"empty", nil, 0, 4, 2},
		{"equal-endpoints", []int64{4, 4, 4}, 4, 4, 2},
		{"filter-outside-range", []int64{0, 1, 2, 3, 4, 5, 6}, 1, 5, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			transport := &rangeTransport{t: t, timestamps: tc.timestamps}
			client, err := elasticsearch.NewClient(elasticsearch.Config{Transport: transport})
			if err != nil {
				t.Fatal(err)
			}
			conf := &Config{Index: "logs", Size: tc.size, RangeTimeName: "timestamp", Terms: []*Term{{Key: "service", Value: []string{"api"}}}}
			actual, err := (&Client{client: client}).GetMessageByRange(tc.from, tc.to, conf)
			if err != nil {
				t.Fatal(err)
			}
			var expected []json.RawMessage
			for id, timestamp := range tc.timestamps {
				if timestamp > tc.from && timestamp <= tc.to {
					expected = append(expected, json.RawMessage(fmt.Sprintf(`{"id":%d,"timestamp":%d}`, id, timestamp)))
				}
			}
			if len(actual) != len(expected) || strings.Join(rawStrings(actual), ",") != strings.Join(rawStrings(expected), ",") {
				t.Fatalf("got %s; want %s", actual, expected)
			}
			if conf.Size != tc.size {
				t.Fatal("query modified configured size")
			}
		})
	}
}

func rawStrings(messages []json.RawMessage) []string {
	result := make([]string, len(messages))
	for i, message := range messages {
		result[i] = string(message)
	}
	return result
}

func TestGetMessageByRangeRejectsUnsplittableQuery(t *testing.T) {
	transport := &rangeTransport{t: t, timestamps: []int64{7, 7, 7}}
	client, err := elasticsearch.NewClient(elasticsearch.Config{Transport: transport})
	if err != nil {
		t.Fatal(err)
	}
	conf := &Config{Index: "logs", Size: 2, RangeTimeName: "timestamp", Terms: []*Term{{Key: "service", Value: []string{"api"}}}}
	data, err := (&Client{client: client}).GetMessageByRange(6, 8, conf)
	if err == nil || !strings.Contains(err.Error(), "cannot split") || data != nil {
		t.Fatalf("expected explicit error without partial results; got %s, %v", data, err)
	}
	if conf.Size != 2 {
		t.Fatal("query modified configured size")
	}
}

func TestGetMessageByRangeWebLimit(t *testing.T) {
	transport := &rangeTransport{t: t, timestamps: []int64{1, 2, 3}}
	client, err := elasticsearch.NewClient(elasticsearch.Config{Transport: transport})
	if err != nil {
		t.Fatal(err)
	}
	conf := &Config{Index: "logs", Size: 1, RangeTimeName: "timestamp", Terms: []*Term{{Key: "service", Value: []string{"api"}}}, MaxResults: 2}
	data, err := (&Client{client: client}).GetMessageByRange(0, 3, conf)
	if err == nil || data != nil || transport.calls != 1 {
		t.Fatalf("expected early limit error, data=%s err=%v calls=%d", data, err, transport.calls)
	}
}
