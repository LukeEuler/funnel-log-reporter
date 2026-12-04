package config

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/BurntSushi/toml"
)

func acceptHistoryRules(_ []Rule) error { return nil }
func TestHistoryBaselineRollbackAndRestart(t *testing.T) {
	_, store, path := newTestStore(t)
	baseline := store.Snapshot()
	_, err := store.Apply(context.Background(), baseline.Version, draftRule(), testGuard)
	if err != nil {
		t.Fatal(err)
	}
	reader := NewRuleHistoryReader(path)
	versions, err := reader.List()
	if err != nil || len(versions) != 2 {
		t.Fatalf("history: %+v %v", versions, err)
	}
	original, err := reader.Get(baseline.Version)
	if err != nil || original.At != nil || original.Operation != "baseline" {
		t.Fatalf("baseline: %+v %v", original, err)
	}
	before := store.Snapshot()
	result, err := store.Rollback(context.Background(), before.Version, original.Version, original.Digest, testGuard, acceptHistoryRules)
	if err != nil || result.Version == original.Version || result.Version == before.Version || RulesDigest(store.Snapshot().Rules) != original.Digest {
		t.Fatalf("rollback: %+v %v", result, err)
	}
	detail, err := reader.Get(result.Version)
	if err != nil || detail.Operation != "rollback" || detail.SourceVersion != baseline.Version {
		t.Fatalf("provenance: %+v %v", detail, err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var conf Config
	_, err = toml.Decode(string(data), &conf)
	if err != nil {
		t.Fatal(err)
	}
	_, err = conf.OpenRuleStore(path)
	if err != nil || conf.RuleSnapshot().Version != result.Version || RulesDigest(conf.RuleSnapshot().Rules) != original.Digest {
		t.Fatalf("restart: %+v %v", conf.RuleSnapshot(), err)
	}
}

//nolint:gocyclo // Verify read-only behavior and whitelist output against a legacy record.
func TestHistoryReadOnlyLegacyPrivacyAndPending(t *testing.T) {
	_, store, path := newTestStore(t)
	reader := NewRuleHistoryReader(path)
	list, err := reader.List()
	if err != nil || len(list) != 0 {
		t.Fatal("missing directory should be empty")
	}
	_, err = os.Stat(store.historyDir())
	if !errors.Is(err, os.ErrNotExist) {
		t.Fatal("read created directory")
	}
	before := store.Snapshot()
	_, err = store.Apply(context.Background(), before.Version, draftRule(), testGuard)
	if err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(store.historyDir())
	if err != nil {
		t.Fatal(err)
	}
	recordPath := filepath.Join(store.historyDir(), entries[0].Name())
	data, err := os.ReadFile(recordPath)
	if err != nil {
		t.Fatal(err)
	}
	var raw map[string]any
	err = json.Unmarshal(data, &raw)
	if err != nil {
		t.Fatal(err)
	}
	delete(raw, "operation")
	raw["secret"] = "DO_NOT_EXPOSE_EXTRA"
	raw["file_hash"] = "DO_NOT_EXPOSE_HASH"
	legacy, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	err = os.WriteFile(recordPath, legacy, 0600)
	if err != nil {
		t.Fatal(err)
	}
	pending := strings.TrimSuffix(recordPath, ".json") + ".pending.json"
	err = os.WriteFile(pending, []byte("broken pending ignored"), 0600)
	if err != nil {
		t.Fatal(err)
	}
	list, err = reader.List()
	if err != nil || len(list) != 2 {
		t.Fatalf("legacy: %+v %v", list, err)
	}
	detail, err := reader.Get(store.Snapshot().Version)
	if err != nil || detail.Operation != "apply" {
		t.Fatal("legacy operation not defaulted")
	}
	public, err := json.Marshal(detail)
	if err != nil || strings.Contains(string(public), "DO_NOT_EXPOSE") {
		t.Fatal("history response exposed private fields")
	}
	unchanged, err := os.ReadFile(recordPath)
	if err != nil || string(unchanged) != string(legacy) {
		t.Fatal("read modified record")
	}
	_, err = os.Stat(pending)
	if err != nil {
		t.Fatal("read recovered pending")
	}
	err = os.WriteFile(recordPath, []byte("broken"), 0600)
	if err != nil {
		t.Fatal(err)
	}
	_, err = reader.List()
	if err == nil {
		t.Fatal("corrupt record silently ignored")
	}
}
func TestRollbackRejectsStaleChangedMissingAndFailure(t *testing.T) {
	_, store, path := newTestStore(t)
	base := store.Snapshot()
	_, err := store.Apply(context.Background(), base.Version, draftRule(), testGuard)
	if err != nil {
		t.Fatal(err)
	}
	reader := NewRuleHistoryReader(path)
	target, err := reader.Get(base.Version)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"../config.toml", "", strings.Repeat("f", 32)} {
		_, getErr := reader.Get(id)
		if !errors.Is(getErr, ErrHistoryTarget) {
			t.Fatalf("unknown target: %v", getErr)
		}
	}
	_, err = store.Rollback(context.Background(), base.Version, target.Version, target.Digest, testGuard, acceptHistoryRules)
	if !errors.Is(err, ErrRuleConflict) {
		t.Fatalf("stale: %v", err)
	}
	_, err = store.Rollback(context.Background(), store.Snapshot().Version, target.Version, "changed", testGuard, acceptHistoryRules)
	if !errors.Is(err, ErrHistoryTarget) {
		t.Fatalf("digest: %v", err)
	}
	before := store.Snapshot()
	store.fail = func(stage string) error {
		if stage == "before_rename" {
			return errors.New("disk failure")
		}
		return nil
	}
	_, err = store.Rollback(context.Background(), before.Version, target.Version, target.Digest, testGuard, acceptHistoryRules)
	if err == nil || store.Snapshot().Version != before.Version {
		t.Fatal("failed rollback changed state")
	}
	store.fail = nil
	guard := func(_ []Rule, commit func() error) (int, error) {
		entries, readErr := os.ReadDir(store.historyDir())
		if readErr != nil {
			return 0, readErr
		}
		for _, e := range entries {
			if isHistoryName(e.Name()) {
				readErr = os.Remove(filepath.Join(store.historyDir(), e.Name()))
				if readErr != nil {
					return 0, readErr
				}
			}
		}
		return 0, commit()
	}
	_, err = store.Rollback(context.Background(), before.Version, target.Version, target.Digest, guard, acceptHistoryRules)
	if !errors.Is(err, ErrHistoryTarget) || store.Snapshot().Version != before.Version {
		t.Fatalf("target removed during computation: %v", err)
	}
}
func TestConcurrentRollbackCAS(t *testing.T) {
	_, store, path := newTestStore(t)
	original := store.Snapshot()
	_, err := store.Apply(context.Background(), original.Version, draftRule(), testGuard)
	if err != nil {
		t.Fatal(err)
	}
	target, err := NewRuleHistoryReader(path).Get(original.Version)
	if err != nil {
		t.Fatal(err)
	}
	base := store.Snapshot().Version
	var mu sync.Mutex
	success := 0
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			_, applyErr := store.Rollback(context.Background(), base, target.Version, target.Digest, testGuard, acceptHistoryRules)
			mu.Lock()
			defer mu.Unlock()
			if applyErr == nil {
				success++
			} else if !errors.Is(applyErr, ErrRuleConflict) {
				t.Error(applyErr)
			}
		})
	}
	wg.Wait()
	if success != 1 {
		t.Fatalf("successful competing rollbacks: %d", success)
	}
}

