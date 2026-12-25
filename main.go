package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/ioutil"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"google.golang.org/protobuf/proto"
	"github.com/MobilityData/gtfs-realtime-bindings/golang/gtfs"
)

const (
	// Time allowed to write the file to the client.
	writeWait = 10 * time.Second

	// Time allowed to read the next pong message from the client.
	pongWait = 60 * time.Second

	// Send pings to client with this period. Must be less than pongWait.
	pingPeriod = (pongWait * 9) / 10

	// Time between fetches to Clever Devices Bustime server.
	scraperFetchInterval = 10 * time.Second

	// Use in place of Clever Devices URL when in DEV mode.
	mockCleverDevicesUrl = "http://localhost:8081/getvehicles"

	// Clever Devices API URL: http://[host:port]/bustime/api/v3/getvehicles
	// http://ride.smtd.org/bustime/apidoc/docs/DeveloperAPIGuide3_0.pdf
	cleverDevicesUrlFormatter = "https://%s/bustime/api/v3/getvehicles"

	// Append to Clever Devices base url (above).
	// tmres=m -> time resolution: minute.
	// rtpidatafeed=bustime -> specify the Bustime data feed.
	// format=json -> respond with json (as opposed to XML).
	cleverDevicesVehicleQueryFormatter = "%s?key=%s&tmres=m&rtpidatafeed=bustime&format=json"

	// JP Transit GTFS URL
	// returns GTFS data as a protobuf (unless debug http param is set, in that case json)
	jpTransitUrl = "https://jetapp.jptransit.org/gtfsrt/vehicles"

	// Use in place of JP Transit URL when in DEV mode.
	mockJpTransitUrl = "http://localhost:8081/vehicles_jp"
)

var (
	addr     = flag.String("addr", ":8080", "http service address")
	upgrader = websocket.Upgrader{
		ReadBufferSize:  1024,
		WriteBufferSize: 1024,
	}

	recordDir = flag.String("record-dir", "", "directory to append raw vehicle data to as hourly NDJSON files; recording is off if empty")

	DEV = false
)

type VehicleTimestamp struct {
	time.Time
}

// UnmarshalJSON
// We need a special unmarshal method for this string timestamp. It's of the
// form "YYYYMMDD hh:mm"
func (t *VehicleTimestamp) UnmarshalJSON(data []byte) error {
	var s string
	if err := json.Unmarshal(data, &s); err != nil {
		return err
	}

	loc, err := time.LoadLocation("America/Chicago")
	if err != nil {
		return err
	}

	// "YYYYMMDD hh:mm" https://pkg.go.dev/time#pkg-constants
	format := "20060102 15:04"
	time, err := time.ParseInLocation(format, s, loc)
	if err != nil {
		return err
	}

	t.Time = time
	return nil
}

// Vehicle represents an individual reading of a vehicle and it's location
// at that point in time
// Example:
//
//	{
//	  "vid": "155",
//	  "tmstmp": "20200827 11:51",
//	  "lat": "29.962149326173048",
//	  "lon": "-90.05214051918121",
//	  "hdg": "357",
//	  "pid": 275,
//	  "rt": "5",
//	  "des": "Saratoga at Canal",
//	  "pdist": 10122,
//	  "dly": false,
//	  "spd": 20,
//	  "tatripid": "3130339",
//	  "tablockid": "15",
//	  "zone": "",
//	  "srvtmstmp": "20200827 11:51",
//	  "oid": "445",
//	  "or": true,
//	  "rid": "501",
//	  "blk": 2102,
//	  "tripid": 982856020
//	}
type Vehicle struct {
	Vid        string           `json:"vid"`
	Tmstmp     VehicleTimestamp `json:"tmstmp"`
	SrvTimstmp VehicleTimestamp `json:"srvtmstmp"`
	Lat        float64          `json:"lat,string"`
	Lon        float64          `json:"lon,string"`
	Hdg        string           `json:"hdg"`
	Rt         string           `json:"rt"`
	Tatripid   string           `json:"tatripid"`
	Tablockid  string           `json:"tablockid"`
	Zone       string           `json:"zone"`
	Oid        string           `json:"oid"`
	Rid        string           `json:"rid"`
	Des        string           `json:"des"`
	Pdist      int              `json:"pdist"`
	Pid        int              `json:"pid"`
	Spd        int              `json:"spd"`
	Blk        int              `json:"blk"`
	Tripid     int              `json:"tripid"`
	Dly        bool             `json:"dly"`
	Or         bool             `json:"or"`
}

type BusErr struct {
	Rt  string `json:"rt"`
	Msg string `json:"msg"`
}

type BustimeData struct {
	Vehicles []Vehicle `json:"vehicle"`
	Errors   []BusErr  `json:"error"`
}

