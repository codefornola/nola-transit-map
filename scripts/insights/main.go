// Command insights summarizes recorded vehicle data (see -record-dir) into the
// small JSON file read by the dashboard in public/insights/.
//
//	go run ./scripts/insights <recordings dir> > public/insights/data.json
//
// Run it from the repository root: route names and lines come from
// data/routes.json.
package main

import (
	"bufio"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	bucket    = 30 * time.Minute // resolution of the "vehicles over time" chart
	ageStep   = 15               // seconds per bar of the reading-age histogram
	ageBars   = 8                // the last bar also holds everything older
	minSample = 2000             // readings a route needs before its delay share is shown
)

// notInService are the values of rt that aren't a route riders can use. The map
// hides PO and PI too (app/main.jsx); U is a vehicle with no assignment.
var notInService = map[string]bool{"U": true, "PO": true, "PI": true}

type record struct {
	Type      string    `json:"type"`
	Source    string    `json:"source"`
	FetchedAt time.Time `json:"fetched_at"`
	OK        bool      `json:"ok"`
	Rt        string    `json:"rt"`
	Tmstmp    time.Time `json:"tmstmp"`
	Vid       string    `json:"vid"`
	Pid       int       `json:"pid"`
	Pdist     int       `json:"pdist"`
	Lat       float64   `json:"lat,string"`
	Lon       float64   `json:"lon,string"`
	Dly       bool      `json:"dly"`
}

type feed struct {
	Polls int `json:"polls"`
	OK    int `json:"ok"`
}

type point struct {
	T        time.Time `json:"t"`
	Vehicles float64   `json:"vehicles"` // average in service per successful poll
}

type route struct {
	Route   string     `json:"route"`
	Hours   []*float64 `json:"hours"`   // average vehicles by local hour; null = no data
	Delayed *float64   `json:"delayed"` // share of readings flagged delayed
	Name    string     `json:"name,omitempty"`
	Color   string     `json:"color,omitempty"`
	Speed   *float64   `json:"mph"`   // average, including stops
	Gap     *float64   `json:"gap"`   // median daytime minutes between vehicles
	LongGap *float64   `json:"gap90"` // one gap in ten is longer than this
}

type summary struct {
	From     time.Time        `json:"from"`
	To       time.Time        `json:"to"`
	Feeds    map[string]*feed `json:"feeds"`
	Series   []point          `json:"series"`
	Routes   []route          `json:"routes"`
	AgeStep  int              `json:"age_step"`
	Ages     []int            `json:"ages"`
	Readings int              `json:"readings"`
	Vehicles int              `json:"vehicles"` // different vehicles seen on a route
	Miles    int              `json:"miles"`
	Speeds   []*float64       `json:"hour_mph"` // by local hour
	Cells    [][3]float64     `json:"cells"`    // lat, lon, mph
	Streets  [][]int          `json:"streets"`  // see streets()
	Grid     float64          `json:"street_grid"`
}

type aggregator struct {
	loc            *time.Location
	out            summary
	bucketPolls    map[time.Time]int
	bucketVehicles map[time.Time]int
	hourPolls      [24]int
	routeHours     map[string]*[24]int
	routeReadings  map[string]int
	routeDelayed   map[string]int
	vehicles       map[string]bool
	movement       movement
	info           map[string]routeInfo
}

func newAggregator(loc *time.Location) *aggregator {
	return &aggregator{
		loc:            loc,
		out:            summary{Feeds: map[string]*feed{}, AgeStep: ageStep, Ages: make([]int, ageBars)},
		bucketPolls:    map[time.Time]int{},
		bucketVehicles: map[time.Time]int{},
		routeHours:     map[string]*[24]int{},
		routeReadings:  map[string]int{},
		routeDelayed:   map[string]int{},
		vehicles:       map[string]bool{},
	}
}

// add reads one stream of NDJSON records.
func (a *aggregator) add(r io.Reader) error {
	dec := json.NewDecoder(bufio.NewReader(r))
	for {
		var rec record
		if err := dec.Decode(&rec); err == io.EOF {
			return nil
		} else if err != nil {
			return err
		}
		at := rec.FetchedAt
		if a.out.From.IsZero() || at.Before(a.out.From) {
			a.out.From = at
		}
		if at.After(a.out.To) {
			a.out.To = at
		}
		hour, slot := at.In(a.loc).Hour(), at.Truncate(bucket)

		switch rec.Type {
		case "poll":
			f := a.out.Feeds[rec.Source]
			if f == nil {
				f = &feed{}
				a.out.Feeds[rec.Source] = f
			}
			f.Polls++
			if !rec.OK {
				continue
			}
			f.OK++
			// Vehicle counts are RTA only: JP readings have no comparable
			// route or delay fields, and mixing feeds would make an outage
			// of one look like a drop in service.
			if rec.Source == "rta" {
				a.bucketPolls[slot]++
				a.hourPolls[hour]++
			}
		case "obs":
			if rec.Source != "rta" {
				continue
			}
			a.out.Readings++
			age := int(at.Sub(rec.Tmstmp).Seconds()) / ageStep
			a.out.Ages[max(0, min(age, ageBars-1))]++
			if notInService[rec.Rt] {
				continue
			}
			a.vehicles[rec.Vid] = true
			if rec.Pid > 0 {
				a.movement.observe(rec.Vid, position{at, rec.Rt, rec.Pid, rec.Pdist, rec.Lat, rec.Lon})
			}
			a.bucketVehicles[slot]++
			if a.routeHours[rec.Rt] == nil {
				a.routeHours[rec.Rt] = &[24]int{}
			}
			a.routeHours[rec.Rt][hour]++
			a.routeReadings[rec.Rt]++
			if rec.Dly {
				a.routeDelayed[rec.Rt]++
			}
		}
	}
}

