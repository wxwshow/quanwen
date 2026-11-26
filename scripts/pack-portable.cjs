'use strict';

// 免安装便携版：复用 node_modules 里已有的 Electron 运行时，不需要额外下载任何依赖。
// 输出 release/Quanwen-<版本>-win-x64/，整个文件夹拷走即可运行 Quanwen.exe。
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (process.platform !== 'win32') fail('便携版打包仅支持 Windows。');

let runtime;
try { runtime = path.join(path.dirname(require.resolve('electron/package.json', { paths: [root] })), 'dist'); }
catch { fail('未找到 Electron，请先执行 npm install。'); }
if (!fs.existsSync(path.join(runtime, 'electron.exe'))) fail('Electron 运行时不完整，请重新执行 npm install。');
for (const file of ['dist/index.html', 'assets/Quanwen.MouseHook.exe', 'assets/Quanwen.ScreenGrab.exe']) {
  if (!fs.existsSync(path.join(root, file))) fail(`缺少 ${file}，请先执行 npm run build。`);
}

const out = path.join(root, 'release', `Quanwen-${pkg.version}-win-x64`);
fs.rmSync(out, { recursive: true, force: true, maxRetries: 3 });
fs.cpSync(runtime, out, { recursive: true });
fs.renameSync(path.join(out, 'electron.exe'), path.join(out, 'Quanwen.exe'));
fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });

const appDir = path.join(out, 'resources', 'app');
const copy = (from) => fs.cpSync(path.join(root, from), path.join(appDir, from), { recursive: true });
copy('dist');
copy('assets');
for (const file of fs.readdirSync(path.join(root, 'electron'))) {
  if (file.endsWith('.cjs') && !['dev.cjs', 'build-mouse-hook.cjs'].includes(file)) copy(path.join('electron', file));
}
for (const file of ['providers.json', 'rules.json']) copy(path.join('src', file));
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
  name: pkg.name, version: pkg.version, description: pkg.description, main: pkg.main, license: pkg.license, private: true,
}, null, 2));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
fs.writeFileSync(path.join(out, '使用说明.txt'), [
  '圈问 Quanwen 便携版',
  '',
  '双击 Quanwen.exe 启动，无需安装。整个文件夹可以放到任意位置或 U 盘。',
  '设置与加密后的 API Key 保存在当前 Windows 用户的 %APPDATA% 目录，与文件夹位置无关。',
  '需要 Windows 10/11 x64。',
  '',
  '开源协议：GNU GPL v3.0 or later，完整条款见随附 LICENSE。',
  `源代码与更新：${pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')}`,
  '',
].join('\r\n'));

let bytes = 0;
const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else bytes += fs.statSync(full).size; } };
walk(out);
console.log(`便携版已生成：${path.relative(root, out)}（约 ${Math.round(bytes / 1024 / 1024)} MB）`);
