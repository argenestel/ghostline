import {
  DoubleSide, Mesh, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial,
  Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import { headAt, impactTime, plateGeometry, publicLevels, ribbonGeometry, trigger, triggerTime, veilPanel } from './objects'
import {
  plateFragment, plateVertex, ribbonFragment, ribbonVertex, sealFragment, sealVertex, veilFragment, veilVertex,
} from './shaders'

const smooth = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

export function createVeil(canvas: HTMLCanvasElement, mobile: boolean) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setClearColor(0, 0)

  const camera = new PerspectiveCamera(34, 1.18, .1, 45)
  const scene = new Scene()
  const scatter = new Scene()
  const transmission = new WebGLRenderTarget(1, 1)
  const buffer = new Vector2(), texel = new Vector2()
  const pointer = new Vector2(-20, -20), target = new Vector2()
  const ray = new Vector3(), ndc = new Vector3()
  const make = (
    geometry: Mesh['geometry'], vertexShader: string, fragmentShader: string,
    uniforms: ShaderMaterial['uniforms'], renderOrder: number, world = scene,
  ) => {
    const material = new ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true,
      side: DoubleSide, forceSinglePass: true, depthWrite: false })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = renderOrder
    world.add(mesh)
    return mesh
  }

  const mark = { uHead: { value: 0 }, uFade: { value: 1 } }
  const chart = make(ribbonGeometry(), ribbonVertex, ribbonFragment, mark, 0)
  // Let the metal faces self-occlude, without sorting every ribbon triangle.
  chart.material.depthWrite = true
  scatter.add(new Mesh(chart.geometry, chart.material))

  const cloth = {
    uTime: { value: 0 }, uOpen: { value: 0 }, uPointer: { value: pointer },
    uTransmission: { value: transmission.texture }, uBuffer: { value: buffer }, uTexel: { value: texel },
  }
  make(veilPanel(0, .56, mobile), veilVertex, veilFragment, { ...cloth, uSide: { value: -1 } }, 1)
  make(veilPanel(.56, 1, mobile), veilVertex, veilFragment, { ...cloth, uSide: { value: 1 } }, 1)

  const plates = publicLevels.map((level, i) => {
    const uniforms = { uBreak: { value: 0 }, uEntrance: { value: 1 } }
    const mesh = make(plateGeometry(level, i), plateVertex, plateFragment, uniforms, 2 + i)
    return { mesh, uniforms, impact: impactTime(level) }
  })

  const privateStop = { uStrength: { value: 0 } }
  const level = make(new PlaneGeometry(1.2, .7), sealVertex, /* glsl */ `
    uniform float uStrength;
    varying vec2 vSeal;
    void main() {
      float end = 1. - smoothstep(.42, 1., abs(vSeal.x));
      float edge = smoothstep(.78, .98, abs(vSeal.y));
      gl_FragColor = vec4(.29, .80, .85, uStrength * end * (.16 + .68 * edge));
    }
  `, privateStop, .5)
  level.position.copy(trigger).add(new Vector3(.05, 0, .29))
  level.rotation.x = -Math.PI / 2

  const proof = { uStrength: { value: 0 }, uSweep: { value: 0 } }
  const seal = make(new PlaneGeometry(1.86, 1.86), sealVertex, sealFragment, proof, 4)
  // Project the execution point onto the mouth of the fold; the seal stays
  // registered to the exact price crossing even as the camera drifts.
  seal.material.depthTest = false

  function resize(width: number, height: number, quality = 1) {
    const ratio = Math.min(window.devicePixelRatio || 1, mobile ? 1.2 : 1.4) * quality
    renderer.setDrawingBufferSize(width, height, ratio)
    renderer.getDrawingBufferSize(buffer)
    const scatterScale = .54 * Math.max(.7, quality)
    transmission.setSize(Math.max(1, Math.round(width * scatterScale)), Math.max(1, Math.round(height * scatterScale)))
    texel.set(1 / transmission.width, 1 / transmission.height)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  function draw(elapsed: number, mx = 0, my = 0, engaged = false) {
    const t = elapsed % 10.7
    camera.position.set(.98 + .23 * Math.sin(elapsed * .34) + mx * .35,
      1.98 + .17 * Math.sin(elapsed * .27) + my * .23, 13.65)
    camera.lookAt(.00, .11, 0)
    camera.updateMatrixWorld()
    if (engaged) {
      ray.set(mx, my, .5).unproject(camera).sub(camera.position)
      ray.multiplyScalar((.82 - camera.position.z) / ray.z).add(camera.position)
      pointer.lerp(target.set(ray.x, ray.y), .09)
    } else pointer.lerp(target.set(-20, -20), .035)

    const fire = t - triggerTime
    const peel = smooth(0, .34, fire) * (1 - smooth(1.06, 1.92, fire))
    cloth.uOpen.value = peel
    cloth.uTime.value = elapsed
    mark.uHead.value = headAt(t)
    mark.uFade.value = (1 - smooth(9.47, 10.65, t)) * smooth(0, .63, t)
    for (const { mesh, uniforms, impact } of plates) {
      const age = Math.max(0, t - impact)
      uniforms.uBreak.value = age * 1.19
      uniforms.uEntrance.value = smooth(0, .69, t)
      mesh.visible = age < .8
    }

    level.visible = fire >= 0 && fire < .73
    privateStop.uStrength.value = smooth(0, .19, fire) * (1 - smooth(.35, .73, fire))
    seal.visible = fire >= 0 && fire < 1.88
    if (seal.visible) {
      ndc.copy(trigger).project(camera).unproject(camera).sub(camera.position)
      seal.position.copy(camera.position).addScaledVector(ndc, (1.21 - camera.position.z) / ndc.z)
      seal.quaternion.copy(camera.quaternion)
      proof.uStrength.value = smooth(.05, .24, fire) * (1 - smooth(1.04, 1.88, fire))
      proof.uSweep.value = smooth(0, .38, fire)
      seal.scale.setScalar(.91 + .09 * smooth(0, .48, fire))
    }

    renderer.setRenderTarget(transmission)
    renderer.render(scatter, camera)
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
  }

  return {
    resize, draw,
    dispose() {
      scene.traverse(object => {
        if (object instanceof Mesh) {
          object.geometry.dispose()
          object.material.dispose()
        }
      })
      transmission.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
