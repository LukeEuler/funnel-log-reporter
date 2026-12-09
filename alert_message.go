package flr

import (
	"bytes"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/LukeEuler/funnel/model"
)

// AlertTitle is shared by live notification and read-only preview formatting.
func AlertTitle(eligible, total int, duration, interval time.Duration) string {
	return fmt.Sprintf("错误: %d/%d(有效/总数) in %s. interval %s", eligible, total, duration.String(), interval.String())
}

// AlertContent formats messages without touching delivery or deduplication state.
func AlertContent(events []model.Event, groupKeys [][]string, showKeys []string) string {
	record, collection := handleEvents(events, groupKeys)
	return formatAlertGroups(record, collection, showKeys)
}

func formatAlertGroups(groupEventsRecord map[string]int64, collection map[string][]model.Event, showKeys []string) string {
	type tempRecord struct {
		groupTag string
		lastTime int64
	}
	sortList := make([]tempRecord, 0, len(groupEventsRecord))
	for groupTag, lastTime := range groupEventsRecord {
		sortList = append(sortList, tempRecord{groupTag, lastTime})
	}
	sort.SliceStable(sortList, func(i, j int) bool {
		if sortList[i].lastTime == sortList[j].lastTime {
			return sortList[i].groupTag < sortList[j].groupTag
		}
		return sortList[i].lastTime < sortList[j].lastTime
	})

	buffer := bytes.NewBufferString("")

	for idx, item := range sortList {
		groupTag := item.groupTag
		list := collection[groupTag]
		length := len(list)
		tagList := strings.Split(groupTag, sep)
		if idx > 0 {
			buffer.WriteString("\n")
		}
		fmt.Fprintf(buffer, "%v errors %d\n", tagList, length)
		for _, key := range showKeys {
			value, ok := list[length-1].GetValueString(key)
			if ok {
				fmt.Fprintf(buffer, "%s: %s\n", key, strings.TrimSpace(value))
			} else {
				fmt.Fprintf(buffer, "%s -\n", key)
			}
		}
		rule := selectHitRule(list[length-1].GetHitRule())
		if rule != nil {
			fmt.Fprintf(buffer, "rule: %s\n", rule.GetContent())
			fmt.Fprintf(buffer, "threshold: %d次/%s\n", rule.GetTimes(), formatRuleDuration(rule.GetDuration()))
		}
	}
	return buffer.String()
}
