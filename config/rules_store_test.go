package config

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/BurntSushi/toml"
)

const editableConfig = `# keep root comment
duration_s = 60
time_key = ["time"]
extra_root = "keep"
[web] # keep web
enable = true
rules_write_enable = true
address = "127.0.0.1:0"
[rules."old.id"]
name = "old"
content = '''level = 'error'
| message > '[looks.like.table]'
'''
times = 2
duration = 60
# keep comment between tables
[es] # keep es
range_time_name = "@timestamp"
size = 100
password = "SECRET_NOT_IN_HISTORY"
extra_key = "preserve"
`

func newTestStore(t *testing.T) (*Config, *RuleStore, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.toml")
	err := os.WriteFile(path, []byte(editableConfig), 0640)
	if err != nil {
		t.Fatal(err)
	}
	var c Config
	_, err = toml.Decode(editableConfig, &c)
	if err != nil {
		t.Fatal(err)
	}
	store, err := c.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	return &c, store, path
}
func testGuard(_ []Rule, commit func() error) (int, error) { return 7, commit() }
func draftRule() []Rule {
	return []Rule{{ID: "new.id", Content: "level +", Duration: 0, Times: 0, Name: "new"}}
}
func TestEditRuleDocumentPreservesOtherBytes(t *testing.T) {
	for _, rules := range [][]Rule{draftRule(), {}} {
		data, err := editRuleDocument([]byte(editableConfig), rules)
		if err != nil {
			t.Fatal(err)
		}
		for _, part := range []string{"# keep root comment\nduration_s = 60\ntime_key = [\"time\"]\nextra_root = \"keep\"\n", "[web] # keep web\nenable = true\nrules_write_enable = true\naddress = \"127.0.0.1:0\"\n", "# keep comment between tables\n[es] # keep es\nrange_time_name = \"@timestamp\"\nsize = 100\npassword = \"SECRET_NOT_IN_HISTORY\"\nextra_key = \"preserve\"\n"} {
			if !strings.Contains(string(data), part) {
				t.Fatalf("lost non-rule bytes: %q", part)
			}
		}
		_, conf, err := parseRuleDocument(data)
		if err != nil || RulesDigest(conf.RuleSnapshot().Rules) != RulesDigest(rules) {
			t.Fatalf("rules round trip: %s %v", data, err)
		}
	}
	for _, bad := range []string{strings.Replace(editableConfig, "times = 2", "unknown = 2", 1), "rules.old.content = \"x +\"\n", "rules = {old = {content = \"x +\"}}\n"} {
		_, err := editRuleDocument([]byte(bad), draftRule())
		if err == nil {
			t.Fatalf("unsupported document silently rewritten: %s", bad)
		}
	}
}

