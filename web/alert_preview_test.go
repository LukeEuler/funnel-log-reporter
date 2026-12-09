package web

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestAlertPreviewIncludesAllEligibleAndNeverSends(t *testing.T) {
	s := testService(t)
	var sends atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { sends.Add(1); w.WriteHeader(http.StatusNoContent) }))
	defer target.Close()
	s.conf.Ding.Enable = true
	s.conf.Ding.URL = target.URL
	s.conf.Ding.Secret = "DO_NOT_EXPOSE_SECRET"
	s.conf.Ding.Mobiles = []string{"DO_NOT_EXPOSE_MOBILE"}
	s.conf.GroupKeys = [][]string{{"level"}}
	q := defaultQuery(s)
	initial, err := s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	p := initial.AlertPreview
	if p.Eligible != 3 || p.Hit != 2 || p.Unmatched != 1 || len(p.Messages) != 1 {
		t.Fatalf("unexpected preview: %+v", p)
	}
	message := p.Messages[0]
	if message.Channel != "钉钉" || !message.Enabled || !strings.HasPrefix(message.Content, message.Title+"\n\n") || !strings.Contains(message.Content, "[info] errors 1") || !strings.Contains(message.Content, "[error] errors 2") || strings.Contains(message.Content, "[warn]") {
		t.Fatalf("unexpected content: %+v", message)
	}
	for _, secret := range []string{target.URL, s.conf.Ding.Secret, s.conf.Ding.Mobiles[0]} {
		if strings.Contains(message.Content, secret) {
			t.Fatal("delivery credentials exposed")
		}
	}
	q.PageSize = 1
	q.Page = 2
	q.Keyword = "not present"
	filtered, err := s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	if filtered.Total != 0 || !reflect.DeepEqual(p, filtered.AlertPreview) {
		t.Fatal("preview depends on page or display filters")
	}
	if sends.Load() != 0 {
		t.Fatal("preview sent a notification")
	}
}

func TestAlertPreviewEmptyAndDisabledChannels(t *testing.T) {
	s := testService(t)
	q := defaultQuery(s)
	result, err := s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.AlertPreview.Messages) != 1 || result.AlertPreview.Messages[0].Enabled {
		t.Fatal("expected disabled DingTalk format preview")
	}
	s.conf.Lark.Enable = true
	result, err = s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.AlertPreview.Messages) != 1 || result.AlertPreview.Messages[0].Channel != "飞书" {
		t.Fatal("wrong channel preview")
	}
	q.End = q.Start + 1
	result, err = s.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	if result.AlertPreview.Eligible != 0 || len(result.AlertPreview.Messages) != 0 {
		t.Fatal("empty range produced a message")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = s.QueryContext(ctx, defaultQuery(s))
	if err == nil {
		t.Fatal("canceled preview succeeded")
	}
}
