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

// drive feeds one vehicle along a straight street, one reading every 10s.
func drive(m *movement, vid string, start time.Time) {
	for i := 0; i <= 40; i++ {
		m.observe(vid, position{
			at: start.Add(time.Duration(i) * 10 * time.Second), rt: "9", pid: 1,
			pdist: i * 300, lat: 29.95, lon: -90.10 + float64(i)*0.00095, // about 300 ft
		})
	}
}

func TestMovement(t *testing.T) {
	var m movement
	start := time.Date(2026, 1, 5, 12, 0, 0, 0, time.UTC)
	drive(&m, "a", start)
	drive(&m, "b", start.Add(12*time.Minute))

	s := m.speeds(time.UTC, nil)
	if got := s.routes["9"].mph(); got < 20 || got > 21 {
		t.Errorf("mph = %v, want 300 ft per 10 s", got)
	}
	if s.miles < 4.5 || s.miles > 4.6 {
		t.Errorf("miles = %v", s.miles)
	}
	gaps := m.gaps(time.UTC)["9"]
	if len(gaps) != 3 || gaps[0] != 12 || gaps[2] != 12 {
		t.Errorf("gaps = %v, want 12 minutes at each of three points", gaps)
	}
}

func TestStoppedTimeCounts(t *testing.T) {
	var m movement
	at := time.Date(2026, 1, 5, 12, 0, 0, 0, time.UTC)
	for i, pdist := range []int{1000, 1000, 1000, 1300} {
		m.observe("a", position{at: at.Add(time.Duration(i) * 10 * time.Second), rt: "9", pid: 1, pdist: pdist})
	}
	if len(m.moves) != 1 || m.moves[0].to.at.Sub(m.moves[0].from.at) != 30*time.Second {
		t.Errorf("moves = %+v, want one lasting 30s", m.moves)
	}
}
