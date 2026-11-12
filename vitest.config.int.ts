import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

// test ที่ต้องใช้ SQL Server จริง (คำขอพร้อมกัน ล็อกแถว) — ไม่รันกับ npm test / test:e2e
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.int-spec.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
