<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import * as THREE from 'three'
import { useLoop, useTres } from '@tresjs/core'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { BODY_RADIUS, HALF } from '../game/constants'
import { faceNormal, faceNormalForDir, facePoint, NORMALS } from '../game/surface'
import type { Vec3 } from '../game/types'

const props = defineProps<{
  body: Vec3[]
  direction: Vec3
  food: Vec3
  cameraMode: 'follow' | 'debug'
  tickInterval: number
}>()

const { camera, scene } = useTres()

// ---- 天空盒：巨大内表面盒子 + 渐变着色器（顶部深蓝 → 地平线淡蓝紫 → 下方近黑）+ 星光 ----
const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vDir = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const SKY_FRAGMENT = /* glsl */ `
  varying vec3 vDir;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -1.0, 1.0);
    vec3 zenith = vec3(0.08, 0.14, 0.28);   // 顶部 深蓝
    vec3 horizon = vec3(0.22, 0.26, 0.42);  // 地平线 淡蓝紫
    vec3 nadir = vec3(0.06, 0.08, 0.15);    // 下方 暗蓝紫（过渡色，不过暗）
    vec3 col = mix(nadir, horizon, smoothstep(-0.35, 0.05, h));
    col = mix(col, zenith, smoothstep(0.05, 0.6, h));
    // 星光：仅天空半球（h>0.05），在方向网格上撒稀疏星点
    if (h > 0.05) {
      vec2 cell = floor(dir.xz * 40.0);
      vec2 f = fract(dir.xz * 40.0) - 0.5;
      float star = hash(cell);
      float r = 0.04 + star * 0.10;
      float s = smoothstep(r, 0.0, length(f)) * step(0.9, star);
      col += s * (0.35 + 0.65 * star);
    }
    gl_FragColor = vec4(col, 1.0);
  }
`

// ---- 半透明地砖（6 面 × 16×16，不同面不同颜色，带间隙） ----
const TILE_SIZE = 0.85 // 地砖边长（<1 即留出间隙）
const TILE_OPACITY = 0.35

interface Tile {
  pos: THREE.Vector3
  quat: [number, number, number, number]
  color: string
}

function colorForNormal(n: Vec3): string {
  if (n.x === 1) return '#ff6b6b' // 右面 红
  if (n.x === -1) return '#ffa94d' // 左面 橙
  if (n.y === 1) return '#4f8cff' // 顶面 蓝
  if (n.y === -1) return '#4fbf6e' // 底面 绿
  if (n.z === 1) return '#b06ef0' // 前面 紫
  return '#40d0c0' // 后面 青
}

// 把 from 单位向量可靠地旋转到 to（避免 setFromUnitVectors 在反平行向量时退化产生错误朝向）
function makeQuat(from: THREE.Vector3, to: THREE.Vector3): THREE.Quaternion {
  const axis = new THREE.Vector3().crossVectors(from, to)
  if (axis.lengthSq() < 1e-8) {
    // 平行 → 单位四元数；反平行 → 绕 X 轴旋转 π
    return from.dot(to) > 0
      ? new THREE.Quaternion()
      : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI)
  }
  axis.normalize()
  const angle = Math.acos(THREE.MathUtils.clamp(from.dot(to), -1, 1))
  return new THREE.Quaternion().setFromAxisAngle(axis, angle)
}

// 平面默认法线为 +Z；把 +Z 可靠地旋转到面法线 n
function makeQuatFromNormal(n: Vec3): THREE.Quaternion {
  return makeQuat(new THREE.Vector3(0, 0, 1), new THREE.Vector3(n.x, n.y, n.z))
}

const tiles = computed<Tile[]>(() => {
  const list: Tile[] = []
  for (const n of NORMALS) {
    const color = colorForNormal(n)
    const quat = makeQuatFromNormal(n)
    for (let u = -HALF; u < HALF; u++) {
      for (let v = -HALF; v < HALF; v++) {
        const p = facePoint(n, u, v)
        list.push({
          pos: new THREE.Vector3(p.x, p.y, p.z),
          quat: [quat.x, quat.y, quat.z, quat.w],
          color,
        })
      }
    }
  }
  return list
})

// ---- 蛇身平滑插值（视觉平滑，逻辑仍步进） ----
// 视觉蛇身 = 从"上一逻辑位置"滑向"当前逻辑位置"，时长 = 逻辑 tick 间隔（与逻辑同步、永不跳格）；
// 跨棱时沿棱上拐角走表面路径（不穿进立方体内部）
const renderBody = ref<Vec3[]>(props.body.map(b => ({ ...b })))
let prevBody: Vec3[] = props.body.map(b => ({ ...b })) // 插值起点（上次逻辑位置）
let targetBody = props.body // 插值终点（当前逻辑位置）
let lastTarget = props.body // 检测逻辑 body 引用变化
let smoothStart = 0 // 本次插值开始时间（useLoop elapsed）

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothstep(p: number): number {
  return p * p * (3 - 2 * p)
}

