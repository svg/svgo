import path from 'path';
import { fileURLToPath } from 'url';
import * as fs from 'node:fs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import terser from '@rollup/plugin-terser';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgPath = path.join(__dirname, './package.json');
const PKG = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

/**
 * Dependencies that only ship ES modules. They are bundled into the CommonJS
 * build, so it can still be required on Node.js versions without require(esm).
 */
const ESM_ONLY_DEPENDENCIES = ['css-select', 'css-what'];

/** @type {import('@rollup/plugin-terser').Options} */
const terserOptions = {
  compress: {
    defaults: false,
    arrows: true,
    computed_props: true,
    conditionals: true,
    dead_code: true,
    drop_debugger: true,
    evaluate: true,
  },
  mangle: false,
  format: {
    comments: false,
    keep_numbers: true,
    semicolons: false,
    shebang: false,
  },
};

/**
 * @type {import('rollup').RollupOptions[]}
 */
export default [
  {
    input: './lib/svgo-node.js',
    output: {
      file: './dist/svgo-node.cjs',
      format: 'cjs',
      exports: 'named',
    },
    external: [
      'os',
      'fs/promises',
      'url',
      'path',
      ...Object.keys(PKG.dependencies).filter(
        (name) => !ESM_ONLY_DEPENDENCIES.includes(name),
      ),
    ],
    onwarn(warning) {
      throw Error(warning.toString());
    },
    plugins: [nodeResolve(), terser(terserOptions)],
  },
  {
    input: './lib/svgo.js',
    output: {
      file: './dist/svgo.browser.js',
      format: 'esm',
    },
    onwarn(warning) {
      throw Error(warning.toString());
    },
    plugins: [
      nodeResolve({ browser: true, preferBuiltins: false }),
      commonjs(),
      terser(terserOptions),
    ],
  },
];
