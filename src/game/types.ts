/** 三维整数坐标（立方体表面网格点，同时即世界坐标） */
export interface Vec3 {
  x: number
  y: number
  z: number
}

/** 游戏状态 */
export type GameStatus = 'idle' | 'running' | 'paused' | 'over'
