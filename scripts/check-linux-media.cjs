const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const pkg = require('../package.json');
assert.equal(pkg.build.linux, undefined, 'Windows-only fork must not define Linux AppImage release targets');
assert.equal(pkg.build.mac, undefined, 'Windows-only fork must not define macOS release targets');
console.log('PASS Windows-only package configuration (no Linux/macOS release targets)');
