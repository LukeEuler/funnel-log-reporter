package flr

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/consumer"
	"github.com/LukeEuler/funnel-log-reporter/es"
)

func TestWorkContinuesFromLastLogWithoutIncrement(t *testing.T) {
	now := time.Now().Truncate(time.Millisecond)
	times := []time.Time{now.Add(-3 * time.Second), now.Add(-2 * time.Second), now.Add(-time.Second)}
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Elastic-Product", "Elasticsearch")
		if r.URL.Path == "/" {
			_, _ = fmt.Fprint(w, `{"version":{"number":"7.17.7"},"tagline":"You Know, for Search"}`)
			return
		}
		var query struct {
			Query struct {
				Bool struct {
					Must []struct {
						Range map[string]map[string]int64 `json:"range"`
					} `json:"must"`
				} `json:"bool"`
			} `json:"query"`
		}
		err := json.NewDecoder(r.Body).Decode(&query)
		if err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		window := query.Query.Bool.Must[0].Range["timestamp"]
		if _, ok := window["gte"]; ok {
			t.Error("query used gte")
		}
		if calls == 1 && window["gt"] != times[1].UnixMilli() {
			t.Errorf("next start=%d; want last log=%d", window["gt"], times[1].UnixMilli())
		}
		hits := make([]map[string]any, 0)
		visible := times
		if calls == 0 {
			visible = times[:2]
		}
		for _, at := range visible {
			if at.UnixMilli() > window["gt"] && at.UnixMilli() <= window["lte"] {
				hits = append(hits, map[string]any{"_source": map[string]string{"timestamp": at.Format(time.RFC3339Nano)}})
			}
		}
		calls++
		err = json.NewEncoder(w).Encode(map[string]any{"hits": map[string]any{"total": map[string]any{"value": len(hits), "relation": "eq"}, "hits": hits}})
		if err != nil {
			t.Error(err)
		}
	}))
	defer server.Close()
	old := config.Conf
	t.Cleanup(func() { config.Conf = old })
	conf := &config.Config{Duration: 60, TimeKey: []string{"timestamp"}}
	conf.Es.Address = []string{server.URL}
	conf.Es.Index = "logs"
	conf.Es.Size = 100
	conf.Es.RangeTimeName = "timestamp"
	config.Conf = conf
	client, err := es.NewClient(conf.Es.Address, "", "")
	if err != nil {
		t.Fatal(err)
	}
	p := &Processor{producer: client, consumer: new(consumer.Consumer), lastWhisper: now}
	p.work()
	if len(p.lastMessages) != 2 {
		t.Fatalf("first round got %d logs", len(p.lastMessages))
	}
	p.work()
	if calls != 2 || len(p.lastMessages) != 3 {
		t.Fatalf("calls=%d cached=%d; want 2 calls and 3 logs", calls, len(p.lastMessages))
	}
}

func TestLastValidMsgExcludesWindowStart(t *testing.T) {
	times := []int64{1000, 1001, 1002}
	messages := make([]json.RawMessage, 0, len(times))
	for _, millis := range times {
		data, err := json.Marshal(map[string]string{"timestamp": time.UnixMilli(millis).UTC().Format(time.RFC3339Nano)})
		if err != nil {
			t.Fatal(err)
		}
		messages = append(messages, data)
	}
	actual, err := lastValidMsg(messages, "timestamp", 1001)
	if err != nil || len(actual) != 1 || string(actual[0]) != string(messages[2]) {
		t.Fatalf("got %s, %v; expected only window end", actual, err)
	}
}