// apiError returns the errors the Bustime API reported in an otherwise valid
// response, or nil if there were none.
func (d *BustimeData) apiError() error {
	if len(d.Errors) == 0 {
		return nil
	}
	msgs := make([]string, 0, len(d.Errors))
	for _, e := range d.Errors {
		msgs = append(msgs, fmt.Sprintf("rt %q: %s", e.Rt, e.Msg))
	}
	return errors.New(strings.Join(msgs, "; "))
}

type BustimeResponse struct {
	Data BustimeData `json:"bustime-response"`
}

type Config struct {
	Key        string        `yaml:"key"`
	Interval   time.Duration `yaml:"interval"`
	BaseUrlRTA string        `yaml:"url"`
	BaseUrlJP  string        `yaml:"url"`
}

type Scraper struct {
	client *http.Client
	client_jp *http.Client
	config *Config
	recorder *Recorder // nil when recording is off
}

func NewScraper(recorder *Recorder) *Scraper {
	api_key, ok := os.LookupEnv("CLEVER_DEVICES_KEY")
	if !ok {
		panic("Need to set environment variable CLEVER_DEVICES_KEY. Try `make run CLEVER_DEVICES_KEY=thekey`. Get key from Ben on slack")
	}
	ip, ok := os.LookupEnv("CLEVER_DEVICES_IP")
	if !ok {
		panic("Need to set environment variable CLEVER_DEVICES_KEY. Try `make run CLEVER_DEVICES_KEY=thekey`. Get key from Ben on slack")
	}

	baseUrlRTA := fmt.Sprintf(cleverDevicesUrlFormatter, ip)
	baseUrlJP  := jpTransitUrl
	if DEV {
		baseUrlRTA = mockCleverDevicesUrl
		baseUrlJP  = mockJpTransitUrl
	}
	config := &Config{
		BaseUrlRTA: baseUrlRTA,
		BaseUrlJP:  baseUrlJP,
		Interval:   scraperFetchInterval,
		Key:        api_key,
	}

	tr := &http.Transport{
		MaxIdleConnsPerHost: 1024,
		TLSHandshakeTimeout: 0 * time.Second,
	}
	client := &http.Client{Transport: tr,
                               Timeout: 3 * time.Second}
	client_jp := &http.Client{Transport: tr,
                                  Timeout: 3 * time.Second}
	return &Scraper{
		client,
		client_jp,
		config,
		recorder,
	}
}

func (s *Scraper) Start(vs chan []Vehicle) {
	for {
		result, err := s.fetch()
		log.Printf("Found %d RTA vehicles\n", len(result.Vehicles))
		if err == nil {
			err = result.apiError()
		}
		s.recorder.Record("rta", time.Now(), result.Vehicles, err)

		result_jp, err := s.fetch_jp()
		log.Printf("Found %d JP vehicles\n", len(result_jp.Vehicles))
		s.recorder.Record("jp", time.Now(), result_jp.Vehicles, err)

		vs <- append(result.Vehicles, result_jp.Vehicles...)

		time.Sleep(s.config.Interval)
	}
}

// stripURL removes the request URL from an error returned by http.Client.
// The Bustime URL contains the API key, and these errors end up in the logs
// and in the recorded poll lines.
func stripURL(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		return fmt.Errorf("%s: %w", ue.Op, ue.Err)
	}
	return err
}

func (v *Scraper) fetch() (*BustimeData, error) {
	key := v.config.Key
	baseURL := v.config.BaseUrlRTA
	url := fmt.Sprintf(cleverDevicesVehicleQueryFormatter, baseURL, key)
	log.Println("Scraper URL:", baseURL) // not url: it contains the API key
	resp, err := v.client.Get(url)
	if err != nil {
		err = stripURL(err)
		log.Println("ERROR: Scraper response:", err)
		return &BustimeData{}, err
	}
	if resp.Body != nil {
		defer resp.Body.Close()
	}
	body, readErr := ioutil.ReadAll(resp.Body)
	if readErr != nil {
		log.Println("ERROR: Scraper response reader:", readErr)
		return &BustimeData{}, readErr
	}

	result := &BustimeResponse{}
	if err := json.Unmarshal(body, result); err != nil {
		log.Printf("ERROR: JSON unmarshal failed: %v", err)
		log.Printf("Response body (first 500 chars): %s", string(body)[:min(500, len(body))])
		return &BustimeData{}, err
	}

	return &result.Data, nil
}

