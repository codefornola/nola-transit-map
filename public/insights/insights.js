// Dashboard for the summary written by scripts/insights.
(() => {
  const TZ = 'America/Chicago'
  const fmt = (t, opts) => new Date(t).toLocaleString('en-US', { timeZone: TZ, ...opts })
  const when = t => fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const hourName = h => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`
  const pct = v => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`
  const $ = id => document.getElementById(id)

  function el(tag, attrs = {}, ...children) {
    const svg = ['svg', 'path', 'line', 'text', 'circle', 'rect'].includes(tag)
    const node = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    node.append(...children)
    return node
  }

  function tiles(d) {
    const peak = d.series.reduce((a, b) => (b.vehicles > a.vehicles ? b : a))
    const rta = d.feeds.rta
    const items = [
      [Math.round(peak.vehicles), `most RTA vehicles on a route, ${when(peak.t)}`],
      [pct(rta.ok / rta.polls), 'of requests to RTA succeeded'],
      [d.readings.toLocaleString('en-US'), 'RTA position reports recorded'],
    ]
    if (d.feeds.jp) items.splice(2, 0, [pct(d.feeds.jp.ok / d.feeds.jp.polls), 'of requests to JP Transit succeeded'])
    $('tiles').append(...items.map(([n, label]) =>
      el('div', { class: 'tile' }, el('b', {}, String(n)), el('span', {}, label))))

    for (const [key, name] of [['rta', 'RTA'], ['jp', 'JP Transit']]) {
      const f = d.feeds[key]
      if (!f || f.ok / f.polls >= 0.9) continue
      $('alerts').append(el('div', { class: 'alert', role: 'note' }, el('strong', {}, `${name} data is missing. `),
        `${(f.polls - f.ok).toLocaleString('en-US')} of ${f.polls.toLocaleString('en-US')} requests failed in this period, so those vehicles were not on the map then.`))
    }
  }

  function series(d) {
    const box = $('series')
    const draw = () => {
      const W = box.clientWidth, H = 200, left = 28, bottom = 20
      const pts = d.series.map(p => ({ t: Date.parse(p.t), v: p.vehicles }))
      const t0 = pts[0].t, t1 = pts[pts.length - 1].t
      const top = Math.ceil(Math.max(...pts.map(p => p.v)) / 25) * 25 || 25
      const x = t => left + (t - t0) / (t1 - t0 || 1) * (W - left)
      const y = v => (H - bottom) * (1 - v / top)
      const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Vehicles on a route over time' })
      for (let v = 0; v <= top; v += 25) {
        svg.append(el('line', { x1: left, x2: W, y1: y(v), y2: y(v), stroke: 'var(--grid)' }),
          el('text', { x: 0, y: y(v) + 4 }, String(v)))
      }
      // A tick at each local midnight.
      let labelled = -Infinity
      for (let t = Math.ceil(t0 / 36e5) * 36e5; t <= t1; t += 36e5) {
        if (fmt(t, { hour: 'numeric', hourCycle: 'h23' }) !== '00') continue
        svg.append(el('line', { x1: x(t), x2: x(t), y1: 0, y2: H - bottom, stroke: 'var(--grid)' }))
        if (x(t) - labelled < 48 || x(t) > W - 36) continue
        svg.append(el('text', { x: x(t) + 3, y: H - 5 }, fmt(t, { weekday: 'short', day: 'numeric' })))
        labelled = x(t)
      }
      // Break the line where nothing was recorded, rather than bridging it.
      const path = pts.map((p, i) => `${i && p.t - pts[i - 1].t <= 18e5 ? 'L' : 'M'}${x(p.t)},${y(p.v)}`).join('')
      svg.append(el('path', { d: path, fill: 'none', stroke: 'var(--series)', 'stroke-width': 2, 'stroke-linejoin': 'round' }))

      const cross = el('line', { y1: 0, y2: H - bottom, stroke: 'var(--muted)', visibility: 'hidden' })
      const dot = el('circle', { r: 4, fill: 'var(--series)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' })
      svg.append(cross, dot)
      const readout = el('p', { class: 'readout', 'aria-live': 'polite' }, '\u00a0')
      const pick = e => {
        const at = t0 + (e.clientX - svg.getBoundingClientRect().left - left) / (W - left) * (t1 - t0)
        const p = pts.reduce((a, b) => (Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a))
        for (const [node, attrs] of [[cross, { x1: x(p.t), x2: x(p.t) }], [dot, { cx: x(p.t), cy: y(p.v) }]]) {
          for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
          node.setAttribute('visibility', 'visible')
        }
        readout.textContent = `${when(p.t)}: ${Math.round(p.v)} vehicles`
      }
      svg.addEventListener('pointermove', pick)
      svg.addEventListener('pointerdown', pick)

      const table = el('table', { class: 'sr' }, el('caption', {}, 'RTA vehicles on a route'),
        ...d.series.map(p => el('tr', {}, el('th', {}, when(p.t)), el('td', {}, String(p.vehicles)))))
      box.replaceChildren(readout, svg, table)
    }
    draw()
    let width = box.clientWidth
    addEventListener('resize', () => { if (box.clientWidth !== width) { width = box.clientWidth; draw() } })
  }

  function heat(d) {
    const max = Math.max(...d.routes.flatMap(r => r.hours.map(v => v || 0)))
    const readout = $('heat-readout')
    const head = el('tr', {}, el('th', {}, 'Route'),
      ...[0, 6, 12, 18].map(h => el('th', { colspan: 6 }, hourName(h))))
    const rows = d.routes.map(r => el('tr', {}, el('th', { scope: 'row' }, r.route),
      ...r.hours.map((v, h) => {
        const text = v === null ? 'no data' : `${v.toFixed(1)} vehicles on average`
        const label = `Route ${r.route}, ${hourName(h)}: ${text}`
        const td = el('td', { title: label }, el('span', { class: 'sr' }, text))
        if (v) {
          td.className = 'on'
          td.style.setProperty('--v', `${Math.round(v / max * 100)}%`)
        }
        const pick = () => {
          document.querySelector('.picked')?.classList.remove('picked')
          td.classList.add('picked')
          readout.textContent = label
        }
        td.addEventListener('pointerenter', pick)
        td.addEventListener('click', pick)
        return td
      })))
    $('heat').append(el('table', { class: 'heat' }, el('thead', {}, head), el('tbody', {}, ...rows)))
  }

  function bars(id, rows) {
    const max = Math.max(...rows.map(r => r[1])) || 1
    $(id).append(el('table', { class: 'bars' }, ...rows.map(([label, value]) => {
      const bar = el('div', { class: 'bar' })
      bar.style.width = `${value / max * 100}%`
      return el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, bar), el('td', {}, pct(value)))
    })))
  }

  function show(d) {
    $('range').textContent = `Recorded ${when(d.from)} to ${when(d.to)} (New Orleans time).`
    const days = (Date.parse(d.to) - Date.parse(d.from)) / 864e5
    if (days < 14) {
      $('range').textContent += ` Only ${days.toFixed(1)} days, so don't read these as typical yet.`
    }
    $('content').hidden = false
    tiles(d)
    series(d)
    heat(d)
    bars('delays', d.routes.filter(r => r.delayed !== null)
      .sort((a, b) => b.delayed - a.delayed)
      .map(r => [`Route ${r.route}`, r.delayed]))
    const total = d.ages.reduce((a, b) => a + b, 0) || 1
    bars('ages', d.ages.map((n, i) => [
      i === d.ages.length - 1 ? `${i * d.age_step}s or more` : `${i * d.age_step}–${(i + 1) * d.age_step}s`,
      n / total,
    ]))
  }

  fetch('data.json')
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json() })
    .then(show)
    .catch(err => {
      console.error(err)
      $('range').textContent = 'Could not load the data. Try reloading.'
    })
})()
