import { computed, onBeforeUnmount, ref } from 'vue'
import {
  BASE_TICK_INTERVAL,
  BOOST_FACTOR,
  HALF,
  INITIAL_SNAKE_LENGTH,
  MIN_TICK_INTERVAL,
  SPEED_UP_PER_CELL,
} from './constants'
import type { GameStatus, Vec3 } from './types'
import {
  isSelfCollision,
  moveOnSurface,
  randomSurfaceCell,
  sameCell,
  turnLeft as turnLeftOnSurface,
  turnRight as turnRightOnSurface,
} from './surface'

/** 初始蛇身：3 节，位于立方体顶面（y=+8），格子中心半整数，朝 +X */
function initBody(): Vec3[] {
  return [
    { x: 0.5, y: HALF, z: 0.5 },
    { x: -0.5, y: HALF, z: 0.5 },
    { x: -1.5, y: HALF, z: 0.5 },
  ]
}

/**
 * 贪吃蛇核心玩法组合式函数
 * 蛇在立方体【外表面】爬行，跨棱进入相邻面；rAF 驱动 tick，蛇越长越快。
 */
export function useGame() {
  const status = ref<GameStatus>('idle')
  const body = ref<Vec3[]>(initBody())
  /** 前进方向（3D 单位轴向量，始终沿表面） */
  const direction = ref<Vec3>({ x: 1, y: 0, z: 0 })
  const food = ref<Vec3>(randomSurfaceCell(body.value))
  const score = ref(0)
  /** 相机模式：follow=第三人称跟随 / debug=上帝视角调试 */
  const cameraMode = ref<'follow' | 'debug'>('follow')
  /** 是否自动前进（false = 手动步进模式，需按空格 step 前进） */
  const autoAdvance = ref(true)
  /** 加速中（按住空格，仅非调试模式生效） */
  const boost = ref(false)
  /** 待应用的转向输入（覆盖式：只保留最后一次方向操作，不允许无限排队） */
  const pendingTurns: Array<'left' | 'right'> = []

  /** tick 间隔（ms）：蛇越长越快，有下限 */
  const tickInterval = computed(() => {
    const extra = body.value.length - INITIAL_SNAKE_LENGTH
    return Math.max(MIN_TICK_INTERVAL, BASE_TICK_INTERVAL - extra * SPEED_UP_PER_CELL)
  })

  function setTurn(dir: 'left' | 'right') {
    // 只记录最后一次操作：清空旧输入后写入新方向
    pendingTurns.length = 0
    pendingTurns.push(dir)
  }

  function turnLeft() {
    setTurn('left')
  }

  function turnRight() {
    setTurn('right')
  }

  function reset() {
    body.value = initBody()
    direction.value = { x: 1, y: 0, z: 0 }
    score.value = 0
    food.value = randomSurfaceCell(body.value)
    pendingTurns.length = 0
  }

  /** 推进一格（一个 tick）：先消费一个转向输入，再沿表面移动蛇 */
  function step() {
    if (status.value !== 'running') return
    const turn = pendingTurns.shift()
    const head = body.value[0]
    if (turn === 'left') direction.value = turnLeftOnSurface(head, direction.value)
    else if (turn === 'right') direction.value = turnRightOnSurface(head, direction.value)

    const { pos, dir } = moveOnSurface(head, direction.value)
    const willGrow = sameCell(pos, food.value)

    // 撞到自己 → 游戏结束
    if (isSelfCollision(body.value, pos, willGrow)) {
      status.value = 'over'
      return
    }

    // 用新数组替换，确保触发 Vue 响应式更新（蛇身渲染跟随）
    const next = [pos, ...body.value]
    if (!willGrow) next.pop()
    body.value = next
    direction.value = dir
    if (willGrow) {
      score.value += 1
      food.value = randomSurfaceCell(next)
    }
  }

  let raf = 0
  let lastTick = 0

  function loop(time: number) {
    raf = requestAnimationFrame(loop)
    if (status.value !== 'running') return
    // 自动前进模式下按时间推进；手动步进模式（autoAdvance=false）等 step() 手动调用
    if (autoAdvance.value) {
      // 按住空格加速：tick 间隔乘以加速系数（有下限），仅非调试模式
      let interval = tickInterval.value
      if (boost.value && cameraMode.value === 'follow') {
        interval = Math.max(MIN_TICK_INTERVAL * BOOST_FACTOR, interval * BOOST_FACTOR)
      }
      if (time - lastTick >= interval) {
        step()
        lastTick = time
      }
    }
  }

  function start() {
    reset()
    status.value = 'running'
    cameraMode.value = 'follow'
    lastTick = performance.now()
    if (!raf) raf = requestAnimationFrame(loop)
  }

  /** 暂停（仅运行中可暂停） */
  function pause() {
    if (status.value === 'running') status.value = 'paused'
  }

  /** 恢复游戏 */
  function resume() {
    if (status.value === 'paused') {
      status.value = 'running'
      cameraMode.value = 'follow'
    }
  }

  /** 进入调试模式（上帝视角 + 空格手动步进），游戏继续运行 */
  function enterDebug() {
    cameraMode.value = 'debug'
    status.value = 'running'
    autoAdvance.value = false // 关闭自动前进，改用空格手动步进
  }

  /** 退出调试模式，回到第三人称跟随（恢复自动前进） */
  function exitDebug() {
    cameraMode.value = 'follow'
    autoAdvance.value = true
    boost.value = false
  }

  onBeforeUnmount(() => cancelAnimationFrame(raf))

  return {
    status,
    body,
    direction,
    food,
    score,
    tickInterval,
    cameraMode,
    autoAdvance,
    boost,
    turnLeft,
    turnRight,
    step,
    start,
    reset,
    pause,
    resume,
    enterDebug,
    exitDebug,
  }
}

export type GameInstance = ReturnType<typeof useGame>
