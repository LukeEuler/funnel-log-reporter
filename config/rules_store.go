package config

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/BurntSushi/toml"
)

var ErrRuleConflict = errors.New("规则版本或配置文件已变化，请重新加载基线")

type RuleStore struct {
	numbers     map[string]int
	nextNumber  int
	mu          sync.Mutex
	current     atomic.Pointer[RuleSnapshot]
	path        string
	fingerprint string
	// Tests inject failures at transaction boundaries without changing real files.
	fail func(string) error
}
type RuleHistory struct {
	Operation     string       `json:"operation,omitempty"`
	SourceVersion string       `json:"source_version,omitempty"`
	At            time.Time    `json:"at"`
	Before        RuleSnapshot `json:"before"`
	After         RuleSnapshot `json:"after"`
	FileHash      string       `json:"file_hash"`
}
type ApplyResult struct {
	Version    string `json:"version"`
	Recomputed int    `json:"recomputed"`
	Warning    string `json:"warning,omitempty"`
}

// RuleGuard must call commit only after candidate evaluation succeeds, and must
// keep the processor locked until commit and its deduplication rebase finish.
type RuleGuard func([]Rule, func() error) (int, error)

func fileDigest(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }
func newVersion() (string, error) {
	var id [16]byte
	_, err := rand.Read(id[:])
	return hex.EncodeToString(id[:]), err
}
func openRuleStore(path string, initial RuleSnapshot) (*RuleStore, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("无法读取规则配置文件")
	}
	var disk Config
	md, err := toml.Decode(string(data), &disk)
	if err != nil {
		return nil, errors.New("规则配置无法解析")
	}
	if RulesDigest(disk.RuleSnapshot().Rules) != RulesDigest(initial.Rules) {
		return nil, ErrRuleConflict
	}
	initial.Version, err = newVersion()
	if err != nil {
		return nil, err
	}
	assignInitialNumbers(initial.Rules, ruleDeclarationOrder(md))
	s := &RuleStore{path: path, fingerprint: fileDigest(data), numbers: map[string]int{}}
	for _, r := range initial.Rules {
		s.numbers[r.ID] = r.Number
		s.nextNumber = max(s.nextNumber, r.Number)
	}
	s.current.Store(&initial)
	err = s.recoverHistory()
	if err == nil {
		err = s.restoreVersion()
	}
	return s, err
}
func (s *RuleStore) Snapshot() RuleSnapshot {
	p := s.current.Load()
	return RuleSnapshot{p.Version, append([]Rule{}, p.Rules...)}
}
func (s *RuleStore) historyDir() string { return s.path + ".rules-history" }

const historyTimeFormat = "20060102T150405.000000000"

