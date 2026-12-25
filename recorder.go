package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"
)

// recordSchemaVersion is written to every line as "v" so downstream
// consumers can handle format changes.
const recordSchemaVersion = 1

// recorderQueueSize is how many polls may wait for the writer before new
// polls are dropped. At one poll per source every 10s this is a long time.
const recorderQueueSize = 64

// obsRecord is one vehicle reading, exactly as received from an agency.
// Vehicle is embedded so its fields are flattened into the same JSON object.
type obsRecord struct {
	V         int       `json:"v"`
	Type      string    `json:"type"` // "obs"
	Source    string    `json:"source"`
	FetchedAt time.Time `json:"fetched_at"`
	Vehicle
}

// pollRecord is the outcome of one fetch from one source. It lets a later
// reader tell "the feed was down" apart from "no vehicles were running".
type pollRecord struct {
	V         int       `json:"v"`
	Type      string    `json:"type"` // "poll"
	Source    string    `json:"source"`
	FetchedAt time.Time `json:"fetched_at"`
	OK        bool      `json:"ok"`
	Vehicles  int       `json:"vehicles"`
	Error     string    `json:"error,omitempty"`
}

type recordBatch struct {
	fetchedAt time.Time
	lines     []any
}

// Recorder appends raw vehicle readings to hourly NDJSON files:
//
//	<dir>/YYYY/MM/DD/HH.ndjson   (UTC, hour of fetched_at)
//
// Nothing is deduplicated or cleaned: that is left to later processing.
// A nil *Recorder is valid and records nothing.
type Recorder struct {
	dir     string
	queue   chan recordBatch
	done    chan struct{}
	dropped atomic.Uint64

	// Owned by the writer goroutine.
	file *os.File
	buf  *bufio.Writer
	hour time.Time
}

// NewRecorder creates dir if needed and starts the writer goroutine.
func NewRecorder(dir string) (*Recorder, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	r := &Recorder{
		dir:   dir,
		queue: make(chan recordBatch, recorderQueueSize),
		done:  make(chan struct{}),
	}
	go r.run()
	return r, nil
}

// Record queues one poll of one source: an obs line per vehicle plus one poll
// line. It never blocks; if the writer has fallen behind the poll is dropped
// and counted, so recording can never slow down the live map.
func (r *Recorder) Record(source string, fetchedAt time.Time, vehicles []Vehicle, fetchErr error) {
	if r == nil {
		return
	}
	fetchedAt = fetchedAt.UTC()
	lines := make([]any, 0, len(vehicles)+1)
	poll := pollRecord{
		V: recordSchemaVersion, Type: "poll", Source: source,
		FetchedAt: fetchedAt, OK: fetchErr == nil, Vehicles: len(vehicles),
	}
	if fetchErr != nil {
		poll.Error = fetchErr.Error()
	}
	lines = append(lines, poll)
	for _, v := range vehicles {
		lines = append(lines, obsRecord{
			V: recordSchemaVersion, Type: "obs", Source: source,
			FetchedAt: fetchedAt, Vehicle: v,
		})
	}
	select {
	case r.queue <- recordBatch{fetchedAt: fetchedAt, lines: lines}:
	default:
		n := r.dropped.Add(1)
		log.Printf("ERROR: recorder queue full, dropped %s poll (%d dropped total)", source, n)
	}
}

// Close writes out everything queued and closes the current file.
func (r *Recorder) Close() {
	if r == nil {
		return
	}
	close(r.queue)
	<-r.done
}

func (r *Recorder) run() {
	defer close(r.done)
	for b := range r.queue {
		if err := r.write(b); err != nil {
			log.Println("ERROR: recorder write:", err)
		}
	}
	r.closeFile()
}

func (r *Recorder) write(b recordBatch) error {
	if err := r.rotate(b.fetchedAt.Truncate(time.Hour)); err != nil {
		return err
	}
	enc := json.NewEncoder(r.buf) // appends a newline after each value
	for _, line := range b.lines {
		if err := enc.Encode(line); err != nil {
			return err
		}
	}
	// Flush per poll so a crash loses at most the poll in flight.
	return r.buf.Flush()
}

// rotate makes sure the open file is the one for the given UTC hour.
func (r *Recorder) rotate(hour time.Time) error {
	if r.file != nil && r.hour.Equal(hour) {
		return nil
	}
	r.closeFile()
	path := filepath.Join(r.dir, hour.Format("2006/01/02"), fmt.Sprintf("%02d.ndjson", hour.Hour()))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	r.file, r.buf, r.hour = f, bufio.NewWriter(f), hour
	return nil
}

func (r *Recorder) closeFile() {
	if r.file == nil {
		return
	}
	if err := r.buf.Flush(); err != nil {
		log.Println("ERROR: recorder flush:", err)
	}
	if err := r.file.Close(); err != nil {
		log.Println("ERROR: recorder close:", err)
	}
	r.file, r.buf = nil, nil
}
