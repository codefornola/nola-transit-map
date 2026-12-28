package main

import (
	"strings"
	"testing"
	"time"
)

func TestSummary(t *testing.T) {
	a := newAggregator(time.UTC)
	err := a.add(strings.NewReader(`
{"type":"poll","source":"rta","fetched_at":"2026-01-01T10:00:00Z","ok":true}
{"type":"obs","source":"rta","fetched_at":"2026-01-01T10:00:00Z","rt":"9","tmstmp":"2026-01-01T09:59:40Z","dly":true}
{"type":"obs","source":"rta","fetched_at":"2026-01-01T10:00:00Z","rt":"U","tmstmp":"2026-01-01T09:00:00Z"}
{"type":"obs","source":"rta","fetched_at":"2026-01-01T10:00:00Z","rt":"PI","tmstmp":"2026-01-01T09:59:50Z"}
{"type":"poll","source":"rta","fetched_at":"2026-01-01T10:00:10Z","ok":true}
{"type":"poll","source":"rta","fetched_at":"2026-01-01T10:00:20Z","ok":false}
{"type":"poll","source":"jp","fetched_at":"2026-01-01T10:00:20Z","ok":false}
`))
	if err != nil {
		t.Fatal(err)
	}
	s := a.summary()
	if got := *s.Feeds["rta"]; got != (feed{Polls: 3, OK: 2}) {
		t.Errorf("rta feed = %+v", got)
	}
	// One vehicle over two successful polls; the failed poll and the
	// unassigned vehicle don't count.
	if len(s.Series) != 1 || s.Series[0].Vehicles != 0.5 {
		t.Errorf("series = %+v", s.Series)
	}
	if len(s.Routes) != 1 || *s.Routes[0].Hours[10] != 0.5 || s.Routes[0].Hours[11] != nil || s.Routes[0].Delayed != nil {
		t.Errorf("routes = %+v", s.Routes)
	}
	if s.Ages[0] != 1 || s.Ages[1] != 1 || s.Ages[ageBars-1] != 1 {
		t.Errorf("ages = %v", s.Ages)
	}
}

func TestRouteLess(t *testing.T) {
	for _, c := range [][2]string{{"8", "11"}, {"105", "114A"}, {"114A", "114B"}, {"62", "62-O"}, {"202", "PI"}} {
		if !routeLess(c[0], c[1]) || routeLess(c[1], c[0]) {
			t.Errorf("want %s before %s", c[0], c[1])
		}
	}
}
