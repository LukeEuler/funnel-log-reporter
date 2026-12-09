package web

import (
	"time"

	"github.com/LukeEuler/funnel/model"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/consumer"
)

type AlertMessage struct {
	Channel string `json:"channel"`
	Enabled bool   `json:"enabled"`
	Title   string `json:"title"`
	Content string `json:"content"`
}

type AlertPreview struct {
	Eligible  int            `json:"eligible"`
	Unmatched int            `json:"unmatched"`
	Hit       int            `json:"hit"`
	Messages  []AlertMessage `json:"messages"`
}

// Read-only formatting: never constructs a sender or touches live deduplication.
func (s *Service) alertPreview(events []model.Event, q Query) AlertPreview {
	preview := AlertPreview{Messages: []AlertMessage{}}
	for _, event := range events {
		if !event.Valid() {
			continue
		}
		preview.Eligible++
		if len(event.GetHitRule()) > 0 {
			preview.Hit++
		} else {
			preview.Unmatched++
		}
	}
	if preview.Eligible == 0 {
		return preview
	}
	title := flr.AlertTitle(preview.Eligible, len(events), time.Duration(q.End-q.Start)*time.Millisecond, time.Duration(s.conf.CheckInterval)*time.Second)
	body := flr.AlertContent(events, s.conf.GroupKeys, s.conf.ShowKeys)
	if s.conf.Ding.Enable || !s.conf.Lark.Enable {
		preview.Messages = append(preview.Messages, AlertMessage{Channel: "钉钉", Enabled: s.conf.Ding.Enable, Title: title, Content: consumer.DingTextContent(title, body)})
	}
	if s.conf.Lark.Enable {
		preview.Messages = append(preview.Messages, AlertMessage{Channel: "飞书", Enabled: true, Title: title, Content: body})
	}
	return preview
}
