import React, { useRef, useEffect, forwardRef } from 'react'
import { createRoot } from 'react-dom/client';
import { MapContainer, TileLayer, Marker, Popup, GeoJSON } from 'react-leaflet'
import { BsInfoLg, BsFillCircleFill, BsFillCloudSlashFill, BsFillExclamationTriangleFill } from 'react-icons/bs'
import L from 'leaflet';
import "leaflet-rotatedmarker";
import 'leaflet/dist/leaflet.css';
import 'bootstrap/dist/css/bootstrap.min.css';
import NortaGeoJson from '../data/routes.json';
import Row from 'react-bootstrap/Row';
import Col from 'react-bootstrap/Col';
import Select, { components as SelectComponents } from 'react-select'
import makeAnimated from 'react-select/animated';
import CustomModal from './components/modal';
import LocationMarker from './components/location';
import './main.css';

import busIconMap from '../img/icon_bus_fill_circle.png'
import busIconSelect from '../img/icon_bus_fill_black.png'
import streetcarIconMap from '../img/icon_streetcar_fill_circle.png'
import streetcarIconSelect from '../img/icon_streetcar_fill_black.png'
// TODO: awaiting real ferry icon
import ferryIcon from '../img/icon_mock_ferry.png'
import errorIcon from '../img/icon_vehicle_error.png'
import arrowIcon from '../img/icon_arrow_offset.png'

const VALID_ROUTES = NortaGeoJson
    .features
    .filter(f => f.geometry.type === "GeometryCollection" && f.properties.route_id)

const ROUTE_ELEMS = VALID_ROUTES
    .reduce((acc, f) => {
        return {
            ...acc,
            [f.properties.route_id]: <GeoJSON key={f.properties.route_id} data={f} pathOptions={{ color: f.properties.route_color }} pointToLayer={function (feature, latlng) { return L.circleMarker(latlng, {radius: 3, fillColor: f.properties.route_color}); }} />
        }
    }, {})

// Used in creation of options for dropdown & map markers
const ROUTE_INFO = VALID_ROUTES
    .reduce((acc, f) => {
        const { route_long_name, route_type, route_color: color } = f.properties
        let name = route_long_name ?? ''
        let type = 'error'
        if (route_type == 3) {
            type = 'bus'
            if (!name.toLowerCase().endsWith('bus')) name += ' Bus'
        }
        if (route_type == 0) {
            type = 'streetcar'
            if (!name.toLowerCase().endsWith('streetcar')) name += ' Streetcar'
        }
        if (route_type == 4) {
            type = 'ferry'
            if (!name.toLowerCase().endsWith('ferry')) name += ' Ferry'
        }
        return {
            ...acc,
            [f.properties.route_id]: { name, type, color }
        }
    }, {})

const VEHICLE_ICON_CACHE = {};

function getVehicleIcon(routeId) {
    // Match your existing route color & white-fallback logic
    let color = ROUTE_INFO[routeId]?.color ?? '#000000';
    if (color.toLowerCase() === '#ffffff') color = '#000000';

    if (!VEHICLE_ICON_CACHE[color]) {
        const svg = `
            <svg xmlns="http://w3.org" viewBox="0 0 100 100" width="${MARKER_ICON_SIZE}" height="${MARKER_ICON_SIZE}">
                <circle cx="50" cy="50" r="48" fill="${color}" stroke="#ffffff" stroke-width="2" />
                <path d="M50 18 L74 48 H60 V75 H40 V48 H26 Z" 
                      fill="#ffffff" 
                      stroke="#ffffff" 
                      stroke-width="3" 
                      stroke-linejoin="round" />
            </svg>
        `;

        VEHICLE_ICON_CACHE[color] = new L.divIcon({
            html: svg,
            className: 'leaflet-marker-icon',
            iconSize: [MARKER_ICON_SIZE, MARKER_ICON_SIZE],
            iconAnchor: [MARKER_ICON_SIZE / 2, MARKER_ICON_SIZE / 2],
        });
    }

    return VEHICLE_ICON_CACHE[color];
}

const RotatedMarker = forwardRef(({ children, ...props }, forwardRef) => {
    const markerRef = useRef();

    const { rotationAngle, rotationOrigin } = props;
    useEffect(() => {
        const marker = markerRef.current;
        if (marker) {
            marker.setRotationAngle(rotationAngle);
            marker.setRotationOrigin(rotationOrigin);
        }
    }, [rotationAngle, rotationOrigin]);

    return (
        <Marker
            ref={(ref) => {
                markerRef.current = ref;
                if (forwardRef) {
                    forwardRef.current = ref;
                }
            }}
            {...props}
        >
            {children}
        </Marker>
    );
});

/*
These routes don't exist at NORTA.com
When a vehicle enters its garage, its route becomes 'U'
The definition of PO and PI routes is unknown -> filter out for now
Note: The U route designation applies to both vehicles in the garage
(not in service) and a selection of 24-hour routes that are not in
the garage and running their normal route between 12:30am-ish and
4:00am-sh.
*/
const NOT_IN_SERVICE_ROUTES = ['PO', 'PI']

