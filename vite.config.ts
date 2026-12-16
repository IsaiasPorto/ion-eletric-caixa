/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    // O teste do carrossel lê o CSS real (?raw) para travar regressão
    // dos seletores espremidos no mobile.
    css: true,
  },
});