func TestRollbackRejectsHistoryEditedDuringRecalculation(t *testing.T) {
	_, store, path := newTestStore(t)
	original := store.Snapshot()
	_, err := store.Apply(context.Background(), original.Version, draftRule(), testGuard)
	if err != nil {
		t.Fatal(err)
	}
	target, err := NewRuleHistoryReader(path).Get(original.Version)
	if err != nil {
		t.Fatal(err)
	}
	base := store.Snapshot().Version
	guard := func(_ []Rule, commit func() error) (int, error) {
		entries, readErr := os.ReadDir(store.historyDir())
		if readErr != nil {
			return 0, readErr
		}
		name := filepath.Join(store.historyDir(), entries[0].Name())
		record, readErr := readHistoryFile(name)
		if readErr != nil {
			return 0, readErr
		}
		record.Before.Rules[0].Content = "level +"
		data, readErr := json.Marshal(record)
		if readErr != nil {
			return 0, readErr
		}
		readErr = os.WriteFile(name, data, 0600)
		if readErr != nil {
			return 0, readErr
		}
		return 0, commit()
	}
	_, err = store.Rollback(context.Background(), base, target.Version, target.Digest, guard, acceptHistoryRules)
	if !errors.Is(err, ErrHistoryTarget) || store.Snapshot().Version != base {
		t.Fatalf("changed history was accepted: %v", err)
	}
}

func TestHistoryRejectsSymlinkDirectory(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "config.toml")
	err := os.Symlink(t.TempDir(), path+".rules-history")
	if err != nil {
		t.Fatal(err)
	}
	_, err = NewRuleHistoryReader(path).List()
	if err == nil {
		t.Fatal("symlink directory accepted")
	}
}
