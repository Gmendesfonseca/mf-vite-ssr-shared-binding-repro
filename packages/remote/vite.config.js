import { federation } from '@module-federation/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'esnext',
    outDir: 'dist',
    // Both build:client and build:ssr write into the same outDir across two
    // separate `vite build` invocations (the standard two-pass Vite SSR
    // pattern). Emptying it before the second pass would delete the first.
    emptyOutDir: false,
  },
  plugins: [
    federation({
      name: 'remote',
      filename: 'remoteEntry.js',
      exposes: {
        './Widget': './src/Widget.js',
      },
      shared: {
        'shared-lib': {
          singleton: true,
        },
      },
      // No TypeScript project in this reproduction; skip .d.ts generation.
      dts: false,
    }),
  ],
});
