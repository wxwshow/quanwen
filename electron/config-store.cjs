'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 配置文件读写：所有保存操作串行执行，每次写入使用独立临时文件，再原子替换。
function createConfigStore(filePath) {
  let queue = Promise.resolve();
  let counter = 0;

  async function write(data) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${++counter}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
      for (let attempt = 0; ; attempt++) {
        try { await fs.rename(tmp, filePath); break; }
        catch (error) {
          // Windows 上杀毒或索引服务短暂占用文件时 rename 会报 EPERM/EBUSY，稍等重试。
          if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
          await delay(40 * (attempt + 1));
        }
      }
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  }

  return {
    path: filePath,
    read: async () => JSON.parse(await fs.readFile(filePath, 'utf8')),
    write,
    // 让“读取当前状态 → 校验 → 写盘 → 更新内存”整体互斥，避免两次保存交错覆盖。
    exclusive(task) {
      const run = queue.then(task);
      queue = run.catch(() => {});
      return run;
    },
  };
}

module.exports = { createConfigStore };
