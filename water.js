const CELLS = 384, SPAN = 1.25, HOOP = 0.085, STEPS = 120, MAX_PIXELS = 2_100_000, SLOW_MS = 9, HOPELESS_MS = 45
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
  vec2 edge = max(abs(at - .5) - .4, 0.) * 10.;
  float calm = 1. - .15 * dot(edge, edge);
  float speed = (c.y + pull * .45) * .9985 * calm;
  float d = abs(length(at - drop.xy) - hoop) * ${CELLS}. / drop.w;
  float height = (c.x + speed) * .9992 * calm + drop.z * (1. - d * d * .5) * exp(-d * d * .5);
  o = vec4(height, speed, e - w, n - s);
}`
const VIEW = `${HEAD}uniform vec2 screen; uniform float time, night;
vec4 cubic(vec2 p) {
  vec2 q = p * ${CELLS}. - .5, f = fract(q), i = q - f + .5, g = 1. - f;
  vec2 a = g * g * g / 6., b = (4. - 6. * f * f + 3. * f * f * f) / 6., d = f * f * f / 6., low = a + b, high = 1. - low;
  vec2 l = (i - 1. + b / low) / ${CELLS}., r = (i + 1. + d / high) / ${CELLS}.;
  return mix(mix(texture(field, r), texture(field, vec2(l.x, r.y)), low.x), mix(texture(field, vec2(r.x, l.y)), texture(field, l), low.x), low.y);
}
void main() {
  vec2 p = (at - .5) * screen / max(screen.x, screen.y), q = p * 5.;
  vec4 wave = cubic(p / ${SPAN} + .5);
  vec2 slope = wave.zw * 1.6 / (1. + wave.x * wave.x * .8);
  for (float i = 1.; i < 5.; i++) {
    q = mat2(.8, .6, -.6, .8) * q * 1.5 + sin(q.yx * 1.3 + time * .13 * i) * .5;
    slope += vec2(cos(q.x + time * .3), cos(q.y - time * .2)) * .012 / i;
  }
  vec3 back = reflect(normalize(vec3(p, -1.)), normalize(vec3(-slope, 1.)));
  float sky = dot(back.xy / max(back.z, .3), vec2(.35, .8)), lit = dot(slope, vec2(-.5, .87));
  lit /= 1. + 2.5 * abs(lit);
  vec3 deep = mix(vec3(.33, .53, .55), vec3(.006, .055, .066), night), mist = mix(vec3(.75, .84, .83), vec3(.08, .23, .24), night);
  vec3 c = mix(deep, mist, smoothstep(-.6, .65, sky));
  c = mix(c, deep * vec3(.22, .45, .48), smoothstep(.02, .3, -lit) * .85);
  c = mix(c, mix(vec3(.74, .86, .85), vec3(.55, .80, .77), night), pow(vec3(smoothstep(0., .22, lit)), vec3(3., 1.9, 2.)));
  o = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9, 78.2))) * 43758.5) - .5) * .012, 1.);
}`

export function fill(canvas, { rest, moving, dark }) {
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
    return values => {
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
  let scale = 1, asked = 0, drawn = 0, awake = 0, last = 0, clock = 0, owed = 0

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
    view({ screen: [canvas.width, canvas.height], time: [clock], night: [+dark()] })
  }
  const ask = () => { asked ||= requestAnimationFrame(frame) }
  const wake = () => { awake = performance.now(); ask() }
  const frame = now => {
    asked = 0
    if (document.hidden || gl.isContextLost()) return
    const moves = moving(), recent = now - awake < 300
    if (moves || recent) ask()
    if (!recent && now - drawn < 30) return
    const passed = Math.min(0.1, (now - last) / 1000)
    last = drawn = now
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
  const cell = ({ x, y }) => {
    const { clientWidth: w, clientHeight: h } = canvas, across = Math.max(w, h) * SPAN
    return [(x - w / 2) / across + 0.5, (h / 2 - y) / across + 0.5]
  }
  const pour = (at, force, size, { turn, hoop, rings = 1 } = {}) => {
    const [x, y] = cell(at), angle = turn * 2 * Math.PI
    const place = turn === undefined ? [x, y] : [x + Math.sin(angle) * HOOP, y + Math.cos(angle) * HOOP]
    for (let i = 0; i < rings; i++) drops.push({ place, force: force * 0.7 ** i, size, hoop: hoop && HOOP }, ...rings > 1 ? Array(11).fill({}) : [])
  }
  const drop = (...fall) => { if (moving() && !document.hidden && drops.length <= 60) pour(...fall) }

  resize()
  for (let i = 0; i < 4; i++) {
    pour(rest(), 5, 2.3, { rings: 3 })
    advance(108)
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
