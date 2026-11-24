'use strict';

const { spawn } = require('node:child_process');

// 常驻原生 GDI 截屏组件的进程管理。协议：stdin 发送 "grab x y w h quality"，
// stdout 回传 "ok <bytes>\n" 加 JPEG 字节；任何失败都返回 null，由调用方回退 desktopCapturer。
function createScreenGrab(executable) {
  let child = null;
  let ready = false;
  let job = null;

  const failJob = (message) => {
    if (!job) return;
    clearTimeout(job.timer);
    const current = job; job = null;
    current.reject(new Error(message));
  };

  function stop() {
    const proc = child;
    child = null; ready = false;
    failJob('截屏组件已停止。');
    proc?.kill();
  }

  async function start() {
    if (child || process.platform !== 'win32') return;
    const proc = spawn(executable, [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child = proc;
    let pending = Buffer.alloc(0);
    let settle;
    const started = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    const timeout = setTimeout(() => { if (child === proc) stop(); settle.reject(new Error('截屏组件初始化超时。')); }, 5000);
    // 组件意外退出后写 stdin 会触发 EPIPE；不监听会让主进程抛出未捕获异常。
    proc.stdin.on('error', () => { if (child === proc) stop(); });
    proc.stdout.on('data', (chunk) => {
      if (child !== proc) return;
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (job && job.bytes != null) {
          if (pending.length < job.bytes) break;
          const data = Buffer.from(pending.subarray(0, job.bytes));
          pending = pending.subarray(job.bytes);
          const current = job; job = null; clearTimeout(current.timer);
          current.resolve(data);
          continue;
        }
        const index = pending.indexOf(10);
        if (index < 0) break;
        const line = pending.subarray(0, index).toString('utf8').trim();
        pending = pending.subarray(index + 1);
        if (line === 'ready') { ready = true; clearTimeout(timeout); settle.resolve(); }
        else if (line.startsWith('ok ') && job) {
          const bytes = Number(line.slice(3));
          if (!Number.isInteger(bytes) || bytes < 1 || bytes > 64 * 1024 * 1024) { failJob('截屏数据无效。'); stop(); return; }
          job.bytes = bytes;
        } else if (line.startsWith('error:')) {
          clearTimeout(timeout); settle.reject(new Error('截屏组件启动失败。')); failJob('截屏失败。');
        }
      }
    });
    proc.on('error', () => { clearTimeout(timeout); settle.reject(new Error('截屏组件不可用。')); if (child === proc) stop(); });
    proc.on('exit', () => {
      clearTimeout(timeout);
      if (child === proc) { child = null; ready = false; failJob('截屏组件已退出。'); }
      settle.reject(new Error('截屏组件已退出。'));
    });
    await started;
  }

  // rect 为物理像素坐标（虚拟桌面坐标系）。
  async function grab(rect, quality = 90) {
    if (!child) start().catch(() => {});
    if (!ready || !child || job) return null;
    const current = {};
    const result = new Promise((resolve, reject) => { current.resolve = resolve; current.reject = reject; });
    current.timer = setTimeout(() => {
      // 旧版本这里引用了未定义的 reject，超时会抛出异常并让圈选永久卡住。
      if (job === current) { job = null; stop(); }
      current.reject(new Error('截屏超时。'));
    }, 3000);
    job = current;
    try {
      child.stdin.write(`grab ${Math.round(rect.x)} ${Math.round(rect.y)} ${Math.round(rect.width)} ${Math.round(rect.height)} ${quality}\n`);
      return await result;
    } catch { return null; }
    finally { if (job === current) { clearTimeout(current.timer); job = null; } }
  }

  return { start, stop, grab, get ready() { return ready; } };
}

module.exports = { createScreenGrab };
