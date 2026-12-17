#!/usr/bin/env node
/* 打包"零联网离线包"：工具箱 + node_modules 打成 zip，解压即用。
 * 用法：node pack.js [输出路径]   默认 dist/年会工具箱-离线包.zip
 * 用系统 zip（Info-ZIP）保证中文文件名正确。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = __dirname;
const OUT = process.argv[2] || path.join(ROOT, 'dist', '年会工具箱-离线包.zip');

// 收集要打包的顶层项（排除 dist 和自己生成的临时文件）
const items = fs.readdirSync(ROOT).filter(function (n) {
  return n !== 'dist' && n !== '.git' && !n.startsWith('.');
});
fs.mkdirSync(path.dirname(OUT), { recursive: true });
try { fs.unlinkSync(OUT); } catch (e) {}

const r = spawnSync('zip', ['-q', '-r', OUT, ...items], { cwd: ROOT, encoding: 'utf8' });
if (r.status !== 0) {
  console.error('打包失败:', r.stderr || r.error);
  process.exit(1);
}
const size = fs.statSync(OUT).size;
console.log('已打包:', OUT);
console.log('大小:', (size / 1024 / 1024).toFixed(2) + ' MB | 顶层项:', items.length);
console.log('离线包用法：解压 → 双击「启动.bat」(Windows) 或「启动.command」(Mac) → 浏览器自动打开');
