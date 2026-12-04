package flr

import "github.com/LukeEuler/funnel-log-reporter/config"

// ApplyRules evaluates the entire current cache while excluding alert rounds.
// It does not call consumers, clear raw logs or change group history. Cached
// events become a silent baseline so a new rule cannot replay historical alerts.
func (p *Processor) ApplyRules(rules []config.Rule, commit func() error) (int, error) {
	p.workMu.Lock()
	defer p.workMu.Unlock()
	events, err := EvaluateRules(p.lastMessages, config.Conf.TimeKey, config.RuleModels(rules))
	if err != nil {
		return 0, err
	}
	watermark := p.lastEventTime
	valid := 0
	for _, e := range events {
		watermark = max(watermark, e.GetTime())
		if e.Valid() {
			valid++
		}
	}
	err = commit()
	if err != nil {
		return 0, err
	}
	p.lastEventTime = watermark
	p.lastLogs = valid
	return len(events), nil
}
