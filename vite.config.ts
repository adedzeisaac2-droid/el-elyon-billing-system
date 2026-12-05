import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The production base path is the GitHub repository name so that the built
// site works when served from https://<user>.github.io/<repo>/.
// Override it with VITE_BASE_PATH (for example "/" for a custom domain).
export default defineConfig(({ mode }) => {
  const base =
    process.env.VITE_BASE_PATH ??
    (mode === 'production' ? '/el-elyon-bill-portal/' : '/')

  return {
    base,
    plugins: [react()],
    build: {
      outDir: 'dist',
      sourcemap: false,
    },
    server: {
      port: 5173,
      host: true,
    },
  }
})
