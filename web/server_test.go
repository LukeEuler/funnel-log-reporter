package web

import (
	"io"
	"net/http"
	"testing"
	"time"
)

func TestServerLifecycle(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, "ok") })
	_, err := Listen("", handler)
	if err == nil {
		t.Fatal("empty address accepted")
	}
	server, err := Listen("127.0.0.1:0", handler)
	if err != nil {
		t.Fatal(err)
	}
	_, err = Listen(server.Address(), handler)
	if err == nil {
		t.Fatal("occupied address accepted")
	}
	shutdown := make(chan struct{})
	done := make(chan struct{})
	go func() { server.Loop(shutdown); close(done) }()
	client := &http.Client{Timeout: time.Second}
	res, err := client.Get("http://" + server.Address())
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	close(shutdown)
	select {
	case <-done:
	case <-time.After(6 * time.Second):
		t.Fatal("server did not shut down")
	}
}
