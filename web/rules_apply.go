package web

import (
	"context"
	"errors"
	"mime"
	"net/http"
	"net/url"
	"time"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

// SetRuleGuard is called once at startup, before HTTP serving starts.
func (s *Service) SetRuleGuard(guard config.RuleGuard) { s.guard = guard }

func sameOriginJSON(r *http.Request) bool {
	kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || kind != "application/json" {
		return false
	}
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return err == nil && u.Scheme == scheme && u.Host == r.Host && u.Path == "" && u.RawQuery == "" && u.Fragment == ""
}
func (s *Service) handleApplyRules(w http.ResponseWriter, r *http.Request) {
	if !s.conf.Web.RulesWriteEnable || s.conf.RuleStore() == nil || s.guard == nil {
		http.Error(w, "规则写入未启用", http.StatusForbidden)
		return
	}
	if !sameOriginJSON(r) {
		http.Error(w, "应用请求必须为同源 JSON", http.StatusForbidden)
		return
	}
	select {
	case s.busy <- struct{}{}:
		defer func() { <-s.busy }()
	default:
		http.Error(w, "已有查询或预览正在执行，请稍后重试", http.StatusTooManyRequests)
		return
	}
	var body struct {
		BaseVersion string `json:"base_version"`
		Rules       []Rule `json:"rules"`
	}
	if !decodeRules(w, r, &body) {
		return
	}
	v := ValidateRules(body.Rules)
	if !v.Valid {
		http.Error(w, "草稿校验失败，请先校验并预览", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	result, err := s.conf.RuleStore().Apply(ctx, body.BaseVersion, body.Rules, s.guard)
	if errors.Is(err, config.ErrRuleConflict) {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	writeJSON(w, result)
}
