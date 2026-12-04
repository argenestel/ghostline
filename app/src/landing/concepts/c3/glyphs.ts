import { GLYPHS, INKS, MAX_COLS, MAX_ROWS, type Stamp } from './weave'

const VERTEX = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec3 ink;
uniform vec2 extent;
uniform float dpr;
flat out vec3 swatch;
void main() {
  gl_Position = vec4(position / extent * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
  gl_PointSize = ceil(ink.z * dpr);
  swatch = vec3(floor(ink.x / 3.), mod(ink.x, 3.), ink.y);
}`
const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D atlas;
flat in vec3 swatch;
out vec4 pixel;
void main() {
  vec2 uv = (swatch.xy + gl_PointCoord) / vec2(${GLYPHS.length}.0, ${INKS.length}.0);
  pixel = texture(atlas, uv);
  pixel.a *= swatch.z;
}`

export function makeGlyphs(gl: WebGL2RenderingContext, atlas: HTMLCanvasElement) {
  function compile(kind: number, source: string) {
    const shader = gl.createShader(kind)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
    gl.deleteShader(shader)
    return null
  }

  const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT)
  const program = gl.createProgram(), buffer = gl.createBuffer(), texture = gl.createTexture()
  const dispose = () => {
    gl.deleteBuffer(buffer)
    gl.deleteTexture(texture)
    gl.deleteProgram(program)
  }
  if (vs && fs && program) {
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
  }
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!vs || !fs || !program || !buffer || !texture || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
    dispose()
    return null
  }

  gl.useProgram(program)
  const extent = gl.getUniformLocation(program, 'extent'), density = gl.getUniformLocation(program, 'dpr')
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  const data = new Float32Array(MAX_COLS * MAX_ROWS * 5)
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0)
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas)
  gl.clearColor(14 / 255, 14 / 255, 13 / 255, 1)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)

  let next = 0
  const stamp: Stamp = (code, ink, x, y, size, alpha) => {
    data[next++] = x
    data[next++] = y
    data[next++] = (code % GLYPHS.length) * 3 + ink
    data[next++] = alpha
    data[next++] = size
  }
  return {
    stamp,
    fit(w: number, h: number, dpr: number) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      gl.uniform2f(extent, w, h)
      gl.uniform1f(density, dpr)
    },
    draw() {
      gl.clear(gl.COLOR_BUFFER_BIT)
      if (!next) return
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, next)
      gl.drawArrays(gl.POINTS, 0, next / 5)
      next = 0
    },
    dispose,
  }
}
