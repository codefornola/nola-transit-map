import React, { useRef, useEffect, forwardRef } from 'react'
import { createRoot } from 'react-dom/client';
import { MapContainer, TileLayer, Marker, Popup, GeoJSON, useMap, useMapEvents } from 'react-leaflet'
import { BsInfoLg, BsFillCircleFill, BsFillCloudSlashFill, BsFillExclamationTriangleFill } from 'react-icons/bs'
import L from 'leaflet';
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

function getContrastTextColor(hexColor) {
  const hex = hexColor.replace('#', '');
  const fullHex = hex.length === 3
    ? hex.split('').map(c => c + c).join('')
    : hex;

  const r = parseInt(fullHex.substring(0, 2), 16);
  const g = parseInt(fullHex.substring(2, 4), 16);
  const b = parseInt(fullHex.substring(4, 6), 16);

  // Higher threshold (195) ensures only very light colors switch to dark text
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness > 195 ? '#111111' : '#ffffff';
}

function getVehicleIcon(routeId, heading = 0) {
  let color = ROUTE_INFO[routeId]?.color ?? '#000000';
  if (color.toLowerCase() === '#ffffff') color = '#000000';

  const rot = Number.isFinite(Number(heading)) ? Number(heading) : 0;
  const label = String(routeId ?? '').slice(0, 4);
  const fontSize = label.length >= 3 ? 23 : 28;
  const size = 46;

  const cacheKey = color + '_' + label + '_' + rot;

  if (!VEHICLE_ICON_CACHE[cacheKey]) {
    const ns = 'http://w3.org';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('style', 'overflow: visible;');

    // 1. Rotating teardrop group pivoted on the true circle center (50, 52)
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('transform', 'rotate(' + rot + ' 50 52)');

    // Crisp white outer border (center: 50, 52 | radius: 30)
    const outerPin = document.createElementNS(ns, 'path');
    outerPin.setAttribute('d', 'M 50 4 L 74 34 A 30 30 0 1 1 26 34 Z');
    outerPin.setAttribute('fill', '#ffffff');
    outerPin.setAttribute('stroke', '#ffffff');
    outerPin.setAttribute('stroke-width', '2');
    outerPin.setAttribute('stroke-linejoin', 'round');
    g.appendChild(outerPin);

    // Inner colored teardrop fill (center: 50, 52 | radius: 26)
    const innerPin = document.createElementNS(ns, 'path');
    innerPin.setAttribute('d', 'M 50 10 L 70 36 A 26 26 0 1 1 30 36 Z');
    innerPin.setAttribute('fill', color);
    innerPin.setAttribute('stroke', color);
    innerPin.setAttribute('stroke-width', '1');
    innerPin.setAttribute('stroke-linejoin', 'round');
    g.appendChild(innerPin);

    svg.appendChild(g);

    // 2. Stationary upright route number text centered at (50, 52)
    const textColor = getContrastTextColor(color);
    const text = document.createElementNS(ns, 'text');
    text.setAttribute('x', '50');
    text.setAttribute('y', '52');
    text.setAttribute('fill', textColor);
    text.setAttribute('font-family', 'sans-serif');
    text.setAttribute('font-size', fontSize);
    text.setAttribute('font-weight', '700');
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    if (textColor === '#ffffff') {
      text.setAttribute('style', 'text-shadow: 0 1px 2px rgba(0, 0, 0, 0.75);');
    }
    text.textContent = label;
    svg.appendChild(text);

    VEHICLE_ICON_CACHE[cacheKey] = new L.divIcon({
      html: svg.outerHTML,
      className: 'vehicle-chevron-icon',
      iconSize: [size, size],
      iconAnchor: [size / 2, Math.round(size * 0.52)],
    });
  }

  return VEHICLE_ICON_CACHE[cacheKey];
}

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

