package config

import (
	"testing"

	"github.com/BurntSushi/toml"
)

func TestOptionalWebConfig(t *testing.T) {
	var conf Config
	_, err := toml.Decode("duration_s = 3600", &conf)
	if err != nil || conf.Web.Enable {
		t.Fatal("missing web config should be disabled")
	}
	_, err = toml.Decode("[web]\nenable = false\naddress = '127.0.0.1:9527'", &conf)
	if err != nil || conf.Web.Enable {
		t.Fatal("explicit false should be disabled")
	}
	_, err = toml.Decode("[web]\nenable = true\naddress = '127.0.0.1:9527'", &conf)
	if err != nil || !conf.Web.Enable || conf.Web.Address != "127.0.0.1:9527" {
		t.Fatal("web config not decoded")
	}
}
