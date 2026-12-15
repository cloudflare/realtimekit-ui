import { existsSync, readFileSync } from 'node:fs';
import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';
import { visualizer } from 'rollup-plugin-visualizer';

// `npm run bundle-treemap` sets ANALYZE_BUNDLE. Stencil then writes a source map next to each of
// its chunks, and the visualizer measures how much of dist/esm/loader.js every source file takes.
// A normal build has no source maps.
const isBundleAnalysis = Boolean(process.env.ANALYZE_BUNDLE);

// Gives Rollup the source map of every Stencil chunk. Rollup does not read them by itself.
// The source map comment at the end of a chunk is left out, so that loader.js is the same
// file as in a normal build.
const loadStencilSourceMaps = {
  name: 'load-stencil-source-maps',
  load(chunkFile) {
    if (!existsSync(`${chunkFile}.map`)) return null;
    return {
      code: readFileSync(chunkFile, 'utf8').replace(/(\n\/\/# sourceMappingURL=.*)+\s*$/, ''),
      map: readFileSync(`${chunkFile}.map`, 'utf8'),
    };
  },
};

/** @type {import('rollup').RollupOptions} */
export default {
  input: 'dist/esm/loader.js',
  output: [
    {
      inlineDynamicImports: true,
      file: 'dist/esm/loader.js',
      format: 'esm',
      ...(isBundleAnalysis && {
        // 'hidden' writes loader.js.map and adds no source map comment to loader.js.
        sourcemap: 'hidden',
        plugins: [
          visualizer({
            template: 'raw-data',
            filename: 'tmp/loader-bundle-stats.json',
            sourcemap: true,
          }),
        ],
      }),
    },
    {
      inlineDynamicImports: true,
      file: 'dist/browser.js',
      name: 'RtkUiKit',
      format: 'iife',
      plugins: [terser()],
    },
  ],
  plugins: [...(isBundleAnalysis ? [loadStencilSourceMaps] : []), commonjs(), nodeResolve()],
};
