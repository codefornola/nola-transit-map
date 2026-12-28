// Dashboard for the summary written by scripts/insights.
(() => {
  const TZ = 'America/Chicago'
  const fmt = (t, opts) => new Date(t).toLocaleString('en-US', { timeZone: TZ, ...opts })
  const when = t => fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const hourName = h => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`
  const pct = v => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`
  const count = n => n.toLocaleString('en-US')
  const $ = id => document.getElementById(id)

  const SVG = ['svg', 'g', 'path', 'line', 'text', 'circle']
  function el(tag, attrs = {}, ...children) {
    const node = SVG.includes(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    node.append(...children)
    return node
  }
  const set = (node, attrs) => Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v))

  // Redraw when the width changes (not on every mobile toolbar resize).
  function responsive(box, draw) {
    let width = box.clientWidth
    draw()
    addEventListener('resize', () => { if (box.clientWidth !== width) { width = box.clientWidth; draw() } })
  }

  // A row of buttons of which one is pressed.
  function choose(box, options, initial, pick) {
    const buttons = options.map(([key, label]) => {
      const b = el('button', { type: 'button', 'aria-pressed': key === initial }, label)
      b.addEventListener('click', () => {
        buttons.forEach(other => other.setAttribute('aria-pressed', other === b))
        pick(key)
      })
      return b
    })
    box.append(...buttons)
  }

  // Route badge in the agency's color, with whichever text color reads better.
  function badge(route) {
    const node = el('span', { class: 'badge' }, route.route)
    const hex = /^#[0-9a-f]{6}$/i.test(route.color) ? route.color : '#555555'
    const [r, g, b] = [1, 3, 5].map(i => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    node.style.background = hex
    node.style.color = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff'
    return node
  }

  function header(d) {
    const days = (Date.parse(d.to) - Date.parse(d.from)) / 864e5
    $('range').textContent = `${when(d.from)} to ${when(d.to)}, New Orleans time.` +
      (days < 14 ? ` Only ${days.toFixed(1)} days, so don't read these as typical yet.` : '')
    const peak = d.series.reduce((a, b) => (b.vehicles > a.vehicles ? b : a))
    $('stats').append(...[
      [count(d.miles), 'miles driven and sailed by RTA on its routes'],
      [count(d.vehicles), 'different RTA vehicles in service'],
      [Math.round(peak.vehicles), `out at once at the busiest, ${fmt(peak.t, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`],
      [`${(d.readings / 1e6).toFixed(1)}M`, 'position reports recorded'],
    ].map(([n, label]) => el('div', {}, el('b', {}, String(n)), el('span', {}, label))))

    for (const [key, name] of [['rta', 'RTA'], ['jp', 'JP Transit']]) {
      const f = d.feeds[key]
      if (!f || f.ok / f.polls >= 0.9) continue
      $('alerts').append(el('div', { class: 'alert', role: 'note' }, el('strong', {}, `${name} data is missing. `),
        `${count(f.polls - f.ok)} of ${count(f.polls)} requests failed in this period, so those vehicles were not on the map then.`))
    }
  }

  // Slowest is brightest: the slow blocks are what the map is about.
  const BINS = [[7, '#ffd873', 'under 7 mph'], [12, '#f08c2e', '7–12'], [18, '#a8552f', '12–18'], [Infinity, '#5b4a55', '18 and up']]
  const PLACES = [['French Quarter', 29.9595, -90.064], ['Uptown', 29.928, -90.110], ['Mid-City', 29.982, -90.100],
    ['Lakeview', 30.008, -90.108], ['Gentilly', 30.007, -90.052], ['Algiers', 29.933, -90.040],
    ['New Orleans East', 30.038, -89.960], ['Airport', 29.990, -90.255], ['Chalmette', 29.940, -89.963]]

  function map(d) {
    const box = $('map')
    const g = d.street_grid
    const lines = d.streets.map(s => {
      let x = s[0], y = s[1]
      const out = [[y * g, x * g]]
      for (let i = 2; i < s.length; i += 2) out.push([(y += s[i + 1]) * g, (x += s[i]) * g])
      return out
    })
    const all = lines.flat()
    const whole = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0])),
      Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))]
    const views = { city: [29.905, 30.030, -90.140, -90.015], whole }
    let view = 'city'

    const draw = () => {
      const [s, n, w, e] = views[view]
      const K = Math.cos(29.96 * Math.PI / 180)
      const W = box.clientWidth
      const H = Math.round(Math.min(W * 1.15, Math.max(W * (n - s) / ((e - w) * K), 240)))
      const scale = Math.min(W / ((e - w) * K), H / (n - s))
      const x = lon => W / 2 + (lon - (w + e) / 2) * K * scale
      const y = lat => H / 2 - (lat - (s + n) / 2) * scale
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Map of average vehicle speed by block' })
      svg.append(el('path', {
        d: lines.map(l => 'M' + l.map(p => `${x(p[1]).toFixed(1)},${y(p[0]).toFixed(1)}`).join('L')).join(''),
        fill: 'none', stroke: '#35475f', 'stroke-width': 1,
      }))
      // One path per bin of round-capped dots; slowest drawn last, on top.
      const size = Math.max(2.6, 0.0021 * scale)
      BINS.map((bin, i) => [bin, i]).reverse().forEach(([[max, color], i]) => {
        const min = i ? BINS[i - 1][0] : 0
        const dots = d.cells.filter(c => c[2] >= min && c[2] < max)
          .map(c => `M${x(c[1]).toFixed(1)},${y(c[0]).toFixed(1)}h0`).join('')
        svg.append(el('path', { d: dots, stroke: color, 'stroke-width': size, 'stroke-linecap': 'round' }))
      })
      for (const [name, lat, lon] of PLACES) {
        if (lat < s || lat > n || lon < w || lon > e || (W < 500 && view === 'whole' && !['French Quarter', 'Airport', 'New Orleans East'].includes(name))) continue
        svg.append(el('text', { x: x(lon), y: y(lat), class: 'place', 'text-anchor': 'middle' }, name))
      }
      const ring = el('circle', { r: size / 2 + 4, fill: 'none', stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' })
      svg.append(ring)
      svg.addEventListener('click', ev => {
        const r = svg.getBoundingClientRect()
        const px = ev.clientX - r.left, py = ev.clientY - r.top
        let best, near = 24
        for (const c of d.cells) {
          const dist = Math.hypot(x(c[1]) - px, y(c[0]) - py)
          if (dist < near) { best = c; near = dist }
        }
        set(ring, best ? { cx: x(best[1]), cy: y(best[0]), visibility: 'visible' } : { visibility: 'hidden' })
        $('map-readout').textContent = best ? `${best[2]} mph on average here` : 'No speed data there.'
      })
      box.replaceChildren(svg)
    }
    choose($('views'), [['city', 'Central city'], ['whole', 'Whole area']], view, v => {
      view = v
      $('map-readout').textContent = '\u00a0'
      draw()
    })
    $('legend').append(...BINS.map(([, color, label]) => {
      const key = el('i')
      key.style.background = color
      return el('li', {}, key, label)
    }))
    responsive(box, draw)
  }

  function cards(d) {
    // Routes with no figure for the chosen measure go last.
    const by = (value, dir) => (a, b) => (value(a) === null) - (value(b) === null) || dir * (value(a) - value(b))
    const sorts = {
      route: () => 0,
      often: by(r => r.gap, 1),
      slow: by(r => r.mph, 1),
      late: by(r => r.delayed, -1),
    }
    const stat = (term, ...value) => el('div', {}, el('dt', {}, term), el('dd', {}, ...value))
    const items = d.routes.map(r => [r, el('li', {},
      el('div', { class: 'name' }, badge(r), r.name || `Route ${r.route}`),
      el('dl', {},
        r.gap === null ? stat('Every', '—')
          : stat('Every', `${Math.round(r.gap)} min `, el('small', {}, `10%: ${Math.round(r.gap90)}+`)),
        stat('Speed', r.mph === null ? '—' : `${Math.round(r.mph)} mph`),
        stat('Delayed', r.delayed === null ? '—' : pct(r.delayed))))])
    // Start short: the full list is several screens long on a phone.
    const SHORT = 8
    let key = 'often', all = false
    const more = el('button', { type: 'button', class: 'more' })
    const show = () => {
      const sorted = [...items].sort((a, b) => sorts[key](a[0], b[0])).map(i => i[1])
      $('cards').replaceChildren(...(all ? sorted : sorted.slice(0, SHORT)))
      more.textContent = all ? 'Show fewer' : `Show all ${items.length} routes`
    }
    more.addEventListener('click', () => { all = !all; show() })
    choose($('sorts'), [['often', 'Most frequent'], ['slow', 'Slowest'], ['late', 'Most delayed'], ['route', 'By number']], key, k => { key = k; show() })
    $('cards').after(more)
    show()
  }

  // A single line over x, filled underneath, with a readout on touch.
  function lineChart(box, { pts, step, ticks, label, describe }) {
    responsive(box, () => {
      const W = box.clientWidth, H = 180, left = 28, bottom = 20, topPad = 6
      const x0 = pts[0].x, x1 = pts[pts.length - 1].x
      const max = Math.max(...pts.map(p => p.y))
      const unit = max > 40 ? 25 : 5
      const top = Math.ceil(max / unit) * unit || unit
      const x = v => left + (v - x0) / (x1 - x0 || 1) * (W - left - 2)
      const y = v => topPad + (H - bottom - topPad) * (1 - v / top)
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': label })
      for (let v = 0; v <= top; v += unit) {
        svg.append(el('line', { x1: left, x2: W, y1: y(v), y2: y(v), stroke: 'var(--grid)' }), el('text', { x: 0, y: y(v) + 4 }, String(v)))
      }
      let labelled = -Infinity
      for (const [at, text] of ticks) {
        if (x(at) - labelled < 48 || x(at) > W - 34) continue
        svg.append(el('text', { x: x(at), y: H - 4 }, text))
        labelled = x(at)
      }
      // Break the line where nothing was recorded, rather than bridging it.
      const runs = []
      pts.forEach((p, i) => (i && p.x - pts[i - 1].x <= step ? runs[runs.length - 1].push(p) : runs.push([p])))
      for (const run of runs) {
        const path = run.map((p, i) => `${i ? 'L' : 'M'}${x(p.x)},${y(p.y)}`).join('')
        svg.append(el('path', { d: `${path}L${x(run[run.length - 1].x)},${y(0)}L${x(run[0].x)},${y(0)}Z`, fill: 'var(--series)', opacity: 0.12 }),
          el('path', { d: path, fill: 'none', stroke: 'var(--series)', 'stroke-width': 2, 'stroke-linejoin': 'round' }))
      }
      const cross = el('line', { y1: topPad, y2: H - bottom, stroke: 'var(--muted)', visibility: 'hidden' })
      const dot = el('circle', { r: 4, fill: 'var(--series)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' })
      svg.append(cross, dot)
      const readout = el('p', { class: 'readout', 'aria-live': 'polite' }, '\u00a0')
      const pick = e => {
        const at = x0 + (e.clientX - svg.getBoundingClientRect().left - left) / (W - left - 2) * (x1 - x0)
        const p = pts.reduce((a, b) => (Math.abs(b.x - at) < Math.abs(a.x - at) ? b : a))
        set(cross, { x1: x(p.x), x2: x(p.x), visibility: 'visible' })
        set(dot, { cx: x(p.x), cy: y(p.y), visibility: 'visible' })
        readout.textContent = describe(p)
      }
      svg.addEventListener('pointermove', pick)
      svg.addEventListener('pointerdown', pick)
      const table = el('table', { class: 'sr' }, el('caption', {}, label), ...pts.map(p => el('tr', {}, el('td', {}, describe(p)))))
      box.replaceChildren(readout, svg, table)
    })
  }

  function charts(d) {
    const pts = d.series.map(p => ({ x: Date.parse(p.t), y: p.vehicles }))
    const midnights = []
    for (let t = Math.ceil(pts[0].x / 36e5) * 36e5; t <= pts[pts.length - 1].x; t += 36e5) {
      if (fmt(t, { hour: 'numeric', hourCycle: 'h23' }) === '00') midnights.push([t, fmt(t, { weekday: 'short', day: 'numeric' })])
    }
    lineChart($('series'), {
      pts, step: 18e5, ticks: midnights, label: 'RTA vehicles on a route over time',
      describe: p => `${when(p.x)}: ${Math.round(p.y)} vehicles`,
    })
    lineChart($('speed'), {
      pts: d.hour_mph.flatMap((v, h) => (v === null ? [] : [{ x: h, y: v }])),
      step: 1, ticks: [0, 6, 12, 18].map(h => [h, hourName(h)]), label: 'Average RTA speed by hour of day',
      describe: p => `${hourName(p.x)}: ${p.y} mph`,
    })
  }

  function heat(d) {
    const max = Math.max(...d.routes.flatMap(r => r.hours.map(v => v || 0)))
    const head = el('tr', {}, el('th', {}, 'Route'), ...[0, 6, 12, 18].map(h => el('th', { colspan: 6 }, hourName(h))))
    const rows = d.routes.map(r => el('tr', {}, el('th', { scope: 'row' }, badge(r)),
      ...r.hours.map((v, h) => {
        const text = v === null ? 'no data' : `${v.toFixed(1)} vehicles on average`
        const label = `${r.route} ${r.name || ''}, ${hourName(h)}: ${text}`
        const td = el('td', { title: label }, el('span', { class: 'sr' }, text))
        if (v) {
          td.className = 'on'
          td.style.setProperty('--v', `${Math.round(v / max * 100)}%`)
        }
        const pick = () => {
          document.querySelector('.picked')?.classList.remove('picked')
          td.classList.add('picked')
          $('heat-readout').textContent = label
        }
        td.addEventListener('pointerenter', pick)
        td.addEventListener('click', pick)
        return td
      })))
    $('heat').append(el('table', { class: 'heat' }, el('thead', {}, head), el('tbody', {}, ...rows)))
  }

  function trust(d) {
    const total = d.ages.reduce((a, b) => a + b, 0) || 1
    const rows = d.ages.map((n, i) => [
      i === d.ages.length - 1 ? `${i * d.age_step}s or more` : `${i * d.age_step}–${(i + 1) * d.age_step}s`,
      n / total,
    ])
    const max = Math.max(...rows.map(r => r[1])) || 1
    $('ages').append(el('table', { class: 'bars' }, ...rows.map(([label, value]) => {
      const bar = el('div', { class: 'bar' })
      bar.style.width = `${value / max * 100}%`
      return el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, bar), el('td', {}, pct(value)))
    })))
    for (const [key, name] of [['rta', 'RTA'], ['jp', 'JP Transit']]) {
      const f = d.feeds[key]
      if (f) $('feeds').append(el('p', { class: 'readout' }, `${name}: ${pct(f.ok / f.polls)} of ${count(f.polls)} requests succeeded.`))
    }
  }

  fetch('data.json')
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json() })
    .then(d => {
      $('content').hidden = false
      header(d)
      map(d)
      cards(d)
      charts(d)
      heat(d)
      trust(d)
    })
    .catch(err => {
      console.error(err)
      $('range').textContent = 'Could not load the data. Try reloading.'
    })
})()
