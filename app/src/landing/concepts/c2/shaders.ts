// The curtain is cut into two panels with coincident selvedges at u=.56.
// All folds (including the opening) are deformations of the same woven surface.
export const veilVertex = /* glsl */ `
  uniform float uTime, uOpen, uSide;
  uniform vec2 uPointer;
  varying vec2 vCloth;
  varying vec3 vPoint, vNormal;

  vec3 drape(vec2 st) {
    float u = st.x, v = st.y, t = uTime;
    float top = 1.16 + 2.25 * sin(u * 1.89) + .23 * sin(u * 7. + .1) - .66 * pow(max(0., u), 6.);
    float hem = -1.87 - 1.13 * u - .24 * sin(u * 8.2);
    float y = mix(hem, top, v) + .13 * sin(u * 29. + v * 3. + t * .4) * pow(abs(v * 2. - 1.), 3.);
    float x = -2.46 + 5.82 * u + (.78 - 1.19 * u) * sin(v * 3.14159) + .38 * (v - .5);
    x += .15 * sin(v * 3.8 + u * 9.1 - t * .62) * (1. - v);
    float sweep = u + .102 * sin(v * 3.4 + u * 2.1) - .066 * v;
    float pleat = sin(32. * sweep + .57 * sin(v * 5.1 - t * .54));
    float fold = .53 * sin(13.7 * sweep - .34 + .43 * sin(t * .48 + v * 2.8))
      + (.20 + .18 * (1. - v)) * pleat + .076 * sin(65. * sweep + v * 4. + t * .47);
    float z = .92 + fold + .22 * sin(v * 3. + u * 5. - t * .61) + .16 * sin(v * 7. + u * 10. + t * .8);
    vec2 delta = vec2(x, y) - uPointer;
    z += .30 * exp(-.64 * dot(delta, delta));

    // Pull each selvedge aside just at execution. The ends stay sewn together.
    vec2 fromSlit = vec2((y + 1.33) * .98, (u - .56) * 9.);
    float slit = exp(-dot(fromSlit, fromSlit)) * smoothstep(0., .15, v);
    x += uSide * .90 * uOpen * slit;
    z += .34 * uOpen * slit;
    return vec3(x, y, z);
  }

  void main() {
    vec2 st = vec2(uv.x, uv.y);
    vec3 p = drape(st);
    vec3 du = drape(st + vec2(.0005, 0.)) - p;
    vec3 dv = drape(st + vec2(0., .0005)) - p;
    vNormal = normalize(cross(du, dv));
    vPoint = p;
    vCloth = st;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  }
`

export const veilFragment = /* glsl */ `
  uniform sampler2D uTransmission;
  uniform vec2 uBuffer, uTexel;
  uniform float uOpen;
  varying vec2 vCloth;
  varying vec3 vPoint, vNormal;

  float ridges(float x) {
    float a = max(fwidth(x), .001);
    float d = abs(fract(x + .5) - .5);
    return (1. - smoothstep(.08 - .02, .08 + a, d)) * (1. - smoothstep(.32, .72, a));
  }

  void main() {
    float u = vCloth.x, v = vCloth.y;
    vec3 V = normalize(cameraPosition - vPoint);
    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) N = -N;
    float grazing = pow(1. - abs(dot(N, V)), 2.8);
    vec3 L = normalize(vec3(-3., 4.5, 3.2));
    vec3 H = normalize(L + V);
    float key = max(0., dot(N, L));
    float satin = pow(max(0., dot(N, H)), 16.);
    float rim = grazing * smoothstep(-.2, .8, dot(N, normalize(vec3(1., .8, -.24))));
    float lamp = .55 + .45 * exp(-.11 * dot(vPoint.xy - vec2(.2, 1.1), vPoint.xy - vec2(.2, 1.1)));

    float warp = ridges(u * 198.);
    float weft = ridges(v * 163. + .16 * sin(u * 310.));
    float ribs = ridges(u * 38.);
    float hem = min(min(u, 1. - u), min(v, 1. - v));
    float selvage = (1. - smoothstep(.0011, .0042, hem)) * (.35 + .65 * key);
    float stitch = 1. - smoothstep(.001, .003, abs(hem - .011));
    stitch *= .5 + .5 * sin((v + u) * 730.);
    float seam = 1. - smoothstep(.0008, .003, abs(u - .56));
    float opening = seam * uOpen * exp(-1.15 * (vPoint.y + 1.33) * (vPoint.y + 1.33));

    vec3 coal = vec3(.069, .074, .072);
    vec3 silk = vec3(.62, .60, .54);
    vec3 cyan = vec3(.20, .64, .71);
    vec3 col = mix(coal, silk, lamp * (.095 + key * .43 + satin * .26));
    col += cyan * (rim * .44 + selvage * .51 + opening * .83);
    col += silk * (.062 * warp + .037 * weft + .047 * ribs + stitch * .065);
    col *= .84 + .16 * smoothstep(0., .5, v);

    // A low-resolution capture of the mark behind the cloth. Sample a small
    // scatter kernel in screen space rather than blurring the whole scene.
    vec2 coord = gl_FragCoord.xy / uBuffer + N.xy * .0015;
    vec4 through = texture2D(uTransmission, coord) * .32;
    through += texture2D(uTransmission, coord + vec2(1.25, .95) * uTexel) * .17;
    through += texture2D(uTransmission, coord + vec2(-1.25, -.95) * uTexel) * .17;
    through += texture2D(uTransmission, coord + vec2(-.7, 1.7) * uTexel) * .17;
    through += texture2D(uTransmission, coord + vec2(.7, -1.7) * uTexel) * .17;
    col += through.rgb * .14;
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    col += (grain - .5) * .026;
    float alpha = .981 - .125 * grazing - .16 * (1. - smoothstep(0., .028, hem));
    gl_FragColor = vec4(col, alpha);
  }
`

