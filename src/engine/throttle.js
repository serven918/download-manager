'use strict';

// 令牌桶限速器：所有下载线程共享一个实例，实现全局限速。
// rate 单位为 字节/秒，0 表示不限速。
class Throttle {
  constructor(rate = 0) {
    this.setRate(rate);
  }

  setRate(rate) {
    this.rate = Math.max(0, Number(rate) || 0);
    this.tokens = Math.min(this.rate, 256 * 1024);
    this.last = Date.now();
  }

  async consume(bytes) {
    if (!this.rate) return;
    const now = Date.now();
    this.tokens = Math.min(this.rate, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    this.tokens -= bytes;
    if (this.tokens < 0) {
      const waitMs = (-this.tokens / this.rate) * 1000;
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

module.exports = { Throttle };
