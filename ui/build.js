'use strict';

const fs = require('fs');
const path = require('path');
const source = path.join(__dirname, 'web');
const output = path.join(__dirname, 'dist');
fs.mkdirSync(output, { recursive: true });
for (const name of ['index.html', 'app.js', 'style.css']) fs.copyFileSync(path.join(source, name), path.join(output, name));
console.log('NSCC UI build selesai.');