// 表面插值：同面直接直线；跨棱则经过棱上拐角点（沿表面走，不穿进立方体）
function surfaceLerp(from: Vec3, to: Vec3, t: number): Vec3 {
  const nf = faceNormal(from)
  const nt = faceNormal(to)
  let fa: 'x' | 'y' | 'z' = 'x'
  let ta: 'x' | 'y' | 'z' = 'x'
  ;(['x', 'y', 'z'] as const).forEach(a => {
    if (nf[a] !== 0) fa = a
    if (nt[a] !== 0) ta = a
  })
  if (fa === ta) {
    // 同面：直接线性插值
    return {
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      z: lerp(from.z, to.z, t),
    }
  }
  // 跨棱：拐角 = 保持 from 的旧面坐标与公共自由轴，取 to 的新面坐标（即棱上点）
  const corner: Vec3 = { ...from }
  corner[ta] = to[ta]
  if (t < 0.5) {
    const k = t * 2
    return {
      x: lerp(from.x, corner.x, k),
      y: lerp(from.y, corner.y, k),
      z: lerp(from.z, corner.z, k),
    }
  }
  const k = (t - 0.5) * 2
  return {
    x: lerp(corner.x, to.x, k),
    y: lerp(corner.y, to.y, k),
    z: lerp(corner.z, to.z, k),
  }
}

// 推进蛇身平滑插值（每帧调用，用 useLoop 的 elapsed 作为时间轴）
function advanceSmooth(elapsed: number) {
  const target = props.body
  if (target !== lastTarget) {
    // 逻辑前进/生长：起点 = 上次逻辑位置（保证与逻辑同步、无累积误差）
    prevBody = lastTarget.map(b => ({ ...b }))
    targetBody = target
    smoothStart = elapsed
    lastTarget = target
  }
  const duration = Math.max(0.05, (props.tickInterval || 300) / 1000)
  const p = Math.min(1, Math.max(0, (elapsed - smoothStart) / duration))
  const t = smoothstep(p)
  const n = Math.min(prevBody.length, targetBody.length)
  const next: Vec3[] = targetBody.map((tb, i) => {
    if (i >= n) return { ...tb } // 生长出的新尾部节点直接就位
    return surfaceLerp(prevBody[i], tb, t)
  })
  renderBody.value = next
}

// ---- 蛇身沿法线抬升：让蛇身紧贴地砖表面而不穿模（仅渲染位移，逻辑位置不变） ----
// 每个视觉节点沿其【逻辑对应节点】所在面的法线方向抬升固定距离
const SNAKE_LIFT = 0.18 // 抬升距离（略小于蛇身半径 0.38，紧贴地砖、不穿模）

function faceNormalForLogicNode(p: Vec3): Vec3 {
  return faceNormal(p)
}

// 渲染用蛇身位置（已抬升）：renderBody 的第 i 个节点用 props.body 第 i 个逻辑节点的法线抬升
const liftedBody = computed<Vec3[]>(() => {
  const vis = renderBody.value
  return vis.map((v, i) => {
    const logic = props.body[Math.min(i, props.body.length - 1)]
    if (!logic) return { ...v }
    const n = faceNormalForLogicNode(logic)
    return {
      x: v.x + n.x * SNAKE_LIFT,
      y: v.y + n.y * SNAKE_LIFT,
      z: v.z + n.z * SNAKE_LIFT,
    }
  })
})

// 蛇身球体位置（基于抬升后的视觉蛇身）
const bodyPositions = computed(() =>
  liftedBody.value.map(b => new THREE.Vector3(b.x, b.y, b.z)),
)

// ---- 食物：苹果模型（gltf）。苹果模型 +Y（茎）方向 = 所在面法线，使其"立"在表面上 ----
const APPLE_SCALE = 7 // 苹果模型原始约 0.1 单位，放大到直径约 0.7（比食物球略大）
// 苹果以原生 THREE 对象直接加入场景（不用 TresJS primitive，避免响应式代理渲染报错）
let appleObj: THREE.Group | null = null
const applePos = new THREE.Vector3()

