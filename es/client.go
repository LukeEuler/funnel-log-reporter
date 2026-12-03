package es

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"

	"github.com/elastic/go-elasticsearch/v7"
	"github.com/pkg/errors"
)

type Client struct {
	client *elasticsearch.Client
}

func NewClient(address []string, user, password string) (*Client, error) {
	c, err := elasticsearch.NewClient(elasticsearch.Config{
		Addresses: address,
		Username:  user,
		Password:  password,
	})
	if err != nil {
		return nil, errors.WithStack(err)
	}
	return &Client{
		client: c,
	}, nil
}

type Config struct {
	// MaxResults rejects an oversized query before collecting its pages; zero is unlimited.
	MaxResults    int
	Index         string
	Size          int
	RangeTimeName string
	Terms         []*Term
}

type Term struct {
	Key   string
	Value []string
}

// GetMessageByRange 查询毫秒时间范围 (start, end]；超过 size 时按不相交区间拆分。
func (c *Client) GetMessageByRange(start, end int64, conf *Config) ([]json.RawMessage, error) {
	return c.GetMessageByRangeContext(context.Background(), start, end, conf)
}

// GetMessageByRangeContext permits Web requests to cancel all partition queries.
func (c *Client) GetMessageByRangeContext(ctx context.Context, start, end int64, conf *Config) ([]json.RawMessage, error) {
	if start > end || conf.Size <= 0 {
		return nil, errors.New("invalid ES query range or non-positive size")
	}
	if start == end {
		return []json.RawMessage{}, nil
	}
	sb := newSearchBody(start, end, conf)
	fmt.Println(sb)
	res, err := c.client.Search(
		c.client.Search.WithContext(ctx),
		c.client.Search.WithIndex(conf.Index),
		c.client.Search.WithBody(bytes.NewBufferString(sb.String())),
		c.client.Search.WithTrackTotalHits(true),
		c.client.Search.WithSize(conf.Size),
		c.client.Search.WithSort(conf.RangeTimeName+":asc"),
	)
	if err != nil {
		return nil, errors.WithStack(err)
	}
	defer res.Body.Close() // nolint:errcheck

	if res.IsError() {
		var e map[string]any
		err = json.NewDecoder(res.Body).Decode(&e)
		if err != nil {
			return nil, errors.WithMessage(err, "Error parsing the response body")
		}
		// Print the response status and error information.
		return nil, errors.Errorf("[%s] %s: %s",
			res.Status(),
			e["error"].(map[string]any)["type"],
			e["error"].(map[string]any)["reason"])
	}

	r := new(searchResponse)
	err = json.NewDecoder(res.Body).Decode(r)
	if err != nil {
		return nil, errors.WithStack(err)
	}
	if r.TimedOut || r.Shards.Failed > 0 {
		return nil, errors.New("ES query returned partial results")
	}
	if conf.MaxResults > 0 && r.Hits.Total.Value > conf.MaxResults {
		return nil, errors.Errorf("query exceeds %d logs; narrow the time range", conf.MaxResults)
	}

	if r.Hits.Total.Value <= conf.Size {
		return r.getSource(), nil
	}

	// r.Hits.Total > size
	return c.getMoreMessageByRange(ctx, start, end, r.Hits.Total.Value, conf)
}

// getMoreMessageByRange 将 (start, end] 拆分为相邻且不重叠的左开右闭区间。
func (c *Client) getMoreMessageByRange(ctx context.Context, start, end int64, total int, conf *Config) ([]json.RawMessage, error) {
	if end-start <= 1 {
		return nil, errors.Errorf("cannot split ES query further: %d logs at millisecond %d exceed configured size %d", total, end, conf.Size)
	}
	k := total / conf.Size
	if k*conf.Size < total {
		k++
	}

	result := make([]json.RawMessage, 0, total)
	step := max((end-start)/int64(k), 1)
	for a := start; a < end; {
		b := end
		if step < end-a {
			b = a + step
		}
		mid, err := c.GetMessageByRangeContext(ctx, a, b, conf)
		if err != nil {
			return nil, errors.WithStack(err)
		}
		result = append(result, mid...)
		a = b
	}
	return result, nil
}
