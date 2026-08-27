/** 立方体每个面的网格边长（每面 16×16） */
export const GRID_SIZE = 16

/** 立方体半边长：壳在 ±8，每个面上的格子自由坐标范围 -8..7 */
export const HALF = GRID_SIZE / 2

/** 初始蛇身长度 */
export const INITIAL_SNAKE_LENGTH = 3

/** 基础 tick 间隔（ms）——蛇刚出生时的速度 */
export const BASE_TICK_INTERVAL = 300

/** 最小 tick 间隔（ms）——速度上限 */
export const MIN_TICK_INTERVAL = 120

/** 按住空格加速时 tick 间隔乘数（<1 = 更快，如 0.5 = 2 倍速） */
export const BOOST_FACTOR = 0.5

/** 每增长一节缩短的 tick 间隔（ms），蛇越长越快 */
export const SPEED_UP_PER_CELL = 5

/** 蛇头半径 */
export const HEAD_RADIUS = 0.45
/** 蛇身半径 */
export const BODY_RADIUS = 0.38
/** 食物半径 */
export const FOOD_RADIUS = 0.35
