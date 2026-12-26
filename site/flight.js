// A folded dart in camera space. Rotate the vertices before perspective
// projection so the two wings and the keel bank around the same crease.
const vertices = [
  [199, -83, 0],
  [-186, -41, -99],
  [-89, 29, -9],
  [-106, 112, -6],
  [-72, 40, 12],
  [-36, 103, 115],
  [-88, 59, 8],
]
const faces = [
  [[0, 1, 2], '#fffefa', '#dbdeda', -0.14],
  [[0, 2, 3], '#b3babc', '#64737b', 0.11],
  [[0, 3, 6], '#e2e7e5', '#8b9aa3', 0.2],
  [[0, 6, 4], '#e7e9e6', '#a0abae', -0.1],
  [[0, 4, 5], '#fffffc', '#eceeea', 0.28],
]
function drawPlane(canvas, bank, yaw, pitch) {
  const c = canvas.getContext('2d')
  c.setTransform(2, 0, 0, 2, 480, 350)
  c.clearRect(-240, -175, 480, 350)
  const rotate = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
  const points = vertices.map(([x, y, z]) => {
    ;[y, z] = rotate(y, z, bank)
    ;[x, z] = rotate(x, z, yaw)
    ;[x, y] = rotate(x, y, pitch)
    const scale = 920 / (920 - z)
    return [x * scale, y * scale]
  })
  const path = (ids) => {
    c.beginPath()
    ids.forEach((i, k) => (k ? c.lineTo(...points[i]) : c.moveTo(...points[i])))
    c.closePath()
  }
  c.save()
  c.shadowOffsetY = 15
  c.shadowColor = '#293b4b36'
  c.shadowBlur = 32
  path([0, 1, 2, 3, 4, 5])
  c.fillStyle = '#536479'
  c.fill()
  c.restore()
  for (const [ids, bright, dark, tilt] of faces) {
    const g = c.createLinearGradient(40, -108, -35, 100)
    const value = Math.max(0.12, Math.min(0.93, 0.47 + tilt + bank))
    g.addColorStop(0, bright)
    g.addColorStop(value, bright)
    g.addColorStop(1, dark)
    path(ids)
    c.fillStyle = g
    c.strokeStyle = g
    c.lineWidth = 1
    c.stroke()
    c.fill()
    c.strokeStyle = 'rgba(255,255,255,.44)'
    c.lineWidth = 0.55
    c.stroke()
  }
}

export function flight(motion) {
  const el = (selector) => document.querySelector(selector)
  const plane = el('#plane'),
    hero = el('.hero'),
    trail = el('#trail')
  const layers = [el('.sun'), el('.back'), el('.mid'), el('.front')]
  const birds = el('#birds')
  let x = 0,
    y = 0,
    tx = 0,
    ty = 0,
    frame = 0,
    onScreen = true,
    progress = 0
  let lastPaint = -Infinity,
    lastProgress = -1
  const animate = (now) => {
    frame = 0
    if (!onScreen || document.hidden) return
    const resting = lastProgress === progress && Math.abs(tx - x) + Math.abs(ty - y) < 0.005
    if (!motion.matches && resting && now - lastPaint < 32) {
      frame = requestAnimationFrame(animate)
      return
    }
    lastPaint = now
    lastProgress = progress
    x += (tx - x) * 0.08
    y += (ty - y) * 0.08
    const t = motion.matches ? 0 : now * 0.001
    const p = motion.matches ? 0 : progress
    const turn = Math.sin(t * 0.85)
    const lift = Math.sin(t * 1.32)
    const dx = 12 * x + turn * 6
    const dy = 8 * y + lift * 6
    drawPlane(plane, 0.04 * turn - y * 0.18 - p * 0.43, x * 0.19 + p * 0.19, 0.04 * lift + y * 0.06 + p * 0.7)
    plane.style.transform =
      'translate3d(' +
      dx +
      'px,' +
      dy +
      'px,0) translate(' +
      p * 46 +
      '%,' +
      p * 71 +
      '%) scale(' +
      (1 - p * 0.36) +
      ')'
    layers.forEach((layer, i) => {
      layer.style.transform = 'translate3d(' + -x * (i + 1) + 'px,' + (p * (138 - i * 46) - dy * i * 0.2) + 'px,0)'
    })
    trail.style.strokeDashoffset = String(-t * 6 - 300 * p)
    trail.style.opacity = String(Math.max(0, 0.52 - p * 1.7))
    birds.style.transform = 'translate(' + (84 - 2 * turn) + '%,' + (22 + lift + p * 10) + '%)'
    if (!motion.matches) frame = requestAnimationFrame(animate)
  }
  const refresh = () => {
    if (!frame) frame = requestAnimationFrame(animate)
  }
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting
    if (onScreen) refresh()
  }).observe(hero)
  hero.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || motion.matches) return
    tx = (e.clientX / innerWidth) * 2 - 1
    ty = (e.clientY / innerHeight) * 2 - 1
  })
  hero.addEventListener('pointerleave', () => {
    tx = ty = 0
  })
  document.addEventListener('visibilitychange', refresh)
  motion.addEventListener('change', () => {
    x = y = tx = ty = 0
    refresh()
  })
  refresh()
  return (value) => {
    progress = value
  }
}
