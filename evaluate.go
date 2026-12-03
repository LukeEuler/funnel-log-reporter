package flr

import (
	"encoding/json"
	"sync"

	"github.com/LukeEuler/funnel/common"
	"github.com/LukeEuler/funnel/event"
	"github.com/LukeEuler/funnel/model"

	"github.com/LukeEuler/funnel-log-reporter/config"
)

// funnel's parser has a package-global mutable listener. Serialize all callers,
// including the alert loop, while keeping each request's data and rules separate.
var evaluationMu sync.Mutex

// Evaluate uses the same rule engine for the alert loop and read-only Web queries.
func Evaluate(raw []json.RawMessage, conf *config.Config) ([]model.Event, error) {
	data := make([]model.EventData, 0, len(raw))
	for _, item := range raw {
		data = append(data, common.NewJSONData(item).SetTimeKeys(conf.TimeKey...))
	}
	evaluationMu.Lock()
	defer evaluationMu.Unlock()
	return event.Draw(data, conf.GetRules())
}