// 加载苹果模型
onMounted(() => {
  new GLTFLoader().load(
    '/models/food_apple_01_1k.gltf/food_apple_01_1k.gltf',
    (gltf) => {
      appleObj = gltf.scene
      appleObj.scale.setScalar(APPLE_SCALE)
      scene.value.add(appleObj)
    },
    undefined,
    (err) => console.error('苹果模型加载失败:', err),
  )
})

// ---- 蛇身管状体：平滑曲线(CatmullRom) + TubeGeometry + 顶点颜色渐变（头亮蓝→尾暗绿） ----
const HEAD_COLOR = new THREE.Color('#66ccff')
const TAIL_COLOR = new THREE.Color('#1b5e20')

const snakeGeometry = computed<THREE.TubeGeometry | null>(() => {
  const body = liftedBody.value
  if (body.length < 2) return null
  const points = body.map(b => new THREE.Vector3(b.x, b.y, b.z))
  const curve = new THREE.CatmullRomCurve3(points)
  const tubular = Math.max(16, points.length * 4)
  const geo = new THREE.TubeGeometry(curve, tubular, BODY_RADIUS, 12, false)
  const radial = 12 + 1
  const count = geo.attributes.position.count
  const colors = new Float32Array(count * 3)
  const c = new THREE.Color()
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular
    c.copy(HEAD_COLOR).lerp(TAIL_COLOR, t)
    for (let j = 0; j < radial; j++) {
      const o = (i * radial + j) * 3
      colors[o] = c.r
      colors[o + 1] = c.g
      colors[o + 2] = c.b
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
})

// ---- 第三人称相机：相对蛇头固定偏移 + 平滑插值 ----
const CAM_BACK = 8 // 蛇头后方距离（拉远，让视角更开阔）
const CAM_UP = 4.5 // 沿面法线（上方）抬高
const SMOOTH_SPEED = 8 // 插值速度（越大跟随越快）

// ---- 相机调试模式：轨道相机（Unity 检视风格） ----
// 状态：观察目标点 + 距离 + 水平角(theta) + 仰角(phi)
const debugCam = {
  target: new THREE.Vector3(0, 0, 0),
  dist: 34,
  theta: 0,
  phi: Math.PI / 4,
}
const UP = new THREE.Vector3(0, 1, 0)

// 鼠标视角操作（仅调试模式）：左键=旋转 / 滚轮=缩放 / 中键或 Ctrl+左键=平移（其他键不用）
let dragMode: 'rotate' | 'pan' | null = null
let lastX = 0
let lastY = 0

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function isDebug(): boolean {
  return props.cameraMode === 'debug'
}

function onPointerDown(e: PointerEvent) {
  if (!isDebug()) return
  if (e.button === 1) {
    dragMode = 'pan' // 鼠标中键：平移
  } else if (e.button === 0 && e.ctrlKey) {
    dragMode = 'pan' // Ctrl + 左键：平移
  } else if (e.button === 0) {
    dragMode = 'rotate' // 左键：旋转
  } else {
    return
  }
  lastX = e.clientX
  lastY = e.clientY
  e.preventDefault()
}

function onPointerMove(e: PointerEvent) {
  if (!dragMode) return
  const dx = e.clientX - lastX
  const dy = e.clientY - lastY
  lastX = e.clientX
  lastY = e.clientY

  if (dragMode === 'rotate') {
    debugCam.theta -= dx * 0.005
    debugCam.phi = clamp(debugCam.phi - dy * 0.005, 0.1, Math.PI / 2 - 0.1)
  } else {
    // 平移：按相机朝向把屏幕位移映射到世界，移动观察目标点
    const fwd = new THREE.Vector3(
      Math.sin(debugCam.phi) * Math.sin(debugCam.theta),
      Math.cos(debugCam.phi),
      Math.sin(debugCam.phi) * Math.cos(debugCam.theta),
    )
    const right = new THREE.Vector3().crossVectors(fwd, UP).normalize()
    const upV = new THREE.Vector3().crossVectors(right, fwd)
    const scale = debugCam.dist * 0.0015
    debugCam.target.addScaledVector(right, -dx * scale)
    debugCam.target.addScaledVector(upV, dy * scale)
  }
}

function onPointerUp() {
  dragMode = null
}

function onWheel(e: WheelEvent) {
  if (!isDebug()) return
  const factor = 1 + e.deltaY * 0.001
  debugCam.dist = clamp(debugCam.dist * factor, 5, 120)
  e.preventDefault()
}

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('wheel', onWheel, { passive: false })
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('wheel', onWheel)
})

// 复用临时对象，避免每帧分配
const tmpPos = new THREE.Vector3()
const tmpLook = new THREE.Vector3()
const tmpUp = new THREE.Vector3()
const tmpQuat = new THREE.Quaternion()
const tmpMatrix = new THREE.Matrix4()

