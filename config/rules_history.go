package config

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"time"
)

var ErrHistoryTarget = errors.New("历史版本已不存在或内容已变化，请刷新历史记录")
var errHistoryData = errors.New("规则历史记录无效或无法读取")

// RuleHistoryReader never creates, recovers or changes any files.
type RuleHistoryReader struct{ dir string }
type RuleVersion struct {
	Version       string     `json:"version"`
	Digest        string     `json:"digest"`
	At            *time.Time `json:"at"`
	Operation     string     `json:"operation"`
	SourceVersion string     `json:"source_version,omitempty"`
	RuleCount     int        `json:"rule_count"`
}
type RuleVersionDetail struct {
	RuleVersion
	Rules []Rule `json:"rules"`
}

func NewRuleHistoryReader(configPath string) *RuleHistoryReader {
	return &RuleHistoryReader{dir: configPath + ".rules-history"}
}
func validVersion(id string) bool {
	b, err := hex.DecodeString(id)
	return err == nil && (len(b) == 16 || len(b) == 32)
}
func readHistoryFile(path string) (RuleHistory, error) {
	var record RuleHistory
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return record, ErrHistoryTarget
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 8*1024*1024 {
		return record, errHistoryData
	}
	file, err := os.Open(path)
	if err != nil {
		return record, errHistoryData
	}
	defer file.Close() //nolint:errcheck
	decoder := json.NewDecoder(io.LimitReader(file, 8*1024*1024+1))
	err = decoder.Decode(&record)
	if err != nil {
		return record, errHistoryData
	}
	var extra any
	err = decoder.Decode(&extra)
	if !errors.Is(err, io.EOF) {
		return record, errHistoryData
	}
	if !validVersion(record.Before.Version) || !validVersion(record.After.Version) || record.Before.Rules == nil || record.After.Rules == nil || record.At.IsZero() {
		return record, errHistoryData
	}
	if record.Operation == "" {
		record.Operation = "apply"
	}
	if record.Operation != "apply" && record.Operation != "rollback" {
		return record, errHistoryData
	}
	if record.Operation == "rollback" && !validVersion(record.SourceVersion) {
		return record, errHistoryData
	}
	if record.SourceVersion != "" && !validVersion(record.SourceVersion) {
		return record, errHistoryData
	}
	return record, nil
}
func versionDetail(snapshot RuleSnapshot, at *time.Time, operation, source string) RuleVersionDetail {
	return RuleVersionDetail{RuleVersion: RuleVersion{Version: snapshot.Version, Digest: RulesDigest(snapshot.Rules), At: at, Operation: operation, SourceVersion: source, RuleCount: len(snapshot.Rules)}, Rules: canonicalRules(snapshot.Rules)}
}
func (r *RuleHistoryReader) versions() (map[string]RuleVersionDetail, error) {
	versions := map[string]RuleVersionDetail{}
	info, err := os.Lstat(r.dir)
	if errors.Is(err, os.ErrNotExist) {
		return versions, nil
	}
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, errHistoryData
	}
	entries, err := os.ReadDir(r.dir)
	if err != nil {
		return nil, errHistoryData
	}
	if len(entries) > 200 {
		return nil, errHistoryData
	}
	records := []RuleHistory{}
	for _, entry := range entries {
		if !isHistoryName(entry.Name()) {
			continue
		}
		record, readErr := readHistoryFile(filepath.Join(r.dir, entry.Name()))
		if readErr != nil {
			return nil, readErr
		}
		records = append(records, record)
	}
	for _, record := range records {
		detail := versionDetail(record.After, &record.At, record.Operation, record.SourceVersion)
		previous, exists := versions[detail.Version]
		if exists && previous.Digest != detail.Digest {
			return nil, errHistoryData
		}
		versions[detail.Version] = detail
	}
	for _, record := range records {
		detail := versionDetail(record.Before, nil, "baseline", "")
		previous, exists := versions[detail.Version]
		if exists && previous.Digest != detail.Digest {
			return nil, errHistoryData
		}
		if !exists {
			versions[detail.Version] = detail
		}
	}
	return versions, nil
}
func (r *RuleHistoryReader) List() ([]RuleVersion, error) {
	versions, err := r.versions()
	if err != nil {
		return nil, err
	}
	out := make([]RuleVersion, 0, len(versions))
	for _, v := range versions {
		out = append(out, v.RuleVersion)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].At == nil && out[j].At != nil {
			return false
		}
		if out[j].At == nil && out[i].At != nil {
			return true
		}
		if out[i].At != nil && !out[i].At.Equal(*out[j].At) {
			return out[i].At.After(*out[j].At)
		}
		return out[i].Version < out[j].Version
	})
	return out, nil
}
func (r *RuleHistoryReader) Get(version string) (RuleVersionDetail, error) {
	if !validVersion(version) {
		return RuleVersionDetail{}, ErrHistoryTarget
	}
	versions, err := r.versions()
	if err != nil {
		return RuleVersionDetail{}, err
	}
	value, ok := versions[version]
	if !ok {
		return RuleVersionDetail{}, ErrHistoryTarget
	}
	return value, nil
}
func (s *RuleStore) Rollback(ctx context.Context, base, target, digest string, guard RuleGuard, validate func([]Rule) error) (ApplyResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	reader := NewRuleHistoryReader(s.path)
	selected, err := reader.Get(target)
	if err != nil {
		return ApplyResult{}, err
	}
	if digest == "" || selected.Digest != digest {
		return ApplyResult{}, ErrHistoryTarget
	}
	if validate == nil || guard == nil {
		return ApplyResult{}, errors.New("回退校验或告警重算入口未连接")
	}
	err = validate(selected.Rules)
	if err != nil {
		return ApplyResult{}, err
	}
	guarded := func(rules []Rule, commit func() error) (int, error) {
		return guard(rules, func() error {
			fresh, readErr := reader.Get(target)
			if readErr != nil {
				return readErr
			}
			if fresh.Digest != digest {
				return ErrHistoryTarget
			}
			return commit()
		})
	}
	return s.applyLocked(ctx, base, selected.Rules, guarded, "rollback", target)
}