export const ribbonVertex = /* glsl */ `
  attribute float aIndex, aFacet;
  varying float vIndex, vFacet;
  void main() {
    vIndex = aIndex;
    vFacet = aFacet;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`

export const ribbonFragment = /* glsl */ `
  uniform float uHead, uFade;
  varying float vIndex, vFacet;
  void main() {
    if (vIndex > uHead) discard;
    float trail = smoothstep(.8, 3.9, vIndex);
    float tip = 1. - smoothstep(.0, 1.7, uHead - vIndex);
    vec3 metal = mix(vec3(.30,.27,.23), vec3(.82,.77,.67), vFacet);
    metal = mix(metal, vec3(.90,.85,.74), tip * .4);
    gl_FragColor = vec4(metal, uFade * trail);
  }
`

export const plateVertex = /* glsl */ `
  uniform float uBreak, uEntrance;
  attribute vec3 aPivot, aKick, aBary;
  varying vec3 vBary;
  varying vec2 vUv;
  void main() {
    float k = uBreak;
    vec3 p = position - aPivot;
    float a = k * aKick.z * 2.8;
    p.xy = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xy;
    p.z += p.x * sin(a * 1.3);
    p += aPivot + vec3(aKick.x * k, aKick.y * k - .83 * k * k, aKick.z * k);
    p.z += (1. - uEntrance) * .38;
    vBary = aBary;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  }
`

export const plateFragment = /* glsl */ `
  uniform float uBreak, uEntrance;
  varying vec3 vBary;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv;
    vec2 d = min(uv, 1. - uv);
    float border = 1. - min(smoothstep(0., fwidth(uv.x) * 1.35, d.x), smoothstep(0., fwidth(uv.y) * 1.35, d.y));
    vec3 aa = smoothstep(vec3(0.), fwidth(vBary) * 1.1, vBary);
    float broken = smoothstep(.015, .16, uBreak);
    float crack = (1. - min(min(aa.x, aa.y), aa.z)) * broken;
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    float alpha = (.22 + .40 * border + .28 * crack + .13 * broken) * (1. - smoothstep(.19, .91, uBreak)) * uEntrance;
    gl_FragColor = vec4(vec3(.91, .41, .39) + (grain - .5) * .12, alpha);
  }
`

export const sealVertex = /* glsl */ `
  varying vec2 vSeal;
  void main() {
    vSeal = uv * 2. - 1.;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`

export const sealFragment = /* glsl */ `
  uniform float uStrength, uSweep;
  varying vec2 vSeal;

  float stroke(float d, float w) {
    return 1. - smoothstep(w - fwidth(d) * .5, w + fwidth(d) * .5, d);
  }
  float line(vec2 p, vec2 a, vec2 b) {
    vec2 ba = b-a;
    return length(p-a-ba*clamp(dot(p-a,ba)/dot(ba,ba),0.,1.));
  }
  void main() {
    vec2 p = vSeal;
    float r = length(p);
    float ring = stroke(abs(r - .655), .014);
    float inner = stroke(abs(r - .564), .006);
    float angle = atan(p.y, p.x + .00001);
    ring *= smoothstep(-.17, .02, uSweep * 6.48 - angle - 3.14159);
    float ticks = step(.991, cos(angle * 4.)) * stroke(abs(r - .715), .035);
    vec2 h = vec2(abs(p.x), p.y);
    float arch = p.y > .095 ? abs(length(p - vec2(0., .095)) - .133)
      : line(h, vec2(.133, .095), vec2(.252, -.228));
    float glyph = max(stroke(arch, .022), stroke(line(h, vec2(.224, -.055), vec2(.342, -.055)), .013));
    float core = max(max(ring, inner * .43), max(ticks * .63, glyph * .96));
    float shoulder = (r - .57) * 5.;
    float haze = .24 * exp(-shoulder * shoulder) + .28 * (1. - smoothstep(.33, .66, r));
    float pulse = stroke(abs(r - mix(.55, .97, uSweep)), .013) * (1. - uSweep) * .45;
    gl_FragColor = vec4(mix(vec3(.075,.43,.47), vec3(.55,.90,.92), core), (core + haze + pulse) * uStrength);
  }
`
