import { defineConfig } from 'vite';

// `npm run dev`   -> serves the playground (index.html)
// `npm run build` -> builds the library into dist/
export default defineConfig(({ command }) =>
  command === 'build'
    ? {
        build: {
          lib: { entry: 'src/index.ts', name: 'FluidMarkdown', fileName: 'fluid-markdown', formats: ['es'] },
          rollupOptions: { external: ['marked'] },
        },
      }
    : { server: { open: true } },
);
