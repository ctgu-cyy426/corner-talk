'use strict';

/**
 * 生成免安装的 Windows 11 可运行目录：out/CornerTalk-win32-x64/
 * 做法：复制 Electron 运行时 → electron.exe 改名为 CornerTalk.exe →
 * 应用代码与生产依赖放入 resources/app（Electron 的 unpacked app 布局），
 * 这样 app.isPackaged 为 true，登录启动、协议注册等能力与正式打包一致。
 *
 * 运行：npm run package（不需要联网安装额外工具）
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outRoot = path.join(root, 'out');
// 可选参数：输出目录名（默认 CornerTalk-win32-x64）。用于在旧版本仍被运行时另存一份新构建。
const outName = process.argv[2] && /^[\w.-]+$/.test(process.argv[2]) ? process.argv[2] : 'CornerTalk-win32-x64';
const outDir = path.join(outRoot, outName);
const appDir = path.join(outDir, 'resources', 'app');
// Windows 版只面向中文与英文界面，只保留这两个 Chromium 语言包（其余 50 多个各约 0.9MB）。
const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak']);
// dxcompiler.dll（约 25MB）用于 WebGPU/D3D12 着色器编译，本应用只做 2D 界面，
// 实测移除后可正常启动与渲染（ANGLE 默认走 d3dcompiler_47.dll）。
const SKIP_RUNTIME_FILES = new Set(['dxcompiler.dll']);

function copyRecursive(source, target) {
  const stat = fs.statSync(source);
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source)) copyRecursive(path.join(source, entry), path.join(target, entry));
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

function copyDependencyClosure(names, sourceModules, targetModules, seen = new Set()) {
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const source = path.join(sourceModules, name);
    if (!fs.existsSync(source)) throw new Error('缺少依赖：' + name);
    copyRecursive(source, path.join(targetModules, name));
    const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
    copyDependencyClosure(Object.keys(pkg.dependencies || {}), sourceModules, targetModules, seen);
  }
}

function folderSize(target) {
  let total = 0;
  for (const entry of fs.readdirSync(target)) {
    const full = path.join(target, entry);
    const stat = fs.statSync(full);
    total += stat.isDirectory() ? folderSize(full) : stat.size;
  }
  return total;
}

function main() {
  const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(electronDist)) {
    console.error('未找到 Electron 运行时，请先执行 npm install。');
    process.exit(1);
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(appDir, { recursive: true });

  // 1. Electron 运行时（裁剪不需要的语言包与 WebGPU 编译器）
  for (const entry of fs.readdirSync(electronDist)) {
    if (entry === 'resources' || SKIP_RUNTIME_FILES.has(entry)) continue;
    if (entry === 'locales') {
      const localeSource = path.join(electronDist, 'locales');
      const localeTarget = path.join(outDir, 'locales');
      fs.mkdirSync(localeTarget, { recursive: true });
      for (const locale of fs.readdirSync(localeSource)) {
        if (KEEP_LOCALES.has(locale)) fs.copyFileSync(path.join(localeSource, locale), path.join(localeTarget, locale));
      }
      continue;
    }
    copyRecursive(path.join(electronDist, entry), path.join(outDir, entry));
  }
  fs.renameSync(path.join(outDir, 'electron.exe'), path.join(outDir, 'CornerTalk.exe'));
  fs.mkdirSync(path.join(outDir, 'resources'), { recursive: true });
  for (const entry of fs.readdirSync(path.join(electronDist, 'resources'))) {
    if (entry === 'default_app.asar') continue; // 由 resources/app 取代
    copyRecursive(path.join(electronDist, 'resources', entry), path.join(outDir, 'resources', entry));
  }

  // 2. 应用代码
  for (const entry of ['main.js', 'preload.js', 'src', 'resources']) {
    copyRecursive(path.join(root, entry), path.join(appDir, entry));
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const prodPkg = {
    name: pkg.name,
    productName: pkg.productName,
    version: pkg.version,
    description: pkg.description,
    main: pkg.main,
    private: true,
    dependencies: pkg.dependencies,
  };
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n', 'utf8');

  // 3. 生产依赖（markdown-it 及其传递依赖）
  copyDependencyClosure(Object.keys(pkg.dependencies || {}), path.join(root, 'node_modules'), path.join(appDir, 'node_modules'));
  fs.copyFileSync(path.join(electronDist, 'LICENSE'), path.join(outDir, 'LICENSE.electron.txt'));

  console.log('已生成可运行目录：' + outDir);
  console.log('启动方式：双击 CornerTalk.exe（或在终端执行 .\\' + outName + '\\CornerTalk.exe）');
  const totalBytes = folderSize(outDir);
  console.log(`包体积：${(totalBytes / 1024 / 1024).toFixed(1)} MB（已移除多余语言包与 dxcompiler.dll）`);
}

main();
