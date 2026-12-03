// Package source provides interchangeable ES and offline log inputs.
package source

import (
	"encoding/json"

	"github.com/LukeEuler/funnel-log-reporter/es"
)

// Reader returns original logs in ascending time order for (start, end].
type Reader interface {
	GetMessageByRange(start, end int64, conf *es.Config) ([]json.RawMessage, error)
}

var _ Reader = (*es.Client)(nil)
