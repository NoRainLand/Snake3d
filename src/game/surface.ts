import { GRID_SIZE, HALF } from './constants'
import type { Vec3 } from './types'

type Axis = 'x' | 'y' | 'z'
const AXES: Axis[] = ['x', 'y', 'z']

/** 自由坐标格子中心的最大绝对值：半整数（-7.5..7.5），使网格对称居中于面中心 */
const CELL_HALF = HALF - 0.5

/** 立方体 6 个面的法线 */
export const NORMALS: Vec3[] = [
  { x: 1, y: 0, z: 0 },
  { x: -1, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: -1, z: 0 },
  { x: 0, y: 0, z: 1 },
  { x: 0, y: 0, z: -1 },
]

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function neg(a: Vec3): Vec3 {
  return { x: -a.x, y: -a.y, z: -a.z }
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function axis(a: Axis, sign: 1 | -1): Vec3 {
  const v = { x: 0, y: 0, z: 0 }
  v[a] = sign
  return v
}

/** 两个格子是否相同 */
export function sameCell(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z
}

/** 返回点所在表面的法线（恰有一个坐标绝对值 = HALF；棱上点取第一个匹配） */
export function faceNormal(p: Vec3): Vec3 {
  for (const a of AXES) {
    if (p[a] === HALF) return axis(a, 1)
    if (p[a] === -HALF) return axis(a, -1)
  }
  throw new Error('非表面点: ' + JSON.stringify(p))
}

/**
 * 返回点所在面的法线；若点位于棱上（同时属于两个面），
 * 用前进方向消解歧义（蛇的方向必垂直于所在面法线）。
 */
export function faceNormalForDir(p: Vec3, d: Vec3): Vec3 {
  const candidates: Vec3[] = []
  for (const a of AXES) {
    if (p[a] === HALF) candidates.push(axis(a, 1))
    if (p[a] === -HALF) candidates.push(axis(a, -1))
  }
  if (candidates.length === 1) return candidates[0]
  const found = candidates.find(c => dot(c, d) === 0)
  if (found) return found
  throw new Error('无法确定所在面: ' + JSON.stringify(p) + ' dir=' + JSON.stringify(d))
}

/**
 * 左转（←）：蛇头左侧 = 绕面法线旋转 90°
 * 蛇"上" = 面法线 n，蛇"前" = d → 左转 d' = n × d
 */
export function turnLeft(p: Vec3, d: Vec3): Vec3 {
  return cross(faceNormalForDir(p, d), d)
}

/**
 * 右转（→）：蛇头右侧 = 前进 × 法线
 * 右转 d' = d × n
 */
export function turnRight(p: Vec3, d: Vec3): Vec3 {
  return cross(d, faceNormalForDir(p, d))
}

/**
 * 在表面上移动一格。
 * 若跨棱，返回新位置与新方向（位置/方向随旋转进入相邻面）。
 * 格子中心为半整数（±7.5..±0.5），法线坐标在壳 ±8。
 */
export function moveOnSurface(p: Vec3, d: Vec3): { pos: Vec3; dir: Vec3 } {
  const p2 = add(p, d)
  const n = faceNormalForDir(p, d)
  // 只检查自由坐标轴（跳过法线轴：法线坐标 ±HALF 是合法的表面坐标）
  for (const a of AXES) {
    if (n[a] !== 0) continue
    if (p2[a] > CELL_HALF || p2[a] < -CELL_HALF) {
      // 越界 → 跨棱
      const newPos = { ...p2 }
      newPos[a] = p2[a] > 0 ? HALF : -HALF // 越界坐标钳制到壳 ±8
      // 原法线轴坐标 → 新面第一行中心（±CELL_HALF），其他自由坐标保持
      const nAxis = AXES.find(ax => n[ax] !== 0)!
      newPos[nAxis] = n[nAxis] > 0 ? CELL_HALF : -CELL_HALF
      // 新方向 = 原法线反向
      const newDir = neg(n)
      return { pos: newPos, dir: newDir }
    }
  }
  return { pos: p2, dir: d }
}

/** 根据面法线与自由坐标索引 (u,v)（范围 -HALF..HALF-1，即 -8..7）构造表面点（中心半整数） */
export function facePoint(n: Vec3, u: number, v: number): Vec3 {
  if (n.x !== 0) return { x: n.x * HALF, y: u + 0.5, z: v + 0.5 }
  if (n.y !== 0) return { x: u + 0.5, y: n.y * HALF, z: v + 0.5 }
  return { x: u + 0.5, y: v + 0.5, z: n.z * HALF }
}

/** 随机生成一个未被占用的表面空格 */
export function randomSurfaceCell(occupied: Vec3[]): Vec3 {
  const rand = () => Math.floor(Math.random() * GRID_SIZE) - HALF
  for (let attempt = 0; attempt < 1000; attempt++) {
    const n = NORMALS[Math.floor(Math.random() * NORMALS.length)]
    const cell = facePoint(n, rand(), rand())
    if (!occupied.some(c => sameCell(c, cell))) return cell
  }
  // 兜底：线性扫描所有面
  for (const n of NORMALS) {
    for (let u = -HALF; u < HALF; u++) {
      for (let v = -HALF; v < HALF; v++) {
        const cell = facePoint(n, u, v)
        if (!occupied.some(c => sameCell(c, cell))) return cell
      }
    }
  }
  throw new Error('表面已满，无法生成食物')
}

/**
 * 撞自己判定。
 * @param keepTail 本轮是否增长（吃到食物时尾不移除，尾也算占用）
 */
export function isSelfCollision(body: Vec3[], newHead: Vec3, keepTail: boolean): boolean {
  const occupied = keepTail ? body.length : body.length - 1
  for (let i = 0; i < occupied; i++) {
    if (sameCell(body[i], newHead)) return true
  }
  return false
}