func (v *Scraper) fetch_jp() (*BustimeData, error) {
	url := v.config.BaseUrlJP
	log.Println("Scraper URL:", url)
	resp, err := v.client_jp.Get(url)
	if err != nil {
		log.Printf("ERROR: while fetching jptransit data: %s [firewall blocking VPN address?]", err)
		return &BustimeData{}, err
	}
	if resp.Body != nil {
		defer resp.Body.Close()
	}
	body, err := ioutil.ReadAll(resp.Body)
	if err != nil {
		log.Println("ERROR: Scraper response reader:", err)
		return &BustimeData{}, err
	}

	feed := gtfs.FeedMessage{}
	err = proto.Unmarshal(body, &feed)
	if err != nil {
		log.Println("ERROR: Scraper response parsing:", err)
		return &BustimeData{}, err
	}

	result := &BustimeData{}
	result.Vehicles = []Vehicle{}

	for _, entity := range feed.Entity {
		vehicle := entity.GetVehicle()
		position := vehicle.GetPosition()
		route := vehicle.GetTrip().GetRouteId()
		if (len(route) == 0) {
			route = "U"
		}

		v := Vehicle{}
		v.Vid = vehicle.GetVehicle().GetId()
		v.Tmstmp = VehicleTimestamp{}
		v.Tmstmp.Time = time.Unix(int64(vehicle.GetTimestamp()), 0)
		v.Lat = float64(position.GetLatitude())
		v.Lon = float64(position.GetLongitude())
		v.Hdg = strconv.FormatFloat(float64(position.GetBearing()), 'f', -1, 64)
		v.Rt = route
		result.Vehicles = append(result.Vehicles, v)
	}

	return result, nil
}

func (v *Scraper) Close() {
	v.client.CloseIdleConnections()
	v.client_jp.CloseIdleConnections()
}

type VehicleChannel = chan []Vehicle

type VehicleBroadcaster struct {
	incoming  VehicleChannel
	vehicles  []Vehicle
	receivers map[VehicleChannel]bool
	recorder  *Recorder
}

func NewVehicleBroadCaster(recorder *Recorder) *VehicleBroadcaster {
	return &VehicleBroadcaster{
		incoming:  make(VehicleChannel),
		receivers: make(map[VehicleChannel]bool),
		recorder:  recorder,
	}
}

func (b *VehicleBroadcaster) Register(c VehicleChannel) {
	b.receivers[c] = true
}

func (b *VehicleBroadcaster) Unregister(c VehicleChannel) {
	delete(b.receivers, c)
}

func (b *VehicleBroadcaster) Start() {
	scraper := NewScraper(b.recorder)
	defer scraper.Close()
	log.Println("Starting scraper")
	go scraper.Start(b.incoming)
	b.broadcast()
}

func (b *VehicleBroadcaster) broadcast() {
	for vs := range b.incoming {
		log.Println("Caching Vehicles")
		b.vehicles = vs
		log.Printf("Broadcasting to %d listeners\n", len(b.receivers))
		for r, _ := range b.receivers {
			select {
			case r <- vs:
			default:
				log.Println("Closing")
				close(r)
				b.Unregister(r)
			}
		}
		log.Println("Done Broadcasting")
	}
}

type Server struct {
	broadcaster *VehicleBroadcaster
}

func NewServer(recorder *Recorder) *Server {
	return &Server{
		broadcaster: NewVehicleBroadCaster(recorder),
	}
}

func (s *Server) Start() {
	go s.broadcaster.Start()

	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, "./public/index.html")
	})

	fs := http.FileServer(http.Dir("./public"))
	http.Handle("/public/", http.StripPrefix("/public/", fs))

	// Handle websocket connection
	http.HandleFunc("/sse", s.serveSSE)

	log.Println("Starting server")
	if err := http.ListenAndServe(*addr, nil); err != nil {
		log.Fatal(err)
	}
}

// Writes the vehicles to SSE connection
func (s *Server) writeVehicles(w http.ResponseWriter, vehicles []Vehicle) error {
	if len(vehicles) > 0 {
		payload, err := json.Marshal(vehicles)
		if err != nil {
			return err
		}

		// A write error means the client probably disconnected
		if _, err := fmt.Fprintf(w, "data: %s\n\n", payload); err != nil {
			return err
		}
	} else {
		log.Println("No Vehicles to write")
	}
	return nil
}

func (s *Server) serveSSE(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	vehicleChan := make(VehicleChannel)
	s.broadcaster.Register(vehicleChan)

	// Ensure cleanup when connection closes
	defer func() {
		s.broadcaster.Unregister(vehicleChan)
		close(vehicleChan)
		log.Println("SSE connection closed and cleaned up")
	}()

	log.Println("Sending cached vehicles")
	s.writeVehicles(w, s.broadcaster.vehicles)

	for {
		select {
		case vehicles, ok := <-vehicleChan:
			if !ok {
				return
			}
			err := s.writeVehicles(w, vehicles)
			// failure to write means we should probably close connection
			if err != nil {
				return
			}
		case <-r.Context().Done():
			// client disconnected
			return
		}
	}
}

func main() {
	if _, exists := os.LookupEnv("DEV"); exists {
		DEV = true
		log.Println("Set to DEV mode.")
	}

	flag.Parse()

	var recorder *Recorder
	if *recordDir != "" {
		var err error
		recorder, err = NewRecorder(*recordDir)
		if err != nil {
			log.Fatal("Could not start recorder: ", err)
		}
		defer recorder.Close()
		log.Println("Recording raw vehicle data to", *recordDir)
	}

	server := NewServer(recorder)
	server.Start()
}