// 平滑的相机 up 向量：跨棱时蛇头所在面法线突变，up 平滑过渡以避免相机翻转错乱
const smoothUp = new THREE.Vector3(0, 1, 0)

// 相机指示器（调试模式）：标记"游戏跟随相机"位置，并从相机发射一条指向蛇头的短射线（相机中心朝向永远对着蛇头）
const camIndicator = computed(() => {
  if (props.body.length === 0) return null
  const head = liftedBody.value[0] // 抬升后的视觉蛇头（可能插值中）
  const logicHead = props.body[0] // 逻辑蛇头（始终在表面，用于确定面法线）
  const d = props.direction
  const n = faceNormalForDir(logicHead, d)
  const pos = new THREE.Vector3(
    head.x - d.x * CAM_BACK + n.x * CAM_UP,
    head.y - d.y * CAM_BACK + n.y * CAM_UP,
    head.z - d.z * CAM_BACK + n.z * CAM_UP,
  )
  // 射线方向：从相机位置指向蛇头
  const dir = new THREE.Vector3(head.x - pos.x, head.y - pos.y, head.z - pos.z).normalize()
  // 圆柱长轴（默认 +Y）指向蛇头
  const q = makeQuat(new THREE.Vector3(0, 1, 0), dir)
  const quat: [number, number, number, number] = [q.x, q.y, q.z, q.w]
  return { pos, quat }
})

const { onBeforeRender } = useLoop()

// 事件检测：转向/跨棱（direction 变化）时相机平滑过渡；前进时相机直接锁定（无插值）
const CAM_TRANSITION = 0.35 // 转向/跨棱后平滑过渡时长（秒）
let eventElapsed = -Infinity
let prevDir = { x: 1, y: 0, z: 0 }

onBeforeRender(({ delta, elapsed }) => {
  // 先推进蛇身平滑插值（视觉蛇身与逻辑蛇身同步滑动）
  advanceSmooth(elapsed)

  // 更新苹果位置与朝向：+Y 轴 = 食物所在面法线（"立"在表面上）
  if (appleObj) {
    const f = props.food
    const n = faceNormal(f)
    applePos.set(f.x, f.y, f.z)
    appleObj.position.copy(applePos)
    appleObj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(n.x, n.y, n.z))
  }

  const cam = camera.value
  if (!cam || props.body.length === 0) return

  // 检测转向/跨棱事件：direction 变化（跨棱后方向 = 原法线反向，必然变化）
  const curDir = props.direction
  if (curDir.x !== prevDir.x || curDir.y !== prevDir.y || curDir.z !== prevDir.z) {
    eventElapsed = elapsed
    prevDir = { x: curDir.x, y: curDir.y, z: curDir.z }
  }
  // 前进时 alpha=1（相机严格锁定蛇头）；转向/跨棱后 CAM_TRANSITION 秒内平滑插值；
  // 调试模式（轨道相机）始终平滑
  const smoothAlpha = 1 - Math.exp(-(delta || 0.016) * SMOOTH_SPEED)
  const inTransition = elapsed - eventElapsed < CAM_TRANSITION
  const alpha = props.cameraMode === 'debug' ? smoothAlpha : inTransition ? smoothAlpha : 1

  if (props.cameraMode === 'debug') {
    // 相机调试模式：轨道相机，由 target/theta/phi/dist 决定，支持鼠标旋转/缩放/平移
    tmpPos.set(
      debugCam.target.x + debugCam.dist * Math.sin(debugCam.phi) * Math.sin(debugCam.theta),
      debugCam.target.y + debugCam.dist * Math.cos(debugCam.phi),
      debugCam.target.z + debugCam.dist * Math.sin(debugCam.phi) * Math.cos(debugCam.theta),
    )
    tmpLook.set(debugCam.target.x, debugCam.target.y, debugCam.target.z)
    tmpUp.set(0, 1, 0)
  } else {
    // 第三人称跟随：相机位置锁定【抬升后的视觉蛇头】（插值平滑）；
    // 面法线用【逻辑蛇头】（始终在表面），up 方向跨棱时由 smoothUp 平滑过渡
    const head = liftedBody.value[0]
    const logicHead = props.body[0]
    const d = props.direction
    const n = faceNormalForDir(logicHead, d)
    // 相机位于蛇头后上方（相对蛇固定偏移）
    tmpPos.set(
      head.x - d.x * CAM_BACK + n.x * CAM_UP,
      head.y - d.y * CAM_BACK + n.y * CAM_UP,
      head.z - d.z * CAM_BACK + n.z * CAM_UP,
    )
    // 看向蛇头：相机中心射线永远朝向蛇头
    tmpLook.set(head.x, head.y, head.z)
    // up：跟随蛇头所在面法线（相机姿态与蛇一致，屏幕右=蛇右、无左右镜像），
    // 平滑过渡避免跨棱突变
    tmpUp.set(n.x, n.y, n.z)
    smoothUp.lerp(tmpUp, alpha).normalize()
    tmpUp.copy(smoothUp)
  }

  // 位置平滑插值
  cam.position.lerp(tmpPos, alpha)

  // 朝向：从【当前位置】看向目标（相机始终从自身位置看蛇头，位置与朝向一致，跨棱仅绕单一轴俯仰、无多余旋转）
  tmpMatrix.lookAt(cam.position, tmpLook, tmpUp)
  tmpQuat.setFromRotationMatrix(tmpMatrix)
  // 最短弧修正：dot<0 时取反目标四元数（表示同一旋转，避免 slerp 走长弧翻转）
  if (cam.quaternion.dot(tmpQuat) < 0) {
    tmpQuat.x *= -1
    tmpQuat.y *= -1
    tmpQuat.z *= -1
    tmpQuat.w *= -1
  }
  cam.quaternion.slerp(tmpQuat, alpha)
})
</script>

