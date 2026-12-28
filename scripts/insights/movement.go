package main

// Measures that come from how vehicles move between readings: speeds, distance
// travelled and the gaps between vehicles. They rely on rt, pid and pdist (feet
// travelled along the pattern), which only the RTA feed provides.

import (
	"math"
	"sort"
	"time"
)

const (
	maxStill     = 5 * time.Minute // a longer wait is a layover or a lost signal, not traffic
	maxFeetPerS  = 110.0           // 75 mph; anything faster is a GPS jump
	terminalFeet = 600             // ignored for speed at each end of a pattern, where vehicles wait
	passMetres   = 60.0            // how close a path must come to count as passing a point
	maxGap       = 3 * time.Hour   // a longer gap is a break in service
	minGaps      = 20              // gaps a route needs before they are summarized
	dayStart     = 6               // gaps are measured between these local hours
	dayEnd       = 20
	cellLat      = 0.0018 // about 200 m
	cellLon      = 0.0021
	minCellTime  = 120.0 // seconds of movement a map square needs
)

type position struct {
	at       time.Time
	rt       string
	pid      int
	pdist    int
	lat, lon float64
}

// move is one vehicle getting from one reported position to the next.
type move struct {
	vid      string
	from, to position
}

type movement struct {
	last  map[string]position
	moves []move
}

// observe records a reading. A repeated position keeps the earlier time, so
// that time spent stopped counts towards the next move.
func (m *movement) observe(vid string, p position) {
	if m.last == nil {
		m.last = map[string]position{}
	}
	prev, seen := m.last[vid]
	same := seen && prev.rt == p.rt && prev.pid == p.pid
	if same && prev.pdist == p.pdist && p.at.Sub(prev.at) <= maxStill {
		return
	}
	m.last[vid] = p
	if !same {
		return
	}
	dt, feet := p.at.Sub(prev.at), float64(p.pdist-prev.pdist)
	if dt <= 0 || dt > maxStill || feet <= 0 || feet > maxFeetPerS*dt.Seconds() {
		return
	}
	m.moves = append(m.moves, move{vid, prev, p})
}

type total struct{ feet, seconds float64 }

func (t *total) add(m move) {
	t.feet += float64(m.to.pdist - m.from.pdist)
	t.seconds += m.to.at.Sub(m.from.at).Seconds()
}

func (t total) mph() float64 { return t.feet / t.seconds * 3600 / 5280 }

type speeds struct {
	miles  float64
	routes map[string]*total
	hours  [24]total
	cells  [][3]float64 // lat, lon, mph
}

func (m *movement) speeds(loc *time.Location, skipOnMap map[string]bool) speeds {
	length := map[int]int{}
	for _, mv := range m.moves {
		length[mv.to.pid] = max(length[mv.to.pid], mv.to.pdist)
	}
	s := speeds{routes: map[string]*total{}}
	cells := map[[2]int]*total{}
	for _, mv := range m.moves {
		s.miles += float64(mv.to.pdist-mv.from.pdist) / 5280
		if mv.from.pdist < terminalFeet || mv.to.pdist > length[mv.to.pid]-terminalFeet {
			continue
		}
		rt := mv.to.rt
		if s.routes[rt] == nil {
			s.routes[rt] = &total{}
		}
		s.routes[rt].add(mv)
		s.hours[mv.to.at.In(loc).Hour()].add(mv)
		if skipOnMap[rt] {
			continue
		}
		key := [2]int{
			int(math.Floor((mv.from.lat + mv.to.lat) / 2 / cellLat)),
			int(math.Floor((mv.from.lon + mv.to.lon) / 2 / cellLon)),
		}
		if cells[key] == nil {
			cells[key] = &total{}
		}
		cells[key].add(mv)
	}
	for key, t := range cells {
		if t.seconds >= minCellTime {
			s.cells = append(s.cells, [3]float64{
				*round((float64(key[0])+.5)*cellLat, 4),
				*round((float64(key[1])+.5)*cellLon, 4),
				*round(t.mph(), 1),
			})
		}
	}
	sort.Slice(s.cells, func(i, j int) bool {
		a, b := s.cells[i], s.cells[j]
		return a[0] < b[0] || (a[0] == b[0] && a[1] < b[1])
	})
	return s
}

