<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { TresCanvas } from '@tresjs/core'
import SnakeScene from './components/SnakeScene.vue'
import { useGame } from './game/useGame'

const {
  status,
  body,
  direction,
  food,
  score,
  cameraMode,
  tickInterval,
  turnLeft,
  turnRight,
  step,
  start,
  pause,
  resume,
  enterDebug,
  exitDebug,
  boost,
} = useGame()

function onKey(e: KeyboardEvent) {
  switch (e.key) {
    case 'ArrowLeft':
    case 'a':
    case 'A':
      if (status.value === 'running') turnLeft()
      break
    case 'ArrowRight':
    case 'd':
    case 'D':
      if (status.value === 'running') turnRight()
      break
    case 'Escape':
      e.preventDefault()
      if (status.value === 'running' && cameraMode.value === 'follow') pause()
      else if (status.value === 'paused' && cameraMode.value === 'follow') resume()
      else if (cameraMode.value === 'debug') exitDebug()
      break
    case ' ':
      e.preventDefault()
      // 调试模式：手动步进；非调试模式：按住加速
      if (cameraMode.value === 'debug') step()
      else if (status.value === 'running') boost.value = true
      break
  }
}

function onKeyUp(e: KeyboardEvent) {
  if (e.key === ' ') boost.value = false
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKeyUp)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keyup', onKeyUp)
})
</script>

<template>
  <div class="game-root">
    <TresCanvas clear-color="#0a0a12" window-size>
      <SnakeScene
        :body="body"
        :direction="direction"
        :food="food"
        :camera-mode="cameraMode"
        :tick-interval="tickInterval"
      />
    </TresCanvas>

    <!-- HUD -->
    <div v-if="status !== 'idle'" class="hud">
      <div class="hud-item">分数：{{ score }}</div>
      <div class="hud-item">长度：{{ body.length }}</div>
    </div>

    <!-- 开始菜单 -->
    <div v-if="status === 'idle'" class="overlay start-overlay">
      <div class="start-title">3D 贪吃蛇</div>
      <div class="start-sub">在立方体表面爬行，跨棱翻面，吃到食物不断变长</div>
      <button class="overlay-btn start-btn" @click="start">开始游戏</button>
      <div class="start-controls">
        <div>← → / A D　转向</div>
        <div>ESC　暂停 / 继续</div>
        <div>空格　按住加速 · 调试模式下手动步进</div>
      </div>
    </div>

    <!-- 暂停菜单 -->
    <div v-if="status === 'paused' && cameraMode === 'follow'" class="overlay">
      <div class="overlay-title">已暂停</div>
      <div class="overlay-sub">按 ESC 继续游戏</div>
      <button class="overlay-btn" @click="start">重新开始</button>
      <button class="overlay-btn ghost" @click="enterDebug">调试模式</button>
    </div>

    <!-- 调试模式提示 -->
    <div v-if="cameraMode === 'debug'" class="debug-hint">
      🔍 调试模式 — 自由相机（左键旋转/滚轮缩放/中键平移）+ 空格手动步进，按 ESC 返回
    </div>

    <!-- 游戏结束 -->
    <div v-if="status === 'over'" class="overlay">
      <div class="overlay-title">游戏结束</div>
      <div class="overlay-score">得分 {{ score }} · 长度 {{ body.length }}</div>
      <button class="overlay-btn" @click="start">重新开始</button>
    </div>
  </div>
</template>

<style scoped>
.game-root {
  position: relative;
  width: 100%;
  height: 100%;
}

.hud {
  position: absolute;
  top: 16px;
  left: 16px;
  display: flex;
  gap: 20px;
  color: #fff;
  font-family: system-ui, sans-serif;
  font-size: 18px;
  pointer-events: none;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
}

.overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  background: rgba(10, 10, 18, 0.72);
  color: #fff;
  font-family: system-ui, sans-serif;
}

.overlay-title {
  font-size: 42px;
  font-weight: 700;
}

.overlay-sub {
  font-size: 16px;
  opacity: 0.75;
}

.overlay-score {
  font-size: 22px;
  opacity: 0.9;
}

.overlay-btn {
  padding: 10px 26px;
  font-size: 18px;
  border: none;
  border-radius: 8px;
  background: #4f8cff;
  color: #fff;
  cursor: pointer;
  transition: background 0.15s;
}

.overlay-btn:hover {
  background: #3a78e8;
}

.overlay-btn.ghost {
  background: transparent;
  color: #cfe0ff;
  border: 1px solid #4f8cff66;
}

.overlay-btn.ghost:hover {
  background: #4f8cff22;
}

.start-overlay {
  gap: 18px;
  background: radial-gradient(ellipse at center, rgba(10, 10, 24, 0.6), rgba(10, 10, 18, 0.85));
}

.start-title {
  font-size: 64px;
  font-weight: 800;
  letter-spacing: 4px;
  background: linear-gradient(90deg, #66ccff, #b06ef0);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  text-shadow: 0 0 30px rgba(102, 204, 255, 0.35);
}

.start-sub {
  font-size: 18px;
  opacity: 0.8;
}

.start-btn {
  margin-top: 8px;
  padding: 14px 52px;
  font-size: 22px;
  border-radius: 12px;
  box-shadow: 0 6px 24px rgba(79, 140, 255, 0.35);
}

.start-controls {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 14px;
  color: #9fb6dd;
  opacity: 0.9;
}

.start-controls div {
  text-align: center;
}

.debug-hint {
  position: absolute;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 16px;
  border-radius: 8px;
  background: rgba(10, 10, 18, 0.7);
  border: 1px solid #4f8cff55;
  color: #cfe0ff;
  font-family: system-ui, sans-serif;
  font-size: 14px;
  pointer-events: none;
}
</style>

