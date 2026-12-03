package es

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/elastic/go-elasticsearch/v7/esapi"
)

// Dump writes one original _source per line using a scroll snapshot.
func (c *Client) Dump(ctx context.Context, from, to int64, conf *Config, out io.Writer) (int, error) {
	if from > to || conf.Size <= 0 || conf.Index == "" || conf.RangeTimeName == "" {
		return 0, errors.New("invalid dump range or ES index/size/time field")
	}
	var scrollID string
	defer func() {
		if scrollID != "" {
			cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			res, err := c.client.ClearScroll(c.client.ClearScroll.WithContext(cleanup), c.client.ClearScroll.WithScrollID(scrollID))
			if err == nil {
				_ = res.Body.Close()
			}
		}
	}()

	res, err := c.client.Search(
		c.client.Search.WithContext(ctx), c.client.Search.WithIndex(conf.Index),
		c.client.Search.WithBody(bytes.NewBufferString(newSearchBody(from, to, conf).String())),
		c.client.Search.WithSize(conf.Size), c.client.Search.WithSort(conf.RangeTimeName+":asc"),
		c.client.Search.WithScroll(time.Minute), c.client.Search.WithAllowPartialSearchResults(false),
		c.client.Search.WithTrackTotalHits(true),
	)
	count, total := 0, -1
	for {
		if err != nil {
			return count, err
		}
		page, readErr := readDumpPage(res)
		if page.ScrollID != "" {
			scrollID = page.ScrollID
		}
		if readErr != nil {
			return count, readErr
		}
		if total < 0 {
			if page.Hits.Total.Relation != "eq" {
				return count, errors.New("ES did not return an exact total")
			}
			total = page.Hits.Total.Value
		}
		if len(page.Hits.Hits) == 0 {
			if count != total {
				return count, fmt.Errorf("incomplete dump: got %d logs, expected %d", count, total)
			}
			return count, ctx.Err()
		}
		written, writeErr := writeDumpPage(ctx, page, out)
		count += written
		if writeErr != nil {
			return count, writeErr
		}
		if scrollID == "" {
			return count, errors.New("ES response missing _scroll_id")
		}
		res, err = c.client.Scroll(c.client.Scroll.WithContext(ctx), c.client.Scroll.WithScrollID(scrollID), c.client.Scroll.WithScroll(time.Minute))
	}
}

type dumpPage struct {
	searchResponse
	ScrollID string `json:"_scroll_id"`
}

func readDumpPage(res *esapi.Response) (dumpPage, error) {
	defer res.Body.Close() // nolint:errcheck
	var page dumpPage
	if res.IsError() {
		return page, fmt.Errorf("ES dump request failed: %s", res.Status())
	}
	err := json.NewDecoder(res.Body).Decode(&page)
	if err != nil {
		return page, err
	}
	if page.TimedOut || page.Shards.Failed > 0 {
		return page, fmt.Errorf("ES returned partial results (timeout=%t, failed shards=%d)", page.TimedOut, page.Shards.Failed)
	}
	return page, nil
}

func writeDumpPage(ctx context.Context, page dumpPage, out io.Writer) (int, error) {
	for i, hit := range page.Hits.Hits {
		err := ctx.Err()
		if err != nil {
			return i, err
		}
		if hit == nil || len(hit.Source) == 0 || bytes.Equal(hit.Source, []byte("null")) {
			return i, errors.New("ES hit has no _source")
		}
		var compact bytes.Buffer
		err = json.Compact(&compact, hit.Source)
		if err != nil {
			return i, err
		}
		compact.WriteByte('\n')
		_, err = compact.WriteTo(out)
		if err != nil {
			return i, err
		}
	}
	return len(page.Hits.Hits), nil
}
