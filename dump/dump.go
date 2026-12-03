// Package dump exports configured ES logs without starting the alert processor.
package dump

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/LukeEuler/funnel-log-reporter/config"
	"github.com/LukeEuler/funnel-log-reporter/es"
)

// Range fixes the export window once, using duration_s only when both flags are absent.
func Range(from, to string, duration int64, now time.Time) (int64, int64, error) {
	if from == "" && to == "" {
		if duration <= 0 || duration > int64((1<<63-1)/time.Second) {
			return 0, 0, errors.New("duration_s must be positive and within time.Duration range")
		}
		return now.Add(-time.Duration(duration) * time.Second).UnixMilli(), now.UnixMilli(), nil
	}
	if from == "" || to == "" {
		return 0, 0, errors.New("-from and -to must be provided together")
	}
	start, err := time.Parse(time.RFC3339Nano, from)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid -from: %w", err)
	}
	end, err := time.Parse(time.RFC3339Nano, to)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid -to: %w", err)
	}
	if !start.Before(end) {
		return 0, 0, errors.New("-from must be earlier than -to")
	}
	return start.UnixMilli(), end.UnixMilli(), nil
}

// Run publishes the output only after all pages have been downloaded successfully.
func Run(ctx context.Context, conf *config.Config, from, to, output string, now time.Time) (int, error) {
	start, end, err := Range(from, to, conf.Duration, now)
	if err != nil {
		return 0, err
	}
	if output == "" {
		return 0, errors.New("-out must not be empty")
	}
	_, err = os.Lstat(output)
	if err == nil {
		return 0, fmt.Errorf("output already exists: %s", output)
	} else if !os.IsNotExist(err) {
		return 0, err
	}
	client, err := es.NewClient(conf.Es.Address, conf.Es.Username, conf.Es.Password)
	if err != nil {
		return 0, err
	}
	f, err := os.CreateTemp(filepath.Dir(output), ".flr-dump-*.jsonl")
	if err != nil {
		return 0, err
	}
	defer os.Remove(f.Name()) // nolint:errcheck
	defer f.Close()           // nolint:errcheck
	w := bufio.NewWriter(f)
	count, err := client.Dump(ctx, start, end, conf.ToEsConfig(), w)
	if err != nil {
		return count, err
	}
	err = w.Flush()
	if err != nil {
		return count, err
	}
	err = f.Sync()
	if err != nil {
		return count, err
	}
	err = f.Close()
	if err != nil {
		return count, err
	}
	err = ctx.Err()
	if err != nil {
		return count, err
	}
	// Linking within the same directory atomically publishes without overwriting.
	err = os.Link(f.Name(), output)
	if err != nil {
		return count, err
	}
	return count, nil
}