// metres converts a position to flat coordinates around New Orleans.
func metres(lat, lon float64) (float64, float64) {
	return lon * 96500, lat * 111000
}

// passes reports whether the move goes past the point, how far through the
// move it does so, and whether it is heading the same way as (hx, hy).
func (m move) passes(x, y, hx, hy float64) (frac float64, forward, ok bool) {
	ax, ay := metres(m.from.lat, m.from.lon)
	bx, by := metres(m.to.lat, m.to.lon)
	dx, dy := bx-ax, by-ay
	length := dx*dx + dy*dy
	if length == 0 {
		return 0, false, false
	}
	frac = ((x-ax)*dx + (y-ay)*dy) / length
	// Half-open, so a point shared by two moves is counted once.
	if frac < 0 || frac >= 1 || math.Hypot(ax+frac*dx-x, ay+frac*dy-y) > passMetres {
		return 0, false, false
	}
	return frac, dx*hx+dy*hy >= 0, true
}

// gaps returns, per route, the minutes between one vehicle and the next passing
// the same place in the same direction. The places are a quarter, half and
// three quarters of the way along the route's most travelled pattern. Vehicles
// on any pattern of the route count, so short turns and branches that share the
// street are included.
func (m *movement) gaps(loc *time.Location) map[string][]float64 {
	byRoute := map[string][]move{}
	for _, mv := range m.moves {
		byRoute[mv.to.rt] = append(byRoute[mv.to.rt], mv)
	}
	out := map[string][]float64{}
	for rt, moves := range byRoute {
		count, length := map[int]int{}, map[int]int{}
		main := 0
		for _, mv := range moves {
			pid := mv.to.pid
			count[pid]++
			length[pid] = max(length[pid], mv.to.pdist)
			if count[pid] > count[main] || (count[pid] == count[main] && pid < main) {
				main = pid
			}
		}
		for _, share := range []float64{.25, .5, .75} {
			target := int(share * float64(length[main]))
			var ref *move
			for i := range moves {
				mv := &moves[i]
				if mv.to.pid == main && mv.from.pdist <= target && mv.to.pdist > target &&
					(ref == nil || mv.to.pdist-mv.from.pdist < ref.to.pdist-ref.from.pdist) {
					ref = mv
				}
			}
			if ref == nil {
				continue
			}
			x, y := metres((ref.from.lat+ref.to.lat)/2, (ref.from.lon+ref.to.lon)/2)
			ax, ay := metres(ref.from.lat, ref.from.lon)
			bx, by := metres(ref.to.lat, ref.to.lon)

			type pass struct {
				at  time.Time
				vid string
			}
			passes := map[bool][]pass{}
			for _, mv := range moves {
				frac, forward, ok := mv.passes(x, y, bx-ax, by-ay)
				if !ok {
					continue
				}
				at := mv.from.at.Add(time.Duration(frac * float64(mv.to.at.Sub(mv.from.at))))
				passes[forward] = append(passes[forward], pass{at, mv.vid})
			}
			for _, list := range passes {
				sort.Slice(list, func(i, j int) bool { return list[i].at.Before(list[j].at) })
				seen := map[string]time.Time{}
				var prev time.Time
				for _, p := range list {
					// The same vehicle again straight away is GPS wobble.
					if last, ok := seen[p.vid]; ok && p.at.Sub(last) < 10*time.Minute {
						continue
					}
					seen[p.vid] = p.at
					if !prev.IsZero() && daytime(prev, p.at, loc) {
						out[rt] = append(out[rt], p.at.Sub(prev).Minutes())
					}
					prev = p.at
				}
			}
		}
		sort.Float64s(out[rt])
	}
	return out
}

func daytime(from, to time.Time, loc *time.Location) bool {
	a, b := from.In(loc), to.In(loc)
	return a.Hour() >= dayStart && b.Hour() < dayEnd && a.YearDay() == b.YearDay() && to.Sub(from) <= maxGap
}

// quantile reads from a sorted, non-empty slice.
func quantile(sorted []float64, q float64) float64 {
	return sorted[int(q*float64(len(sorted)-1)+.5)]
}
