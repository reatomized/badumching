import * as THREE from 'three'
import { THEMES } from './celebration'

/** A finite, seeded shower of spinning foil and soft sparks. No persistent render loop. */
export function createCelebration(canvas: HTMLCanvasElement, theme: number, seed: number) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
  camera.position.z = 12
  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight)
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)
  let state = seed >>> 0
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296 }
  const geometry = new THREE.PlaneGeometry(1, 1)
  const materials = THEMES[theme].colors.map((color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true }))
  const particles = Array.from({ length: window.innerWidth < 600 ? 140 : 240 }, (_, i) => {
    const mesh = new THREE.Mesh(geometry, materials[i % materials.length])
    const side = i % 2 ? 1 : -1
    const spark = i % 3 === 0
    mesh.scale.set(spark ? 0.022 : 0.055 + random() * 0.055, spark ? 0.12 : 0.04 + random() * 0.08, 1)
    const x = side * Math.min(camera.aspect * 4.6, 7)
    const velocity = new THREE.Vector3(-side * (1.2 + random() * 3.4), 3.4 + random() * 4.6, (random() - 0.5) * 2)
    const delay = random() * 0.75
    const spin = (random() - 0.5) * 8
    scene.add(mesh)
    return { mesh, x, velocity, delay, spin, spark }
  })
  let frame = 0
  const start = performance.now()
  const render = (now: number) => {
    const elapsed = (now - start) / 1000
    for (const p of particles) {
      const t = elapsed - p.delay
      p.mesh.visible = t >= 0
      if (t < 0) continue
      p.mesh.position.set(p.x + p.velocity.x * t + Math.sin(t * 2 + p.x) * t * 0.16, -2.4 + p.velocity.y * t - 1.6 * t * t, p.velocity.z * t)
      p.mesh.rotation.set(p.spark ? 0 : t * p.spin, p.spark ? 0 : t * 2, t * p.spin * 0.5)
    }
    materials.forEach((m) => { m.opacity = Math.max(0, Math.min(1, (5.8 - elapsed) / 1.5)) })
    renderer.render(scene, camera)
    if (elapsed < 6) frame = requestAnimationFrame(render)
  }
  frame = requestAnimationFrame(render)
  return () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', resize)
    geometry.dispose()
    materials.forEach((m) => m.dispose())
    renderer.dispose()
  }
}
