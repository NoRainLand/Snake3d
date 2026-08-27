import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import templateCompilerOptions from '@tresjs/core/template-compiler-options'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(templateCompilerOptions)],
  server: {
    // 允许通过局域网 IP（如 http://192.168.x.x:5173）访问，默认只监听 localhost
    host: true,
  },
})