const MARKER_ICON_SIZE = 24 // ? pt or px

const DROPDOWN_ICON_IMG = Object.freeze({
    ferry: ferryIcon,
    streetcar: streetcarIconSelect,
    bus: busIconSelect,
    error: errorIcon,
})

const ICON_ARROW = new L.Icon({
    iconUrl: arrowIcon,
    iconRetinaUrl: arrowIcon,
    // Tall so arrow doesn't intersect vehicle (&& match aspect ratio of graphic)
    iconSize: [MARKER_ICON_SIZE, MARKER_ICON_SIZE * 2],
    className: 'leaflet-marker-icon'
});

function ArrowMarker(props) {
    const { rotationAngle } = props;
    const markerRef = useRef();

    useEffect(() => {
        markerRef.current?.setRotationAngle(rotationAngle);
    }, [rotationAngle]);
    return <Marker ref={markerRef} {...props} icon={ICON_ARROW} rotationOrigin="center" />;
}

function newVehicleMapIcon(image) {
    return new L.Icon({
        iconUrl: image,
        iconRetinaUrl: image,
        iconSize: [MARKER_ICON_SIZE, MARKER_ICON_SIZE],
        className: 'leaflet-marker-icon'
    });
}

const VEHICLE_MARKER_ICONS = Object.freeze({
    ferry: newVehicleMapIcon(ferryIcon),
    streetcar: newVehicleMapIcon(streetcarIconMap),
    bus: newVehicleMapIcon(busIconMap),
    error: newVehicleMapIcon(errorIcon),
})

function VehicleMarker({ children, ...props }) {
    const { type } = props
    return (
        <Marker {...props} icon={VEHICLE_MARKER_ICONS[type]} riseOnHover={true}>
            {children}
        </Marker>
    )
}

// React Select animations
const selectAnimatedComponents = makeAnimated()

const { Option: SelectOption } = SelectComponents

// custom React Select option - add icons and route colors to route options
function RouteSelectOption(props) {
    const { data: { value, name, icon, color } } = props
    return (
        <SelectOption {...props}>
            <div className="route-select-option__wrapper">
                <div className="route-and-icon">
                    <span style={{ color }}>{value}</span>
                    <img src={icon} alt={name}/>
                </div>
                <span>{name}</span>
            </div>
        </SelectOption>
    )
}

function timestampDisplay(timestamp) {
    const relativeTimestamp = new Date() - new Date(timestamp);
    if (relativeTimestamp < 60000) { return 'less than a minute ago'; }
    const minutes = Math.round(relativeTimestamp / 60000);
    if (minutes === 1) { return '1 minute ago'}
    return minutes + ' minutes ago';
}


class App extends React.Component {
    constructor(props) {
        super(props)
        const routes = localStorage.getItem("routes") || "[]"
        this.state = {
            vehicles: [],
            routes: JSON.parse(routes),
            connected: false,
            lastUpdate: new Date(),
            now: new Date(),
            sse: null,
        }
        this.handleRouteChange = this.handleRouteChange.bind(this)
    }

    componentWillMount() {
        this.connectSSE();
        this.interval = setInterval(() => this.setState({ now: Date.now() }), 1000);
    }

    componentWillUnmount() {
        this.closeSSE();
        clearInterval(this.interval)
    }

    connectSSE = () => {
        if (!this.state.sse || (this.state.sse && this.state.sse.readyState == EventSource.CLOSED)) {
			this.setState({ connected: false });

			const url = `${window.location.protocol}//${window.location.hostname}:${window.location.port}/sse`
			const sse = new EventSource(url);

			sse.onmessage = (evt) => {
				console.log('SSE message');
				if (!this.state.connected) this.setState({ connected: true })
				const vehicles = JSON.parse(evt.data)
				const lastUpdate = new Date()
				this.setState({
					vehicles,
					lastUpdate,
				})
				console.dir(vehicles)
			};

			sse.onclose = () => {
				console.log('SSE closed');
				this.setState({ connected: false });
			};

			sse.onerror = (error) => {
				console.error('SSE error:', error);
				this.setState({ connected: false });
			};

			this.setState({ sse });
        }

        //check connection for reconnect every 5s
        setTimeout(this.connectSSE, 5000);
    };

    closeSSE = () => {
        if (this.state.sse) {
            this.state.sse.close();
        }
    };

    routeComponents() {
        if (this.state.routes.length === 0) return Object.values(ROUTE_ELEMS)

        return this.state.routes
            .map(r => r.value)
            .map(rid => ROUTE_ELEMS[rid])
            .filter(r => r !== null)
    }

