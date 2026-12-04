package web

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
)

func decodeRules(w http.ResponseWriter, r *http.Request, value any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1024*1024)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	err := d.Decode(value)
	if err != nil {
		http.Error(w, "规则请求格式无效（整数字段必须为整数）", http.StatusBadRequest)
		return false
	}
	var extra any
	err = d.Decode(&extra)
	if !errors.Is(err, io.EOF) {
		http.Error(w, "只能提交一个对象", http.StatusBadRequest)
		return false
	}
	return true
}
func (s *Service) handleRuleValidation(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Rules []Rule `json:"rules"`
	}
	if !decodeRules(w, r, &body) {
		return
	}
	writeJSON(w, ValidateRules(body.Rules))
}
func (s *Service) handlePreview(w http.ResponseWriter, r *http.Request) {
	select {
	case s.busy <- struct{}{}:
		defer func() { <-s.busy }()
	default:
		http.Error(w, "已有查询或预览正在执行，请稍后重试", http.StatusTooManyRequests)
		return
	}
	var body PreviewRequest
	if !decodeRules(w, r, &body) {
		return
	}
	validation := ValidateRules(body.Rules)
	if !validation.Valid {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, validation)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	result, err := s.PreviewContext(ctx, body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	writeJSON(w, result)
}
