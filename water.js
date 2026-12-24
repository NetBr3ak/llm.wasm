const CELLS = 512, SPAN = 12, NEAR = 0.4, LENS = 0.9, STEPS = 120, MAX_PIXELS = 2_100_000, SLOW_MS = 9, HOPELESS_MS = 45
const HEAD = `#version 300 es
precision highp float;
in vec2 at; out vec4 o;
uniform sampler2D field;
`
const VERTEX = `#version 300 es
in vec2 corner; out vec2 at;
void main() { at = corner * .5 + .5; gl_Position = vec4(corner, 0., 1.); }`
const WAVE = `${HEAD}uniform vec4 drop; uniform float hoop;
float h(float x, float y) { return texture(field, at + vec2(x, y) / ${CELLS}.).x; }
void main() {
  vec4 c = texture(field, at);
  float n = h(0., 1.), s = h(0., -1.), e = h(1., 0.), w = h(-1., 0.);
  float pull = (4. * (n + s + e + w) + h(1., 1.) + h(-1., 1.) + h(1., -1.) + h(-1., -1.) - 20. * c.x) / 6.;
  float speed = (c.y + pull * .3) * .9975;
  vec2 edge = smoothstep(.5, .4, abs(at - .5));
  float d = abs(length(at - drop.xy) - hoop) * ${CELLS}. / drop.w;
  float height = (c.x + speed) * mix(.96, .9996, edge.x * edge.y) + drop.z * (1. - d * d * .5) * exp(-d * d * .5);
  o = vec4(height, speed, e - w, n - s);
}`
const VIEW = `${HEAD}uniform vec2 screen; uniform float time, horizon, night;
float rnd(float n) { return fract(sin(n * 91.7) * 4375.5); }
float noise(float x) { float i = floor(x), f = x - i; return mix(rnd(i), rnd(i + 1.), f * f * (3. - 2. * f)); }
float firs(float x) { float i = floor(x), f = 1. - abs(fract(x) * 2. - 1.); return rnd(i) * f * (.6 + .4 * f); }
vec3 sky(float a, float e, float blur) {
  vec3 low = mix(vec3(.90, .93, .92), vec3(.20, .33, .34), night);
  vec3 c = mix(low, mix(vec3(.62, .73, .75), vec3(.022, .075, .088), night), smoothstep(0., .75, e));
  c += mix(vec3(.10, .08, .05), vec3(.30, .36, .33), night) * exp(-length(vec2(a - .28, (e - .2) * 1.3)) * 4.5);
  for (float i = 0.; i < 3.; i++) {
    float top = (.23 - i * .07) * (.35 + noise(a * (1.3 + i * .8) + i * 5.3) * .7 + noise(a * 6. + i * 3.) * .16) + max(firs(a * (150. - i * 34.)), firs(a * (97. - i * 21.) + .4)) * (.004 + i * .007) * (.5 + noise(a * 19. + i));
    vec3 land = mix(low, mix(vec3(.10, .24, .26), vec3(.004, .014, .018), night), .24 + i * .27);
    c = mix(c, mix(land, low, exp(-e * 26.) * .8), smoothstep(top + blur, top - blur, e));
  }
  return c;
}
void main() {
  vec2 p = vec2((at.x - .5) * screen.x / screen.y, at.y - 1. + horizon);
  vec3 ray = normalize(vec3(p, ${LENS})), c;
  if (p.y >= 0.) c = sky(p.x / ${LENS}, p.y / ${LENS}, .002);
  else {
    vec2 spot = vec2(p.x, ${LENS}) / -p.y;
    vec2 cell = vec2(spot.x / ${SPAN}. + .5, (spot.y - ${NEAR}) / ${SPAN}.);
    vec2 slope = texture(field, cell).zw * 1.7 * exp(-spot.y * spot.y * .06);
    slope += vec2(cos(spot.x * 2.1 + spot.y * 1.3 + time * .5), cos(spot.y * 3.1 - spot.x * .9 - time * .7)) * .006;
    slope += vec2(cos(spot.x * 5.3 - spot.y * 3.7 - time * .9), cos(spot.y * 7.3 + spot.x * 2.9 + time)) * .004;
    vec3 up = normalize(vec3(-slope.x, 1., -slope.y));
    vec3 back = reflect(ray, up);
    float mirror = .24 + .76 * pow(1. - max(dot(-ray, up), 0.), 3.);
    vec3 deep = mix(vec3(.13, .37, .39), vec3(.012, .085, .098), night);
    c = mix(deep, sky(back.x / back.z, abs(back.y) / max(back.z, .05), .022), mirror);
    float lit = dot(slope, vec2(-.35, .94));
    c = mix(c, mix(vec3(.96, .99, .98), vec3(.55, .86, .83), night), smoothstep(.09, .20, lit) * .85);
    c = mix(c, mix(vec3(.04, .20, .22), vec3(.0, .02, .028), night), smoothstep(.07, .22, -lit) * .65);
    c = mix(c, sky(0., .001, .002), exp(p.y * 70.) * .75);
  }
  o = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9, 78.2))) * 43758.5) - .5) * .012, 1.);
}`

