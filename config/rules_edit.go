package config

import (
	"bytes"
	"errors"
	"reflect"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"
)

// tomlStringState tracks strings so a table-looking line inside a multiline
// expression is never treated as a section header. Unsupported layouts fail
// the complete semantic comparison below rather than risk losing data.
const rulesTable = "rules"

type tomlStringState struct {
	quote     byte
	multiline bool
}

func (s *tomlStringState) scan(line string) {
	for i := 0; i < len(line); i++ {
		ch := line[i]
		if s.quote != 0 {
			if s.quote == '"' && ch == '\\' {
				i++
				continue
			}
			if ch != s.quote {
				continue
			}
			if !s.multiline {
				s.quote = 0
				continue
			}
			if i+2 < len(line) && line[i+1] == ch && line[i+2] == ch {
				s.quote = 0
				s.multiline = false
				i += 2
			}
			continue
		}
		if ch == '#' {
			return
		}
		if ch == '"' || ch == '\'' {
			s.quote = ch
			if i+2 < len(line) && line[i+1] == ch && line[i+2] == ch {
				s.multiline = true
				i += 2
			}
		}
	}
}
func ruleHeader(line string) (bool, error) {
	var value map[string]any
	md, err := toml.Decode(line, &value)
	if err != nil {
		return false, errors.New("配置布局不支持安全编辑规则表")
	}
	keys := md.Keys()
	if len(keys) == 0 {
		return false, errors.New("无法识别配置表")
	}
	return keys[0][0] == rulesTable, nil
}
func parseRuleDocument(data []byte) (map[string]any, *Config, error) {
	var tree map[string]any
	_, err := toml.Decode(string(data), &tree)
	if err != nil {
		return nil, nil, errors.New("配置 TOML 无效")
	}
	var conf Config
	md, err := toml.Decode(string(data), &conf)
	if err != nil {
		return nil, nil, errors.New("规则字段格式无效")
	}
	for _, key := range md.Undecoded() {
		if len(key) > 0 && key[0] == rulesTable {
			return nil, nil, errors.New("规则含未知字段，拒绝丢失内容")
		}
	}
	delete(tree, rulesTable)
	return tree, &conf, nil
}
func editRuleDocument(original []byte, rules []Rule) ([]byte, error) {
	originalTree, _, err := parseRuleDocument(original)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	inRules := false
	state := tomlStringState{}
	for _, line := range strings.SplitAfter(string(original), "\n") {
		trimmed := strings.TrimSpace(line)
		outside := state.quote == 0
		if outside && strings.HasPrefix(trimmed, "[") {
			inRules, err = ruleHeader(line)
			if err != nil {
				return nil, err
			}
		}
		if !inRules || (outside && (trimmed == "" || strings.HasPrefix(trimmed, "#"))) {
			out.WriteString(line)
		}
		state.scan(line)
	}
	out.WriteString("\n")
	ordered := append([]Rule{}, rules...)
	sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].Number < ordered[j].Number })
	for _, r := range ordered {
		var section bytes.Buffer
		err = toml.NewEncoder(&section).Encode(map[string]Rule{r.ID: r})
		if err != nil {
			return nil, errors.New("规则无法编码为 TOML")
		}
		// Each encoded rule starts with its escaped table header; prefix once.
		text := section.String()
		out.WriteString("[rules.")
		out.WriteString(strings.TrimPrefix(text, "["))
		out.WriteString("\n")
	}
	newTree, newConf, err := parseRuleDocument(out.Bytes())
	if err != nil {
		return nil, err
	}
	if !reflect.DeepEqual(originalTree, newTree) || RulesDigest(newConf.RuleSnapshot().Rules) != RulesDigest(rules) {
		return nil, errors.New("配置布局无法无损更新规则，请使用独立规则表")
	}
	return out.Bytes(), nil
}