<template>
  <!-- 灯光 -->
  <TresAmbientLight :intensity="0.7" />
  <TresDirectionalLight :position="[4, 10, 4] as unknown as THREE.Vector3" :intensity="1.4" />

  <!-- 第三人称相机 -->
  <TresPerspectiveCamera :fov="60" />

  <!-- 天空盒：渐变天幕（上蓝下暗）+ 星光，摄像机始终位于其内部 -->
  <TresMesh>
    <TresBoxGeometry :args="[500, 500, 500]" />
    <TresShaderMaterial
      :side="THREE.BackSide"
      :depth-write="false"
      :vertex-shader="SKY_VERTEX"
      :fragment-shader="SKY_FRAGMENT"
    />
  </TresMesh>

  <!-- 立方体线框（16×16×16），蛇在表面爬行 -->
  <TresMesh>
    <TresBoxGeometry :args="[16, 16, 16]" />
    <TresMeshBasicMaterial color="#2a2f45" :wireframe="true" :transparent="true" :opacity="0.6" />
  </TresMesh>

  <!-- 半透明地砖（6 面 × 16×16，不同面不同颜色，带间隙） -->
  <TresMesh v-for="(t, i) in tiles" :key="i" :position="t.pos" :quaternion="t.quat">
    <TresPlaneGeometry :args="[TILE_SIZE, TILE_SIZE]" />
    <TresMeshStandardMaterial
      :color="t.color"
      :transparent="true"
      :opacity="TILE_OPACITY"
      :side="THREE.DoubleSide"
    />
  </TresMesh>

  <!-- 食物：苹果模型（onMounted 手动加入场景，位置/朝向由 onBeforeRender 更新） -->

  <!-- 蛇身（连续管状 + 渐变） -->
  <TresMesh v-if="snakeGeometry" :geometry="snakeGeometry">
    <TresMeshStandardMaterial :vertex-colors="true" :metalness="0.1" :roughness="0.35" />
  </TresMesh>

  <!-- 蛇头（亮蓝球，直径=蛇身，颜色与身体渐变头部一致） -->
  <TresMesh v-if="bodyPositions.length" :position="bodyPositions[0]">
    <TresSphereGeometry :args="[BODY_RADIUS, 24, 24]" />
    <TresMeshStandardMaterial color="#66ccff" :metalness="0.1" :roughness="0.35" />
  </TresMesh>

  <!-- 蛇尾（暗绿球，直径=蛇身，颜色与身体渐变尾部一致） -->
  <TresMesh v-if="bodyPositions.length" :position="bodyPositions[bodyPositions.length - 1]">
    <TresSphereGeometry :args="[BODY_RADIUS, 20, 20]" />
    <TresMeshStandardMaterial color="#1b5e20" :metalness="0.1" :roughness="0.35" />
  </TresMesh>

  <!-- 相机指示器（仅调试模式）：标记"游戏跟随相机"应处的位置与朝向 -->
  <TresMesh
    v-if="cameraMode === 'debug' && camIndicator"
    :position="camIndicator.pos"
    :quaternion="camIndicator.quat"
  >
    <TresCylinderGeometry :args="[0.3, 0.3, 1.4, 16]" />
    <TresMeshStandardMaterial color="#ffd166" emissive="#ffb703" :emissive-intensity="0.6" />
  </TresMesh>
</template>