func isHistoryName(name string) bool {
	if !strings.HasSuffix(name, ".json") {
		return false
	}
	stamp, id, ok := strings.Cut(strings.TrimSuffix(name, ".json"), "-")
	_, err := time.Parse(historyTimeFormat, stamp)
	decoded, hexErr := hex.DecodeString(id)
	return ok && err == nil && hexErr == nil && len(decoded) == 16
}
func (s *RuleStore) restoreVersion() error {
	entries, err := os.ReadDir(s.historyDir())
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, e := range slices.Backward(entries) {
		if !isHistoryName(e.Name()) {
			continue
		}
		data, readErr := os.ReadFile(filepath.Join(s.historyDir(), e.Name()))
		if readErr != nil {
			return readErr
		}
		var record RuleHistory
		readErr = json.Unmarshal(data, &record)
		if readErr != nil {
			return errors.New("规则历史记录损坏")
		}
		if record.FileHash == s.fingerprint && RulesDigest(record.After.Rules) == RulesDigest(s.Snapshot().Rules) {
			next := s.Snapshot()
			next.Version = record.After.Version
			s.current.Store(&next)
			return nil
		}
	}
	return nil
}
func (s *RuleStore) check(stage string) error {
	if s.fail != nil {
		return s.fail(stage)
	}
	return nil
}
func (s *RuleStore) readCurrent() ([]byte, os.FileMode, error) {
	info, err := os.Lstat(s.path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, 0, errors.New("配置文件必须是普通文件，不能是符号链接")
	}
	data, err := os.ReadFile(s.path)
	if err != nil {
		return nil, 0, errors.New("无法读取配置文件")
	}
	if fileDigest(data) != s.fingerprint {
		return nil, 0, ErrRuleConflict
	}
	return data, info.Mode().Perm(), nil
}
func syncDirectory(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close() //nolint:errcheck
	return f.Sync()
}
func prepareFile(dir, pattern string, data []byte, mode os.FileMode) (string, error) {
	f, err := os.CreateTemp(dir, pattern)
	if err != nil {
		return "", err
	}
	name := f.Name()
	ok := false
	defer func() {
		_ = f.Close()
		if !ok {
			_ = os.Remove(name)
		}
	}()
	err = f.Chmod(mode)
	if err != nil {
		return "", err
	}
	_, err = f.Write(data)
	if err != nil {
		return "", err
	}
	err = f.Sync()
	if err != nil {
		return "", err
	}
	err = f.Close()
	if err != nil {
		return "", err
	}
	ok = true
	return name, nil
}
func (s *RuleStore) ensureHistory() error {
	err := os.Mkdir(s.historyDir(), 0700)
	if err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	info, err := os.Lstat(s.historyDir())
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm()&0077 != 0 {
		return errors.New("规则历史目录必须是仅当前用户可访问的普通目录")
	}
	return nil
}
func (s *RuleStore) prepareHistory(record RuleHistory) (string, error) {
	err := s.ensureHistory()
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(record)
	if err != nil {
		return "", err
	}
	temp, err := prepareFile(s.historyDir(), ".record-*", data, 0600)
	if err != nil {
		return "", err
	}
	defer os.Remove(temp) //nolint:errcheck
	pending := filepath.Join(s.historyDir(), record.At.UTC().Format(historyTimeFormat)+"-"+record.After.Version+".pending.json")
	err = os.Rename(temp, pending)
	if err != nil {
		return "", err
	}
	err = syncDirectory(s.historyDir())
	return pending, err
}
func (s *RuleStore) finishHistory(pending string) error {
	err := os.Rename(pending, strings.TrimSuffix(pending, ".pending.json")+".json")
	if err != nil {
		return err
	}
	err = syncDirectory(s.historyDir())
	if err != nil {
		return err
	}
	return s.pruneHistory()
}
func (s *RuleStore) pruneHistory() error {
	entries, err := os.ReadDir(s.historyDir())
	if err != nil {
		return err
	}
	var names []string
	for _, e := range entries {
		if isHistoryName(e.Name()) {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for len(names) > 20 {
		err = os.Remove(filepath.Join(s.historyDir(), names[0]))
		if err != nil {
			return err
		}
		names = names[1:]
	}
	return syncDirectory(s.historyDir())
}
func (s *RuleStore) recoverHistory() error {
	entries, err := os.ReadDir(s.historyDir())
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	err = s.ensureHistory()
	if err != nil {
		return err
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".pending.json") {
			continue
		}
		name := filepath.Join(s.historyDir(), e.Name())
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		var record RuleHistory
		err = json.Unmarshal(data, &record)
		if err != nil {
			return errors.New("规则历史准备记录损坏")
		}
		if record.FileHash == s.fingerprint {
			err = s.finishHistory(name)
		} else {
			err = os.Remove(name)
		}
		if err != nil {
			return err
		}
	}
	return nil
}
func (s *RuleStore) Apply(ctx context.Context, base string, rules []Rule, guard RuleGuard) (ApplyResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.applyLocked(ctx, base, rules, guard, "apply", "")
}

func (s *RuleStore) applyLocked(ctx context.Context, base string, rules []Rule, guard RuleGuard, operation, source string) (ApplyResult, error) {
	result := ApplyResult{}
	err := ctx.Err()
	if err != nil {
		return result, err
	}
	before := s.Snapshot()
	if base == "" || base != before.Version {
		return result, ErrRuleConflict
	}
	original, mode, err := s.readCurrent()
	if err != nil {
		return result, err
	}
	rules = s.numberRules(rules)
	candidate, err := editRuleDocument(original, rules)
	if err != nil {
		return result, err
	}
	version, err := newVersion()
	if err != nil {
		return result, err
	}
	next := RuleSnapshot{version, canonicalRules(rules)}
	err = s.recoverHistory()
	if err != nil {
		return result, errors.New("规则历史恢复失败")
	}
	if guard == nil {
		return result, errors.New("告警重算入口未连接")
	}
	commit := func() error {
		return s.publishCandidate(ctx, mode, candidate, before, next, &result, operation, source)
	}
	result.Recomputed, err = guard(append([]Rule{}, next.Rules...), commit)
	return result, err
}

func (s *RuleStore) publishCandidate(ctx context.Context, mode os.FileMode, candidate []byte, before, next RuleSnapshot, result *ApplyResult, operation, source string) error {
	commitErr := ctx.Err()
	if commitErr != nil {
		return commitErr
	}
	pending, commitErr := s.prepareHistory(RuleHistory{At: time.Now(), Before: before, After: next, FileHash: fileDigest(candidate), Operation: operation, SourceVersion: source})
	if commitErr != nil {
		return errors.New("规则历史准备失败")
	}
	committed := false
	defer func() {
		if !committed {
			_ = os.Remove(pending)
		}
	}()
	commitErr = s.check("after_history")
	if commitErr != nil {
		return commitErr
	}
	temp, commitErr := prepareFile(filepath.Dir(s.path), ".rules-config-*", candidate, mode)
	if commitErr != nil {
		return errors.New("配置临时文件写入失败")
	}
	defer os.Remove(temp) //nolint:errcheck
	_, _, commitErr = s.readCurrent()
	if commitErr != nil {
		return commitErr
	}
	commitErr = s.check("before_rename")
	if commitErr != nil {
		return commitErr
	}
	commitErr = ctx.Err()
	if commitErr != nil {
		return commitErr
	}
	commitErr = os.Rename(temp, s.path)
	if commitErr != nil {
		return errors.New("配置原子替换失败")
	}
	committed = true
	afterReplaceErr := s.check("after_replace")
	// Past this point the config is authoritative: publish even if directory
	// sync or history finalization fails, and return success with a warning.
	s.fingerprint = fileDigest(candidate)
	s.current.Store(&next)
	for _, r := range next.Rules {
		s.numbers[r.ID] = r.Number
		s.nextNumber = max(s.nextNumber, r.Number)
	}
	result.Version = next.Version
	commitErr = syncDirectory(filepath.Dir(s.path))
	if commitErr != nil {
		result.Warning = "配置已应用，目录同步未确认，需检查磁盘持久性"
	}
	commitErr = s.check("after_rename")
	if afterReplaceErr != nil {
		commitErr = afterReplaceErr
	}
	if commitErr == nil {
		commitErr = s.finishHistory(pending)
	}
	if commitErr != nil {
		result.Warning += "配置已应用，版本记录待恢复；重启或下次应用将重试"
	}
	return nil
}
