package main

import (
	"log"
	"net/http"
	"os"
	"regexp"
	"time"
	_ "time/tzdata" // the Bustime timestamps are in New Orleans local time

	"github.com/MobilityData/gtfs-realtime-bindings/golang/gtfs"
	"google.golang.org/protobuf/proto"
)

const port = ":8081"

// "YYYYMMDD hh:mm"
const bustimeFormat = "20060102 15:04"

var bustimeTimestamp = regexp.MustCompile(`"\d{8} \d{2}:\d{2}"`)

// shiftBustime moves every timestamp in the Bustime JSON forward by the same
// amount, so that the newest one is now. The gaps between them are kept.
func shiftBustime(data []byte, now time.Time) ([]byte, error) {
	loc, err := time.LoadLocation("America/Chicago")
	if err != nil {
		return nil, err
	}
	parse := func(quoted []byte) (time.Time, error) {
		return time.ParseInLocation(`"`+bustimeFormat+`"`, string(quoted), loc)
	}

	var newest time.Time
	for _, match := range bustimeTimestamp.FindAll(data, -1) {
		t, err := parse(match)
		if err != nil {
			return nil, err
		}
		if t.After(newest) {
			newest = t
		}
	}
	offset := now.Sub(newest)

	return bustimeTimestamp.ReplaceAllFunc(data, func(match []byte) []byte {
		t, _ := parse(match) // parsed without error above
		return []byte(t.Add(offset).In(loc).Format(`"` + bustimeFormat + `"`))
	}), nil
}

// shiftGtfs does the same as shiftBustime for the GTFS-realtime protobuf.
func shiftGtfs(data []byte, now time.Time) ([]byte, error) {
	feed := &gtfs.FeedMessage{}
	if err := proto.Unmarshal(data, feed); err != nil {
		return nil, err
	}

	var newest uint64
	for _, entity := range feed.Entity {
		newest = max(newest, entity.GetVehicle().GetTimestamp())
	}
	offset := uint64(now.Unix()) - newest

	if feed.Header != nil {
		feed.Header.Timestamp = proto.Uint64(uint64(now.Unix()))
	}
	for _, entity := range feed.Entity {
		if v := entity.GetVehicle(); v != nil && v.Timestamp != nil {
			v.Timestamp = proto.Uint64(*v.Timestamp + offset)
		}
	}
	return proto.Marshal(feed)
}

// serve responds with the contents of file, with its timestamps brought up to date.
func serve(file string, shift func([]byte, time.Time) ([]byte, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := os.ReadFile(file)
		if err == nil {
			data, err = shift(data, time.Now())
		}
		if err != nil {
			log.Println("ERROR:", err)
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Write(data)
		log.Printf("GET %s :: Served Vehicles", r.URL.Path)
	}
}

func main() {
	// ignores query params
	http.HandleFunc("/getvehicles", serve("./mock_vehicles.json", shiftBustime))
	http.HandleFunc("/vehicles_jp", serve("./mock_vehicles_jp.protobuf", shiftGtfs))
	log.Printf("\n\nMock Clever Devices Bustime server is running at: http://localhost%s \n", port)
	log.Fatal(http.ListenAndServe(port, nil))
}
