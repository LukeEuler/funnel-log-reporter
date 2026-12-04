all: build

CILINT := $(shell command -v golangci-lint 2> /dev/null)

format:
ifndef CILINT
	$(error "golangci-lint is not available please install golangci-lint")
endif
	golangci-lint fmt

cilint: frontend
ifndef CILINT
	$(error "golangci-lint is not available please install golangci-lint")
endif
	golangci-lint run --timeout 5m0s

frontend:
	pnpm --dir frontend install --frozen-lockfile
	pnpm --dir frontend build

frontend-test: frontend
	pnpm --dir frontend format:check
	pnpm --dir frontend test

test: frontend-test cilint
	go test -cover ./...

build: test
	go build -o build/flr app/main.go

linux: test
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o build/flr app/main.go

.PHONY: all linux format cilint test build frontend frontend-test