// Black or white text, whichever is easier to read on the route's color
function textColorOn(background) {
    const [r, g, b] = [1, 3, 5].map(i => {
        const c = parseInt(background.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return luminance > 0.179 ? '#000000' : '#ffffff'
}

function RouteBadge({ route, color }) {
    return <span className="route-badge" style={{ background: color, color: textColorOn(color) }}>{route}</span>
}

const FOLLOW_PULSE_ICON = L.divIcon({ className: 'follow-pulse', iconSize: [64, 64] })

// Keeps the map centered on a vehicle and rings it. Dragging the map stops it.
function FollowVehicle({ position, onStop }) {
    const map = useMap()
    useMapEvents({ dragstart: onStop })

    const [lat, lon] = position
    useEffect(() => { map.panTo([lat, lon]) }, [map, lat, lon])

    return <Marker position={position} icon={FOLLOW_PULSE_ICON} interactive={false} keyboard={false} zIndexOffset={1000} />
}

function VehiclePopup({ route, destination, updated, following, onToggleFollow }) {
    const info = ROUTE_INFO[route]
    let color = info?.color ?? '#000000'
    if (color.toLowerCase() === '#ffffff') color = '#000000'

    return (
        // Leaflet's auto-pan would drag the map back on every redraw; FollowVehicle does the moving
        <Popup autoPan={false} offset={[0, -24]}>
            <div className="vehicle-popup__header">
                <RouteBadge route={route} color={color} />
                <span className="vehicle-popup__name">{info?.name || 'Route ' + route}</span>
            </div>
            {destination ? <div>{destination}</div> : null}
            <div className="vehicle-popup__updated">Updated {updated}</div>
            <div className="vehicle-popup__follow">
                {following ? <span role="status">Following this vehicle</span> : null}
                <button type="button" onClick={onToggleFollow}>{following ? 'Stop' : 'Follow'}</button>
            </div>
        </Popup>
    )
}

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
    if (minutes < 60) { return minutes + ' minutes ago'; }
    // Past an hour the exact figure isn't useful, so only say roughly how old it is
    const hours = Math.floor(relativeTimestamp / 3600000);
    if (hours <= 1) { return 'over an hour ago'; }
    if (hours < 24) { return 'over ' + hours + ' hours ago'; }
    return 'over a day ago';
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
            followId: null,
        }
        this.handleRouteChange = this.handleRouteChange.bind(this)
    }

    componentWillMount() {
        this.connectSSE();
        this.interval = setInterval(() => this.setState({ now: Date.now() }), 1000);
    }

    componentDidUpdate() {
        // Stop following a vehicle that left the feed or was filtered out
        const { followId } = this.state
        if (followId !== null && !this.visibleVehicles().some(v => v.vid === followId)) {
            this.setState({ followId: null })
        }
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

    visibleVehicles() {
        let query = (_v) => true
        if (this.state.routes.length > 0) {
            const values = this.state.routes.map(r => r.value)
            query = (v) => values.includes(v.rt)
            console.log("query filter on routes: " + values)
        }

        return this.state.vehicles.filter(query)
    }

    markerComponents() {
        return this.visibleVehicles()
            .map(v => {
                const coords = [v.lat, v.lon].map(parseFloat)
                const rotAng = parseInt(v.hdg, 10)
                const relTime = timestampDisplay(v.tmstmp)

                return (
                  <Marker key={v.vid} position={coords} icon={getVehicleIcon(v.rt, rotAng)}
                    zIndexOffset={this.state.followId === v.vid ? 900 : 0}
                    eventHandlers={{
                        popupopen: () => this.setState({ followId: v.vid }),
                        popupclose: () => this.setState(({ followId }) => followId === v.vid ? { followId: null } : null),
                    }}>
                    <VehiclePopup route={v.rt} destination={v.des} updated={relTime}
                        following={this.state.followId === v.vid}
                        onToggleFollow={() => this.setState(({ followId }) => ({ followId: followId === v.vid ? null : v.vid }))} />
                  </Marker>
                );
            })
    }

    followComponent() {
        const vehicle = this.visibleVehicles().find(v => v.vid === this.state.followId)
        if (!vehicle) return null
        return <FollowVehicle
            position={[vehicle.lat, vehicle.lon].map(parseFloat)}
            onStop={() => this.setState({ followId: null })}
        />
    }

    mapContainer() {
        return <MapContainer center={[29.95569, -90.0786107]} zoom={13} zoomControl={false}>
            <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {this.markerComponents()}
            {this.followComponent()}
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
                    subtitle={<>Created by <a href="https://codeforneworleans.org/">Code For New Orleans</a></>}
                    buttonText={[<BsInfoLg />, 'About this project']}
                    content={
                        <>
                            <p>When the RTA switched to the new LePass app, all of the realtime data stopped working. Relying on public transportation in New Orleans without this data is extremely challenging. We made this map as a stop gap until realtime starts working again.</p>
                            <p>If you find a problem, or have a feature request, consider <a href="https://github.com/codefornola/nola-transit-map/issues">filing an issue here</a>. You can also join us on slack in the #civic-hacking channel of the <a href="https://join.slack.com/t/nola/shared_invite/zt-4882ja82-iGm2yO6KCxsi2aGJ9vnsUQ">Nola Devs slack</a>.</p>
                            <p>Curious how often your bus comes, or where it crawls? See <a href="/public/insights/">transit insights</a>.</p>
                            <p>Take a look at <a href="https://github.com/codefornola/nola-transit-map">the README on GitHub</a> to learn more about how it works.</p>
                        </>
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
