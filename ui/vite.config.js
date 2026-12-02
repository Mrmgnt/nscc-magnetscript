const { defineConfig } = require('vite');
const path = require('path');

module.exports = defineConfig({
  root: path.join(__dirname, 'app'),
  publicDir: path.join(__dirname, 'Asset'),
  base: '/',
  build: { outDir: path.join(__dirname, 'dist'), emptyOutDir: true }
});
