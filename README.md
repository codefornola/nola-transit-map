## NOLA Transit Map

Realtime map of all New Orleans public transit vehicles (streetcars and busses). You can view the map here for the time being: [https://nolatransit.fly.dev/](https://nolatransit.fly.dev/)

For some reason, going from the old RTA app to the new Le Pass app has resulted in the loss of realtime functionality. Not having realtime makes
getting around the city extremely frustrating. This map is just a stop gap to get the data out to people again.

### Needs to be Done

* somehow communicate the staleness of the data to the user (we have a status indicator for the connection but could use the vehicle timestamps)
* nice icons and popups for the vehicles
* show the user's location on the map

### Contributing

Join #civic-hacking in the Nola Devs Slack channel, where this project is discussed: https://nola.slack.com/join/shared_invite/zt-4882ja82-iGm2yO6KCxsi2aGJ9vnsUQ.

The API key is a protected secret. Only a few have access, hence the included mock server that is used in DEV mode.

You need a few things on your machine to build the project. If you are an `asdf` user there is a .tool-versions file with acceptable versions of node, npm, and go, but not make to keep from conflicting with system build tools.

* node and npm
* go
* make

### To Run in Development:

1. Run the mock bustime server in a terminal. The mock server serves fake vehicle data. Vehicles will appear stationary.
    ```
    # terminal tab 1 - Mock bustime server
    make mock
    ```

2. Run the main server _in another terminal_.
    ```
    # terminal tab 2 - Go backend
    make dev
    ```

3. (Optional) If working on the frontend, you probably want changes to trigger a JS build automatically. You'll still have to refresh the page to see changes. 
_In a 3rd terminal_:
    ```
    # terminal tab 3 - React frontend
    make watch
    ```

4. Open the frontend [http://localhost:8080](http://localhost:8080)

    You may need to refresh the page after the browser window is automatically opened by the `make` command.

### To Run in Production:

Add the API and IP env vars to `make run`:
```
make build && make run CLEVER_DEVICES_KEY=thekey CLEVER_DEVICES_IP=ipaddr
```

### To Record Raw Vehicle Data:
Pass `-record-dir <dir>` to append every poll to hourly NDJSON files at `<dir>/YYYY/MM/DD/HH.ndjson` (UTC).
Each line is either an `obs` (one vehicle reading, exactly as received, plus `source` and `fetched_at`) or a `poll`
(whether a fetch from `rta` or `jp` succeeded, so outages are visible). Data is not deduplicated or cleaned.
Finished hours are gzipped to `HH.ndjson.gz`; the current hour's file is plain text. Recording is off unless the flag is set.

### To Refresh Route Data:
When transit agencies modify their routes, you may need to refresh the route geometry data from the agency's [GTFS](https://en.wikipedia.org/wiki/GTFS) feed.
Run the make_routes.sh script to download this data and convert it into the geojson format used by the frontend.
```
cd data
./make_routes.sh
```