func round(v float64, places int) *float64 {
	p := math.Pow(10, float64(places))
	v = math.Round(v*p) / p
	return &v
}

func (a *aggregator) summary() summary {
	out := a.out
	for slot, polls := range a.bucketPolls {
		out.Series = append(out.Series, point{slot, *round(float64(a.bucketVehicles[slot])/float64(polls), 1)})
	}
	sort.Slice(out.Series, func(i, j int) bool { return out.Series[i].T.Before(out.Series[j].T) })

	ferries := map[string]bool{}
	for name, i := range a.info {
		ferries[name] = i.Ferry
	}
	speeds := a.movement.speeds(a.loc, ferries)
	gaps := a.movement.gaps(a.loc)
	out.Vehicles, out.Miles, out.Cells = len(a.vehicles), int(speeds.miles), speeds.cells
	out.Speeds = make([]*float64, 24)
	for h, t := range speeds.hours {
		if t.seconds > 0 {
			out.Speeds[h] = round(t.mph(), 1)
		}
	}
	var names []string

	for name, counts := range a.routeHours {
		names = append(names, name)
		r := route{Route: name, Name: a.info[name].Name, Color: a.info[name].Color, Hours: make([]*float64, 24)}
		if t := speeds.routes[name]; t != nil && t.seconds >= minCellTime {
			r.Speed = round(t.mph(), 1)
		}
		if g := gaps[name]; len(g) >= minGaps {
			r.Gap, r.LongGap = round(quantile(g, .5), 1), round(quantile(g, .9), 1)
		}
		for h, n := range counts {
			if a.hourPolls[h] > 0 {
				r.Hours[h] = round(float64(n)/float64(a.hourPolls[h]), 2)
			}
		}
		if n := a.routeReadings[name]; n >= minSample {
			r.Delayed = round(float64(a.routeDelayed[name])/float64(n), 4)
		}
		out.Routes = append(out.Routes, r)
	}
	sort.Slice(names, func(i, j int) bool { return routeLess(names[i], names[j]) })
	out.Streets, out.Grid = streets(a.info, names), streetGrid
	// Numeric order, so 8 comes before 11 and 114A after 105.
	sort.Slice(out.Routes, func(i, j int) bool { return routeLess(out.Routes[i].Route, out.Routes[j].Route) })
	return out
}

func routeLess(a, b string) bool {
	var x, y int
	_, errA := fmt.Sscan(a, &x)
	_, errB := fmt.Sscan(b, &y)
	switch {
	case errA == nil && errB == nil && x != y:
		return x < y
	case (errA == nil) != (errB == nil):
		return errA == nil // numbered routes first
	}
	return a < b
}

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: insights <recordings dir>")
	}
	loc, err := time.LoadLocation("America/Chicago")
	if err != nil {
		log.Fatal(err)
	}
	a := newAggregator(loc)
	if a.info, err = loadRoutes("data/routes.json"); err != nil {
		log.Fatal(err)
	}
	err = filepath.WalkDir(os.Args[1], func(path string, d fs.DirEntry, err error) error {
		// Matches .ndjson, .ndjson.gz and the .gz.N copies made when pulling.
		if err != nil || d.IsDir() || !strings.Contains(d.Name(), ".ndjson") || strings.HasSuffix(path, ".tmp") {
			return err
		}
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		var r io.Reader = f
		if strings.Contains(d.Name(), ".gz") {
			if r, err = gzip.NewReader(f); err != nil {
				return fmt.Errorf("%s: %w", path, err)
			}
		}
		if err := a.add(r); err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		return nil
	})
	if err != nil {
		log.Fatal(err)
	}
	if len(a.out.Feeds) == 0 {
		log.Fatal("no recordings found in ", os.Args[1])
	}
	if err := json.NewEncoder(os.Stdout).Encode(a.summary()); err != nil {
		log.Fatal(err)
	}
}
