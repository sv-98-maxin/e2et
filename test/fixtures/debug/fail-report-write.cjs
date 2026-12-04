// 只用于 R06：真实 CLI 在写完 JSON、写 HTML 时模拟磁盘故障。
const fs = require('node:fs');
const write = fs.writeFileSync;
fs.writeFileSync = function (file, ...args) {
  if (String(file).includes('.diagnosis-') && String(file).endsWith('report.html')) throw new Error('synthetic report write failure');
  return write.call(fs, file, ...args);
};