//nolint:gocyclo // Check persistence, version, permissions and privacy for one commit.
func TestRuleStoreApplyRestartConflictAndIsolation(t *testing.T) {
	c, store, path := newTestStore(t)
	old := store.Snapshot()
	old.Rules[0].Content = "mutated local copy"
	if store.Snapshot().Rules[0].Content == old.Rules[0].Content {
		t.Fatal("snapshot is mutable")
	}
	result, err := store.Apply(context.Background(), old.Version, draftRule(), testGuard)
	if err != nil {
		t.Fatal(err)
	}
	if result.Recomputed != 7 || result.Version == old.Version || result.Warning != "" {
		t.Fatalf("result: %+v", result)
	}
	if c.GetRules()[0].GetUniqueID() != "new.id" {
		t.Fatal("runtime did not switch")
	}
	_, err = store.Apply(context.Background(), old.Version, draftRule(), testGuard)
	if !errors.Is(err, ErrRuleConflict) {
		t.Fatalf("stale accepted: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0640 {
		t.Fatalf("mode: %v %v", info, err)
	}
	var restarted Config
	_, err = toml.Decode(string(data), &restarted)
	if err != nil {
		t.Fatal(err)
	}
	_, err = restarted.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if RulesDigest(restarted.RuleSnapshot().Rules) != RulesDigest(draftRule()) {
		t.Fatal("restart rules differ")
	}
	if restarted.RuleSnapshot().Version != result.Version {
		t.Fatal("successful version identity was not restored")
	}
	entries, err := os.ReadDir(store.historyDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		record, readErr := os.ReadFile(filepath.Join(store.historyDir(), e.Name()))
		if readErr != nil || strings.Contains(string(record), "SECRET_NOT_IN_HISTORY") {
			t.Fatal("history contains non-rule config")
		}
	}
	err = os.WriteFile(path, append(data, []byte("\n# external edit\n")...), 0640)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.Apply(context.Background(), store.Snapshot().Version, []Rule{}, testGuard)
	if !errors.Is(err, ErrRuleConflict) {
		t.Fatalf("external edit overwritten: %v", err)
	}
}
func TestRuleStoreFailuresAndPendingRecovery(t *testing.T) {
	for _, stage := range []string{"before_rename", "after_rename"} {
		t.Run(stage, func(t *testing.T) {
			checkStoreFailure(t, stage)
		})
	}
	_, store, path := newTestStore(t)
	before := store.Snapshot()
	err := os.WriteFile(store.historyDir(), []byte("not a directory"), 0600)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.Apply(context.Background(), before.Version, draftRule(), testGuard)
	data, readErr := os.ReadFile(path)
	if err == nil || readErr != nil || string(data) != editableConfig || store.Snapshot().Version != before.Version {
		t.Fatal("history failure modified rules")
	}
}
func TestRuleStoreConcurrentCASAndRetention(t *testing.T) {
	_, store, _ := newTestStore(t)
	base := store.Snapshot().Version
	var wg sync.WaitGroup
	var mu sync.Mutex
	success := 0
	for range 4 {
		wg.Go(func() {
			_, err := store.Apply(context.Background(), base, draftRule(), testGuard)
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				success++
			} else if !errors.Is(err, ErrRuleConflict) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if success != 1 {
		t.Fatalf("successful competing applications: %d", success)
	}
	for range 22 {
		_, err := store.Apply(context.Background(), store.Snapshot().Version, draftRule(), testGuard)
		if err != nil {
			t.Fatal(err)
		}
	}
	entries, err := os.ReadDir(store.historyDir())
	if err != nil || len(entries) != 20 {
		t.Fatalf("retention: %d %v", len(entries), err)
	}
}

func checkStoreFailure(t *testing.T, stage string) {
	t.Helper()
	_, store, path := newTestStore(t)
	before := store.Snapshot()
	store.fail = func(at string) error {
		if at == stage {
			return errors.New("injected failure")
		}
		return nil
	}
	result, err := store.Apply(context.Background(), before.Version, draftRule(), testGuard)
	if stage == "before_rename" {
		if err == nil || store.Snapshot().Version != before.Version {
			t.Fatalf("failed save changed runtime: %+v %v", result, err)
		}
	} else if err != nil || result.Warning == "" || store.Snapshot().Version == before.Version {
		t.Fatalf("post-commit ambiguous failure: %+v %v", result, err)
	}
	data, readErr := os.ReadFile(path)
	if readErr != nil {
		t.Fatal(readErr)
	}
	var conf Config
	_, readErr = toml.Decode(string(data), &conf)
	if readErr != nil {
		t.Fatal(readErr)
	}
	recovered, recoverErr := conf.OpenRuleStore(path)
	if recoverErr != nil {
		t.Fatal(recoverErr)
	}
	if stage == "after_rename" && RulesDigest(recovered.Snapshot().Rules) != RulesDigest(draftRule()) {
		t.Fatal("pending config not recovered")
	}
	entries, readErr := os.ReadDir(store.historyDir())
	if readErr != nil {
		t.Fatal(readErr)
	}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".pending.json") {
			t.Fatal("pending not reconciled")
		}
	}
}

func TestRuleStoreCrashHelper(t *testing.T) {
	path := os.Getenv("T012_CRASH_CONFIG")
	if path == "" {
		return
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
	store, err := conf.OpenRuleStore(path)
	if err != nil {
		t.Fatal(err)
	}
	store.fail = func(stage string) error {
		if stage == os.Getenv("T012_CRASH_STAGE") {
			os.Exit(77)
		}
		return nil
	}
	_, err = store.Apply(context.Background(), store.Snapshot().Version, draftRule(), testGuard)
	t.Fatalf("expected process exit, got %v", err)
}

func TestRuleStoreRecoversProcessExitAtCommitBoundary(t *testing.T) {
	for _, stage := range []string{"after_history", "after_replace"} {
		t.Run(stage, func(t *testing.T) {
			checkProcessExitRecovery(t, stage)
		})
	}
}

func checkProcessExitRecovery(t *testing.T, stage string) {
	t.Helper()
	_, store, path := newTestStore(t)
	before := store.Snapshot()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(executable, "-test.run=^TestRuleStoreCrashHelper$")
	cmd.Env = append(os.Environ(), "T012_CRASH_CONFIG="+path, "T012_CRASH_STAGE="+stage)
	output, err := cmd.CombinedOutput()
	var exited *exec.ExitError
	if !errors.As(err, &exited) || exited.ExitCode() != 77 {
		t.Fatalf("child: %v %s", err, output)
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
	if err != nil {
		t.Fatal(err)
	}
	want := before.Rules
	if stage == "after_replace" {
		want = draftRule()
	}
	if RulesDigest(conf.RuleSnapshot().Rules) != RulesDigest(want) {
		t.Fatal("wrong recovered rules")
	}
	entries, err := os.ReadDir(store.historyDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".pending.json") {
			t.Fatal("incomplete record not reconciled")
		}
	}
}
