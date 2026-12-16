package config

import "github.com/BurntSushi/toml"

// MetaData keys are in document order, including quoted IDs and implicit tables.
func ruleDeclarationOrder(md toml.MetaData) []string {
	var order []string
	seen := map[string]bool{}
	for _, key := range md.Keys() {
		if len(key) >= 2 && key[0] == rulesTable && !seen[key[1]] {
			seen[key[1]] = true
			order = append(order, key[1])
		}
	}
	return order
}

func assignInitialNumbers(rules []Rule, order []string) {
	numbers := map[string]int{}
	present := map[string]bool{}
	for _, r := range rules {
		present[r.ID] = true
	}
	for _, id := range order {
		if present[id] && numbers[id] == 0 {
			numbers[id] = len(numbers) + 1
		}
	}
	for _, r := range canonicalRules(rules) {
		if numbers[r.ID] == 0 {
			numbers[r.ID] = len(numbers) + 1
		}
	}
	for i := range rules {
		rules[i].Number = numbers[rules[i].ID]
	}
}

// Caller holds the store mutex. Only successfully published rules reserve numbers.
func (s *RuleStore) numberRules(rules []Rule) []Rule {
	out := append([]Rule{}, rules...)
	next := s.nextNumber
	for i := range out {
		number := s.numbers[out[i].ID]
		if number == 0 {
			next++
			number = next
		}
		out[i].Number = number
	}
	return out
}
