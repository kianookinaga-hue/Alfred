class AlfredMicWorklet extends AudioWorkletProcessor {
  constructor({ processorOptions } = {}) {
    super();
    this.frameSize = Math.max(128, Number(processorOptions?.frameSize) || 1024);
    this.pool = [];
    this.frame = this.acquire();
    this.offset = 0;
    this.active = true;
    this.port.onmessage = event => {
      const msg = event.data;
      if (msg === "stop" || msg?.type === "stop") {
        this.active = false;
        this.pool.length = 0;
      } else if (msg?.type === "recycle" && msg.buffer instanceof ArrayBuffer && msg.buffer.byteLength === this.frameSize * 4) {
        if (this.pool.length < 4) this.pool.push(new Float32Array(msg.buffer));
      }
    };
  }
  acquire() {
    return this.pool.length ? this.pool.pop() : new Float32Array(this.frameSize);
  }
  process(inputs) {
    if (!this.active) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    let i = 0;
    while (i < channel.length) {
      const count = Math.min(this.frameSize - this.offset, channel.length - i);
      this.frame.set(channel.subarray(i, i + count), this.offset);
      this.offset += count;
      i += count;
      if (this.offset === this.frameSize) {
        const ready = this.frame;
        this.port.postMessage(ready, [ready.buffer]);
        this.frame = this.acquire();
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("alfred-mic", AlfredMicWorklet);
