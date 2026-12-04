package web

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"time"

	"github.com/LukeEuler/funnel-log-reporter/log"
)

//go:embed static/*
var assets embed.FS

func (s *Service) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/meta", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, s.Metadata()) })
	mux.HandleFunc("POST /api/query", s.handleQuery)
	mux.HandleFunc("POST /api/rules/validate", s.handleRuleValidation)
	mux.HandleFunc("POST /api/rules/preview", s.handlePreview)
	mux.HandleFunc("POST /api/rules/apply", s.handleApplyRules)
	mux.HandleFunc("GET /api/rules/history", s.handleRuleHistory)
	mux.HandleFunc("GET /api/rules/history/{version}", s.handleRuleHistoryVersion)
	mux.HandleFunc("POST /api/rules/rollback", s.handleRollbackRules)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "接口不存在或请求方法不正确", http.StatusNotFound)
	})
	files, _ := fs.Sub(assets, "static")
	mux.Handle("/", http.FileServer(http.FS(files)))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")
		mux.ServeHTTP(w, r)
	})
}
func (s *Service) handleQuery(w http.ResponseWriter, r *http.Request) {
	select {
	case s.busy <- struct{}{}:
		defer func() { <-s.busy }()
	default:
		http.Error(w, "已有查询正在执行，请稍后重试", http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var q Query
	err := decoder.Decode(&q)
	if err != nil {
		http.Error(w, "查询参数格式无效", http.StatusBadRequest)
		return
	}
	var extra any
	err = decoder.Decode(&extra)
	if !errors.Is(err, io.EOF) {
		http.Error(w, "只能提交一个查询对象", http.StatusBadRequest)
		return
	}
	err = s.validate(q)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	result, err := s.QueryContext(ctx, q)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	writeJSON(w, result)
}
func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	err := json.NewEncoder(w).Encode(value)
	if err != nil {
		log.Entry.WithError(err).Error("write web response")
	}
}

type Server struct {
	server   *http.Server
	listener net.Listener
}

// Listen binds before any alert initialization so address errors are explicit.
func Listen(address string, handler http.Handler) (*Server, error) {
	if address == "" {
		return nil, errors.New("web.address must not be empty when web.enable=true")
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return nil, err
	}
	return &Server{server: &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 2 * time.Minute, IdleTimeout: time.Minute}, listener: listener}, nil
}
func (s *Server) Close() error    { return s.listener.Close() }
func (s *Server) Address() string { return s.listener.Addr().String() }
func (s *Server) Loop(shutdown chan struct{}) {
	done := make(chan error, 1)
	go func() { done <- s.server.Serve(s.listener) }()
	log.Entry.Infof("Web listening on http://%s", s.Address())
	select {
	case err := <-done:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Entry.WithError(err).Fatal("web server stopped")
		}
	case <-shutdown:
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		err := s.server.Shutdown(ctx)
		if err != nil {
			_ = s.server.Close()
		}
		serveErr := <-done
		if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			log.Entry.WithError(serveErr).Error("close web server")
		}
	}
}
