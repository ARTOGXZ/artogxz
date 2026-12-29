'use strict';
// Where Electron's program is: dist/electron on Linux, inside Electron.app on a Mac.
const fs = require('fs');
const path = require('path');

const linux = path.join(__dirname, '..', '..', 'node_modules/electron/dist/electron');
module.exports = fs.existsSync(linux) ? linux : require('electron');
