/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'github-pages' ? '/amt_notebook_project/' : './',
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}));
