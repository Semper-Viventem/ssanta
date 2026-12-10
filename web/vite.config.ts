import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const DEV_SERVER_PORT = 5173;
const DEFAULT_API_PROXY_TARGET = 'http://127.0.0.1:3001';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const apiProxyTarget = env['VITE_API_PROXY_TARGET'] || DEFAULT_API_PROXY_TARGET;

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: DEV_SERVER_PORT,
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
