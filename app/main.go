package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	flr "github.com/LukeEuler/funnel-log-reporter"
	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/dump"
	"github.com/LukeEuler/funnel-log-reporter/es"
	"github.com/LukeEuler/funnel-log-reporter/log"
	"github.com/LukeEuler/funnel-log-reporter/source"
	"github.com/LukeEuler/funnel-log-reporter/web"
)

func main() {
	started := time.Now()
	log.AddConsoleOut(5)

	configFile := flag.String("c", "config.toml", "set the config file path")
	dumpMode := flag.Bool("dump", false, "download ES logs as JSONL and exit without notifications")
	mockFile := flag.String("mock", "", "read logs from a JSONL snapshot instead of ES")
	mockTime := flag.String("mock-time", "align", "mock timestamps: align to now (default) or original")
	from := flag.String("from", "", "dump start time (RFC3339, requires -to)")
	to := flag.String("to", "", "dump end time (RFC3339, requires -from)")
	out := flag.String("out", "logs.jsonl", "dump output file (must not exist)")
	flag.Parse()
	mockTimeSet := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "mock-time" {
			mockTimeSet = true
		}
	})
	optionErr := validateMockTime(*mockFile, *mockTime, mockTimeSet)
	if optionErr != nil {
		fmt.Fprintln(os.Stderr, optionErr)
		os.Exit(2)
	}
	if *dumpMode && *mockFile != "" {
		fmt.Fprintln(os.Stderr, "-dump and -mock cannot be used together")
		os.Exit(2)
	}

	config.New(*configFile)
	if *dumpMode {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		count, err := dump.Run(ctx, config.Conf, *from, *to, *out, started)
		if err != nil {
			fmt.Fprintln(os.Stderr, "dump failed:", err)
			os.Exit(1)
		}
		fmt.Printf("dump complete: %d logs -> %s\n", count, *out)
		return
	}

	var input source.Reader
	if *mockFile != "" {
		file, err := loadMockInput(*mockFile, *mockTime, config.Conf)
		if err != nil {
			log.Entry.WithError(err).Fatal("cannot load mock input")
		}
		input = file
	}
	if input == nil {
		client, err := es.NewClient(config.Conf.Es.Address, config.Conf.Es.Username, config.Conf.Es.Password)
		if err != nil {
			log.Entry.WithError(err).Fatal("cannot initialize ES input")
		}
		input = client
	}
	var httpServer *web.Server
	service := web.New(config.Conf, input)
	if config.Conf.Web.Enable {
		service.SetRuleHistory(config.NewRuleHistoryReader(*configFile))
		if config.Conf.Web.RulesWriteEnable {
			_, err := config.Conf.OpenRuleStore(*configFile)
			if err != nil {
				log.Entry.WithError(err).Fatal("cannot initialize rule store")
			}
		}
		server, err := web.Listen(config.Conf.Web.Address, service.Handler())
		if err != nil {
			log.Entry.WithError(err).Fatal("cannot start Web server")
		}
		httpServer = server
		defer httpServer.Close() // nolint:errcheck
	}
	p, err := flr.NewProcessorWithSource(input)
	if err != nil {
		log.Entry.WithError(err).Fatal(err)
	}
	service.SetRuleGuard(p.ApplyRules)

	jobs := []func(chan struct{}){p.Loop}
	if httpServer != nil {
		jobs = append(jobs, httpServer.Loop)
	}
	doLoopJobs(jobs...)
}

func validateMockTime(mockFile, mode string, explicit bool) error {
	if mode != "align" && mode != "original" {
		return errors.New("-mock-time must be align or original")
	}
	if explicit && mockFile == "" {
		return errors.New("-mock-time requires -mock")
	}
	return nil
}

func loadMockInput(path, mode string, conf *config.Config) (*source.JSONL, error) {
	file, err := source.OpenJSONL(path, conf.Es.RangeTimeName)
	if err != nil {
		return nil, err
	}
	if mode == "original" {
		log.Entry.Info("Mock time mode=original; retaining historical timestamps")
		return file, nil
	}
	var offset int64
	file, offset, err = file.AlignTo(time.Now(), conf.TimeKey...)
	if err != nil {
		return nil, err
	}
	log.Entry.Infof("Mock time mode=align offset_seconds=%+d; in-memory timestamps only, source file unchanged", offset)
	return file, nil
}

func doLoopJobs(jobs ...func(chan struct{})) {
	shutdown := make(chan struct{})
	signals := make(chan os.Signal, 1)

	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)
	go func() {
		for sig := range signals {
			if sig == os.Interrupt || sig == syscall.SIGTERM {
				log.Entry.Infof("received signal [%v], preparing to quit", sig)
				close(shutdown)
				return
			}
		}
	}()

	var wg sync.WaitGroup

	for index := range jobs {
		wg.Add(1)
		job := jobs[index]
		go func() {
			defer wg.Done()
			job(shutdown)
		}()
	}

	wg.Wait()
}
