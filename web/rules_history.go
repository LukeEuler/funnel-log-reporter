package web

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

// SetRuleHistory binds the server-selected config path once before serving.
func (s *Service) SetRuleHistory(reader *config.RuleHistoryReader) { s.history = reader }
func historyError(w http.ResponseWriter, err error) {
	status := http.StatusUnprocessableEntity
	if errors.Is(err, config.ErrHistoryTarget) || errors.Is(err, config.ErrRuleConflict) {
		status = http.StatusConflict
	}
	http.Error(w, err.Error(), status)
}
func (s *Service) handleRuleHistory(w http.ResponseWriter, _ *http.Request) {
	reader := s.history
	if reader == nil {
		http.Error(w, "历史读取未配置", http.StatusNotFound)
		return
	}
	versions, err := reader.List()
	if err != nil {
		historyError(w, err)
		return
	}
	snapshot := s.conf.RuleSnapshot()
	writeJSON(w, struct {
		Versions       []config.RuleVersion `json:"versions"`
		CurrentVersion string               `json:"current_version"`
		CurrentDigest  string               `json:"current_digest"`
	}{versions, snapshot.Version, config.RulesDigest(snapshot.Rules)})
}
func (s *Service) handleRuleHistoryVersion(w http.ResponseWriter, r *http.Request) {
	reader := s.history
	if reader == nil {
		http.Error(w, "历史读取未配置", http.StatusNotFound)
		return
	}
	version, err := reader.Get(r.PathValue("version"))
	if err != nil {
		historyError(w, err)
		return
	}
	writeJSON(w, version)
}
func (s *Service) handleRollbackRules(w http.ResponseWriter, r *http.Request) {
	if !s.conf.Web.RulesWriteEnable || s.conf.RuleStore() == nil || s.guard == nil {
		http.Error(w, "规则写入未启用", http.StatusForbidden)
		return
	}
	if !sameOriginJSON(r) {
		http.Error(w, "回退请求必须为同源 JSON", http.StatusForbidden)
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
		BaseVersion   string `json:"base_version"`
		TargetVersion string `json:"target_version"`
		TargetDigest  string `json:"target_digest"`
	}
	if !decodeRules(w, r, &body) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	validate := func(rules []config.Rule) error {
		if !ValidateRules(rules).Valid {
			return errors.New("历史规则校验失败")
		}
		return nil
	}
	result, err := s.conf.RuleStore().Rollback(ctx, body.BaseVersion, body.TargetVersion, body.TargetDigest, s.guard, validate)
	if err != nil {
		historyError(w, err)
		return
	}
	writeJSON(w, result)
}
