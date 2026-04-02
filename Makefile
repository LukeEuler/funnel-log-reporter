all: build

MODULE = "github.com/LukeEuler/funnel-log-reporter"

GOIMPORTS := $(shell command -v goimports 2> /dev/null)
CILINT := $(shell command -v golangci-lint 2> /dev/null)

format:
ifndef GOIMPORTS
	$(error "golangci-lint is not available please install golangci-lint")
endif
	golangci-lint fmt

cilint:
ifndef CILINT
	$(error "golangci-lint is not available please install golangci-lint")
endif
	golangci-lint run --timeout 5m0s

test: cilint
	go test -cover ./...

build: test
	go build -o build/flr app/main.go

linux: test
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o build/flr app/main.go

.PHONY: linux format cilint test build
