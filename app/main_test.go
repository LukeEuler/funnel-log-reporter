package main

import "testing"

func TestMockTimeOptions(t *testing.T) {
	cases := []struct {
		file, mode      string
		explicit, valid bool
	}{
		{"", "align", false, true}, {"file.jsonl", "align", false, true}, {"file.jsonl", "original", true, true}, {"file.jsonl", "bad", true, false}, {"", "original", true, false}, {"", "align", true, false},
	}
	for _, c := range cases {
		err := validateMockTime(c.file, c.mode, c.explicit)
		if (err == nil) != c.valid {
			t.Errorf("%+v: %v", c, err)
		}
	}
}