    markerComponents() {
        let query = (_v) => true
        if (this.state.routes.length > 0) {
            const values = this.state.routes.map(r => r.value)
            query = (v) => values.includes(v.rt)
            console.log("query filter on routes: " + values)
        }

        return this.state.vehicles
            .filter(query)
            .map(v => {
                const coords = [v.lat, v.lon].map(parseFloat)
                const rotAng = parseInt(v.hdg, 10)
                const relTime = timestampDisplay(v.tmstmp)
/*
                const type = ROUTE_INFO[v.rt]?.type ?? 'error'
                return (
                    <div key={v.vid + '_container'}>
                        <ArrowMarker key={v.vid + '_arrow'} position={coords} rotationAngle={rotAng} />
                        <VehicleMarker key={v.vid} type={type} position={coords}>
                            <Popup>
                                {v.rt}{v.des ? ' - ' + v.des.replace('>>', 'to') : ''}
                                <br/>
                                {relTime}
                            </Popup>
                        </VehicleMarker>
                    </div>
                )
*/
                return <RotatedMarker key={v.vid} position={coords} icon={getVehicleIcon(v.rt)} rotationAngle={rotAng} rotationOrigin="center">
                    <Popup>
                        {v.rt}{v.des ? ' - ' + v.des : ''}
                        <br/>{relTime}
                    </Popup>
                </RotatedMarker>
            })
    }

    mapContainer() {
        return <MapContainer center={[29.95569, -90.0786107]} zoom={13} zoomControl={false}>
            <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {this.markerComponents()}
            {this.routeComponents()}
            <LocationMarker />
        </MapContainer>
    }

    notConnectedScreen() {
        return <Row className="justify-content-md-center">
            <Col md="auto">
                <p>Connection broken. Attempting to reconnect...</p>
            </Col>
        </Row>
    }

    buildControlBar() {
        let connectionStatus = this.state.connected 
            ? <React.Fragment>
                <span className="control-bar__connection-container connected"><BsFillCircleFill /><span className="control-bar__label-text">Connected</span></span>
              </React.Fragment> 
            : <React.Fragment>
                <span className="control-bar__connection-container not-connected"><BsFillCloudSlashFill /><span className="control-bar__label-text">Not Connected</span></span>
              </React.Fragment>

        if (this.state.connected && this.lagging()) connectionStatus = 
            <React.Fragment>
                <span className="control-bar__connection-container trouble-connecting"><BsFillExclamationTriangleFill />Trouble Connecting...</span>
            </React.Fragment>

        if (!this.state.connected) return this.notConnectedScreen()

        if (this.state.vehicles.length === 0) {
            return <Row className="justify-content-md-center">
                <Col md="auto">
                    <p>No Vehicles found yet. Are you connected?</p>
                </Col>
            </Row>
        }

        function compare(a, b) {
            return ('' + a.label).localeCompare(b.label, 'en', { numeric: true });
        }
        const routes = [...new Set(this.state.vehicles.map(v => v.rt))]
        const routeOptions = routes.map(rt => {
            // route name is route id if routes.json is unaware of the route
            let { name, type, color } = ROUTE_INFO[rt]
                ?? { name: rt, type: 'error', color: '#000000'}
            if (color == "#ffffff") color = "#000000"
            if (rt == "PI" || rt == "PO" || rt == "U") name = "Unknown"
            const icon = DROPDOWN_ICON_IMG[type] ?? DROPDOWN_ICON_IMG['bus']
            
            return { value: rt, label: rt, name, icon, color }
        }).sort(compare)

        return <div className="control-bar">
                    {/* <label className="control-bar__filter-label"> */}
                        <Select
                            closeMenuOnSelect={false}
                            components={{ ...selectAnimatedComponents, Option: RouteSelectOption }}
                            defaultValue={[]}
                            value={this.state.routes}
                            isMulti
                            options={routeOptions}
                            onChange={this.handleRouteChange}
                            className="route-filter"
                            placeholder="Select Route(s)"
                        />
                    {/*</label>*/}
                    {connectionStatus}
        </div>
    }

    handleRouteChange(routes) {
        this.setState({ routes })
        localStorage.setItem("routes", JSON.stringify(routes))
    }

    lagging() {
        // lagging by over 13 seconds
        return Math.floor((this.state.now - this.state.lastUpdate) / 1000) > 13
    }

    render() {
        return <div className="App">
            <main>
                {this.buildControlBar()}
                {this.mapContainer()}
                <CustomModal
                    title='NOLA Transit Map'
                    subtitle={['Created by ', <a href="https://codeforneworleans.org/"> Code For New Orleans</a>]}
                    buttonText={[<BsInfoLg />, 'About this project']}
                    content={
                        [
                            'When the RTA switched to the new LePass app, all of the realtime data stopped working. Relying on public transportation in New Orleans without this data is extremely challenging. We made this map as a stop gap until realtime starts working again.',

                            <br></br>,<br></br>, 'If you find a problem, or have a feature request, consider ', <a href="https://github.com/codefornola/nola-transit-map/issues">filing an issue here.</a>,
                            ' You can also join us on slack in the #civic-hacking channel of the ', <a href="https://join.slack.com/t/nola/shared_invite/zt-4882ja82-iGm2yO6KCxsi2aGJ9vnsUQ">Nola Devs slack.</a>,
                            ' Take a look at ', <a href="https://github.com/codefornola/nola-transit-map">the README on GitHub</a>, ' to learn more about how it works.'
                        ]
                    }
                />
            </main>
        </div>
    }
}

window.initApp = function () {
    console.log("initApp()")

    const root = createRoot(
        document.getElementById('main')
    )

    root.render(<App />)
}
