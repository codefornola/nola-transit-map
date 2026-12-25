package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestUnmarshalVehicleTimestamp(t *testing.T) {
	testCases := []struct {
		vehicleJSON string
		wantTimeStr string
	}{
		{vehicleJSON: `{"tmstmp": "20200827 11:51"}`, wantTimeStr: "27 Aug 20 11:51 CDT"},
		{vehicleJSON: `{"tmstmp": "20230221 11:51"}`, wantTimeStr: "21 Feb 23 11:51 CST"},
	}

	for _, tc := range testCases {
		d := json.NewDecoder(strings.NewReader(tc.vehicleJSON))
		var gotVehicle Vehicle
		err := d.Decode(&gotVehicle)
		require.NoError(t, err)

		require.Equal(t, tc.wantTimeStr, gotVehicle.Tmstmp.Format(time.RFC822))
	}
}

func TestStripURLRemovesAPIKey(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	target := srv.URL + "/getvehicles?key=SECRET"
	srv.Close() // so the request fails with a real *url.Error

	_, err := http.Get(target)
	require.Error(t, err)
	require.Contains(t, err.Error(), "SECRET") // what we are protecting against

	got := stripURL(err)
	require.NotContains(t, got.Error(), "SECRET")
	require.NotContains(t, got.Error(), "key=")
	require.Contains(t, got.Error(), "connection refused")

	plain := errors.New("plain")
	require.Equal(t, plain, stripURL(plain))
}
