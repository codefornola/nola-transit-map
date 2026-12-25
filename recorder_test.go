package main

import (
	"bufio"
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func readLines(t *testing.T, path string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, p := range []string{path + ".gz", path} { // finished hours are gzipped
		out = append(out, readFile(t, p)...)
	}
	return out
}

func readFile(t *testing.T, path string) []map[string]any {
	t.Helper()
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil
	}
	require.NoError(t, err)
	defer f.Close()
	var in io.Reader = f
	if strings.HasSuffix(path, ".gz") {
		zr, err := gzip.NewReader(f)
		require.NoError(t, err)
		in = zr
	}
	var out []map[string]any
	sc := bufio.NewScanner(in)
	for sc.Scan() {
		var m map[string]any
		require.NoError(t, json.Unmarshal(sc.Bytes(), &m))
		out = append(out, m)
	}
	require.NoError(t, sc.Err())
	return out
}

func TestRecorderWritesObsAndPollToHourlyFiles(t *testing.T) {
	dir := t.TempDir()
	r, err := NewRecorder(dir)
	require.NoError(t, err)

	vehicles := []Vehicle{{Vid: "155", Lat: 29.96, Lon: -90.05, Rt: "5", Des: "Saratoga at Canal"}}
	h1 := time.Date(2026, 12, 25, 14, 59, 50, 0, time.UTC)
	h2 := time.Date(2026, 12, 25, 15, 0, 5, 0, time.UTC)
	r.Record("rta", h1, vehicles, nil)
	r.Record("jp", h1, nil, errors.New("timeout"))
	r.Record("rta", h2, vehicles, nil)
	r.Close()

	first := readLines(t, filepath.Join(dir, "2026/12/25/14.ndjson"))
	require.Len(t, first, 3)
	require.Equal(t, "poll", first[0]["type"])
	require.Equal(t, "rta", first[0]["source"])
	require.Equal(t, true, first[0]["ok"])
	require.EqualValues(t, 1, first[0]["vehicles"])
	require.Equal(t, "obs", first[1]["type"])
	require.Equal(t, "155", first[1]["vid"])
	require.Equal(t, "Saratoga at Canal", first[1]["des"])
	require.EqualValues(t, 1, first[1]["v"])
	require.Equal(t, "2026-12-25T14:59:50Z", first[1]["fetched_at"])
	require.Equal(t, "poll", first[2]["type"])
	require.Equal(t, "jp", first[2]["source"])
	require.Equal(t, false, first[2]["ok"])
	require.Equal(t, "timeout", first[2]["error"])

	second := readLines(t, filepath.Join(dir, "2026/12/25/15.ndjson"))
	require.Len(t, second, 2)

	// The finished hour is gzipped, the current one is not.
	require.FileExists(t, filepath.Join(dir, "2026/12/25/14.ndjson.gz"))
	require.NoFileExists(t, filepath.Join(dir, "2026/12/25/14.ndjson"))
	require.FileExists(t, filepath.Join(dir, "2026/12/25/15.ndjson"))
}

func TestRecorderAppendsAcrossRestarts(t *testing.T) {
	dir := t.TempDir()
	at := time.Date(2026, 12, 25, 14, 0, 0, 0, time.UTC)
	for i := 0; i < 2; i++ {
		r, err := NewRecorder(dir)
		require.NoError(t, err)
		r.Record("rta", at, nil, nil)
		r.Close()
	}
	// The second start gzips the first run's file, then appends a new one.
	require.FileExists(t, filepath.Join(dir, "2026/12/25/14.ndjson.gz"))
	require.Len(t, readLines(t, filepath.Join(dir, "2026/12/25/14.ndjson")), 2)

	// A third start appends a second gzip member; it must still read as one stream.
	r, err := NewRecorder(dir)
	require.NoError(t, err)
	r.Close()
	require.NoFileExists(t, filepath.Join(dir, "2026/12/25/14.ndjson"))
	require.Len(t, readLines(t, filepath.Join(dir, "2026/12/25/14.ndjson")), 2)
}

func TestRecorderNeverBlocksWhenWriterIsBehind(t *testing.T) {
	// No writer goroutine: the queue fills up and extra polls must be dropped.
	r := &Recorder{queue: make(chan recordBatch, 1)}
	done := make(chan struct{})
	go func() {
		for i := 0; i < 5; i++ {
			r.Record("rta", time.Now(), nil, nil)
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Record blocked")
	}
	require.EqualValues(t, 4, r.dropped.Load())
}

func TestNilRecorderIsNoop(t *testing.T) {
	var r *Recorder
	r.Record("rta", time.Now(), []Vehicle{{Vid: "1"}}, nil)
	r.Close()
}

func TestBustimeDataAPIError(t *testing.T) {
	require.NoError(t, (&BustimeData{}).apiError())
	err := (&BustimeData{Errors: []BusErr{{Rt: "5", Msg: "no data"}}}).apiError()
	require.EqualError(t, err, `rt "5": no data`)
}
