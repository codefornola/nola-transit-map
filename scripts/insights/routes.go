package main

import (
	"encoding/json"
	"math"
	"os"
)

// routeInfo is what data/routes.json (built from the agencies' GTFS) says about
// a route.
type routeInfo struct {
	Name  string
	Color string
	Ferry bool
	lines [][][2]float64 // lon, lat
}

func loadRoutes(path string) (map[string]routeInfo, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var file struct {
		Features []struct {
			Properties struct {
				ID    string `json:"route_id"`
				Name  string `json:"route_long_name"`
				Color string `json:"route_color"`
				Type  string `json:"route_type"`
			} `json:"properties"`
			Geometry struct {
				Geometries []struct {
					Type        string          `json:"type"`
					Coordinates json.RawMessage `json:"coordinates"`
				} `json:"geometries"`
			} `json:"geometry"`
		} `json:"features"`
	}
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, err
	}
	out := map[string]routeInfo{}
	for _, f := range file.Features {
		p := f.Properties
		info := routeInfo{Name: p.Name, Color: p.Color, Ferry: p.Type == "4", lines: out[p.ID].lines}
		for _, g := range f.Geometry.Geometries {
			var line [][2]json.Number // quoted in the file
			var many [][][2]json.Number
			switch g.Type {
			case "LineString":
				if err := json.Unmarshal(g.Coordinates, &line); err != nil {
					return nil, err
				}
				many = [][][2]json.Number{line}
			case "MultiLineString":
				if err := json.Unmarshal(g.Coordinates, &many); err != nil {
					return nil, err
				}
			}
			for _, numbers := range many {
				points := make([][2]float64, len(numbers))
				for i, n := range numbers {
					for axis := range n {
						v, err := n[axis].Float64()
						if err != nil {
							return nil, err
						}
						points[i][axis] = v
					}
				}
				info.lines = append(info.lines, points)
			}
		}
		out[p.ID] = info
	}
	return out, nil
}

// streetGrid is the unit, in degrees, of the coordinates streets returns.
const streetGrid = 0.0008 // about 80 m

// streets returns the lines of the given routes, thinned to the grid and with
// stretches shared between them drawn once. To keep the file small each line is
// flat: the first point's lon and lat in grid units, then each step from there.
func streets(info map[string]routeInfo, routes []string) [][]int {
	var out [][]int
	drawn := map[[4]int]bool{}
	for _, name := range routes {
		for _, line := range info[name].lines {
			var run []int
			var last [2]int
			flush := func() {
				if run != nil {
					out = append(out, run)
				}
				run = nil
			}
			for i, c := range line {
				p := [2]int{int(math.Round(c[0] / streetGrid)), int(math.Round(c[1] / streetGrid))}
				if i > 0 && p == last {
					continue
				}
				if i > 0 {
					if drawn[[4]int{last[0], last[1], p[0], p[1]}] || drawn[[4]int{p[0], p[1], last[0], last[1]}] {
						flush()
					} else {
						drawn[[4]int{last[0], last[1], p[0], p[1]}] = true
						if run == nil {
							run = []int{last[0], last[1]}
						}
						run = append(run, p[0]-last[0], p[1]-last[1])
					}
				}
				last = p
			}
			flush()
		}
	}
	return out
}