export function fill(canvas, { aim, moving, dark }) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  if (!gl?.getExtension('EXT_color_buffer_float')) return
  const program = source => {
    const made = gl.createProgram(), places = {}
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]]) {
      const shader = gl.createShader(kind)
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      gl.attachShader(made, shader)
    }
    gl.bindAttribLocation(made, 0, 'corner')
    gl.linkProgram(made)
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getAttachedShaders(made).map(shader => gl.getShaderInfoLog(shader)).join('\n'))
    return (values = {}) => {
      gl.useProgram(made)
      for (const name in values) gl[`uniform${values[name].length}fv`](places[name] ??= gl.getUniformLocation(made, name), values[name])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
  }
  const wave = program(WAVE), view = program(VIEW)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const fields = [0, 1].map(() => {
    const texture = gl.createTexture(), buffer = gl.createFramebuffer()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, CELLS, CELLS)
    for (const name of ['MIN_FILTER', 'MAG_FILTER']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${name}`], gl.LINEAR)
    for (const name of ['WRAP_S', 'WRAP_T']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${name}`], gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return { texture, buffer }
  })
  canvas.hidden = false
  const drops = []
  let scale = 1, asked = 0, drawn = 0, awake = 0, last = 0, clock = 0, owed = 0, horizon = aim().horizon

  const advance = steps => {
    gl.viewport(0, 0, CELLS, CELLS)
    for (; steps >= 1; steps--) {
      const [from, to] = fields
      gl.bindTexture(gl.TEXTURE_2D, from.texture)
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.buffer)
      const { place = [0, 0], force = 0, size = 3, hoop = 0 } = drops.shift() ?? {}
      wave({ drop: [...place, force, size], hoop: [hoop] })
      fields.reverse()
    }
    return steps
  }
  const draw = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.bindTexture(gl.TEXTURE_2D, fields[0].texture)
    view({ screen: [canvas.width, canvas.height], time: [clock], horizon: [horizon], night: [+dark()] })
  }
  const ask = () => { asked ||= requestAnimationFrame(frame) }
  const wake = () => { awake = performance.now(); ask() }
  const frame = now => {
    asked = 0
    if (document.hidden || gl.isContextLost()) return
    const moves = moving(), recent = now - awake < 300
    if (moves || recent) ask()
    if (!recent && now - drawn < 30) return
    const passed = Math.min(0.1, (now - last) / 1000), target = aim().horizon
    last = drawn = now
    horizon = moves ? horizon + (target - horizon) * (1 - Math.exp(-passed * 4)) : target
    if (moves) {
      clock += passed
      owed = advance(owed + passed * STEPS)
    }
    draw()
  }
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas, density = Math.min(Math.min(devicePixelRatio, 1.5) * scale, Math.sqrt(MAX_PIXELS / (w * h)))
    canvas.width = Math.max(1, w * density)
    canvas.height = Math.max(1, h * density)
    wake()
  }
  const spot = ({ x, y }) => {
    const reach = 1 / Math.max(0.05, y - horizon)
    return [(x - 0.5) * canvas.clientWidth / canvas.clientHeight * reach / SPAN + 0.5, (LENS * reach - NEAR) / SPAN]
  }
  const drop = (force, size, { at = aim(), turn, hoop, rings = 1 } = {}) => {
    if (!moving() || document.hidden || drops.length > 60) return
    const [x, y] = spot(at), angle = turn * 2 * Math.PI
    const place = turn === undefined ? [x, y] : [x + Math.sin(angle) * 0.07, y + Math.cos(angle) * 0.07]
    for (let i = 0; i < rings; i++) drops.push({ place, force: force * 0.8 ** i, size, hoop: hoop && 0.07 }, ...rings > 1 ? Array(13).fill({}) : [])
    ask()
  }

  resize()
  for (let i = 0; i < 7; i++) {
    drops.push({ place: spot(aim()), force: 3, size: 3 })
    advance(15)
  }
  let cost = 0
  for (let i = 0; i < 2; i++) {
    const from = performance.now()
    draw()
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    cost = performance.now() - from
  }
  if (cost > HOPELESS_MS) {
    canvas.hidden = true
    return gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  scale = Math.max(0.5, Math.min(1, Math.sqrt(SLOW_MS / cost)))
  addEventListener('resize', resize)
  document.addEventListener('visibilitychange', wake)
  canvas.addEventListener('webglcontextlost', () => { canvas.hidden = true })
  resize()
  return { drop, wake }
}
