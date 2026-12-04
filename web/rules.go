package web

import (
	"strings"

	"github.com/LukeEuler/funnel/antlr4/parser"
	"github.com/LukeEuler/funnel/model"
	"github.com/antlr4-go/antlr/v4"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

type RuleError struct {
	Index   int    `json:"index"`
	ID      string `json:"id"`
	Field   string `json:"field"`
	Line    int    `json:"line,omitempty"`
	Column  int    `json:"column,omitempty"`
	Message string `json:"message"`
}
type Validation struct {
	Valid  bool        `json:"valid"`
	Errors []RuleError `json:"errors"`
}
type syntaxErrors struct {
	*antlr.DefaultErrorListener
	errors []RuleError
	index  int
	id     string
}

func (s *syntaxErrors) SyntaxError(_ antlr.Recognizer, _ any, line, column int, _ string, _ antlr.RecognitionException) {
	if len(s.errors) < 10 {
		s.errors = append(s.errors, RuleError{s.index, s.id, "content", line, column + 1, "表达式语法无效"})
	}
}
func validateSyntax(content string, index int, id string) []RuleError {
	listener := &syntaxErrors{DefaultErrorListener: antlr.NewDefaultErrorListener(), index: index, id: id}
	lexer := parser.NewMatchLexer(antlr.NewInputStream(content))
	lexer.RemoveErrorListeners()
	lexer.AddErrorListener(listener)
	tokens := antlr.NewCommonTokenStream(lexer, antlr.TokenDefaultChannel)
	tokens.Fill()
	p := parser.NewMatchParser(tokens)
	p.RemoveErrorListeners()
	p.AddErrorListener(listener)
	p.Sentence()
	if p.GetCurrentToken().GetTokenType() != antlr.TokenEOF {
		token := p.GetCurrentToken()
		listener.SyntaxError(p, nil, token.GetLine(), token.GetColumn(), "", nil)
	}
	return listener.errors
}
func ValidateRules(rules []Rule) Validation {
	v := Validation{Valid: true, Errors: []RuleError{}}
	if rules == nil || len(rules) > 200 {
		v.Errors = append(v.Errors, RuleError{Index: -1, Field: "rules", Message: "规则集必须为数组，最多 200 条"})
		v.Valid = false
		return v
	}
	ids := map[string]bool{}
	for i, r := range rules {
		add := func(field, message string) {
			v.Errors = append(v.Errors, RuleError{Index: i, ID: r.ID, Field: field, Message: message})
		}
		if strings.TrimSpace(r.ID) == "" || len(r.ID) > 200 || ids[r.ID] {
			add("id", "ID 不能为空、重复或超过 200 字节")
		}
		ids[r.ID] = true
		if len(r.Name) > 1000 {
			add("name", "名称过长")
		}
		if r.Start < 0 || r.End < 0 || (r.Start > 0 && r.End > 0 && r.Start > r.End) {
			add("start", "生效时间必须非负，结束时间不能早于开始时间")
		}
		if r.Duration < 0 {
			add("duration", "时长不能为负数")
		}
		if r.Times < 0 {
			add("times", "次数不能为负数")
		}
		if len(r.Content) > 4096 {
			add("content", "表达式不能超过 4096 字节")
		} else {
			v.Errors = append(v.Errors, validateSyntax(r.Content, i, r.ID)...)
		}
	}
	v.Valid = len(v.Errors) == 0
	return v
}
func ruleModels(rules []Rule) []model.EventRule { return config.RuleModels(rules) }
func ruleVersion(rules []Rule) string           { return config.RulesDigest(rules) }
