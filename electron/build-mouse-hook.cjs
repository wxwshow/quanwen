'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const targets = [
  { source: 'MouseHook.cs', output: 'Quanwen.MouseHook.exe', references: [] },
  { source: 'ScreenGrab.cs', output: 'Quanwen.ScreenGrab.exe', references: ['System.Drawing.dll'] },
];

function build() {
  if (process.platform !== 'win32') {
    console.log('Native helper build skipped: Windows only.');
    return;
  }

  const windowsDir = process.env.WINDIR;
  if (!windowsDir) {
    throw new Error('WINDIR is required to locate the Windows .NET Framework compiler.');
  }
  const compiler = ['Framework64', 'Framework']
    .map((framework) => path.join(windowsDir, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe'))
    .find((candidate) => fs.existsSync(candidate));

  if (!compiler) {
    throw new Error('Windows .NET Framework v4.0.30319 C# compiler was not found.');
  }

  const outputDir = path.resolve(__dirname, '..', 'assets');
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  for (const target of targets) {
    const source = path.resolve(__dirname, target.source);
    const output = path.join(outputDir, target.output);
    const sourceTime = Math.max(fs.statSync(source).mtimeMs, fs.statSync(__filename).mtimeMs);
    if (fs.existsSync(output) && fs.statSync(output).mtimeMs >= sourceTime) {
      console.log(target.output + ' is up to date.');
      continue;
    }
    execFileSync(compiler, ['/nologo', '/optimize+', '/target:exe', '/out:' + output, ...target.references.map((name) => '/reference:' + name), source], {
      stdio: 'inherit',
      windowsHide: true,
    });
    console.log('Built ' + output);
  }
}

build();