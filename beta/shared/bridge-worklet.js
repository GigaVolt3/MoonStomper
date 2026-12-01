class MoonBridgeTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.acc = new Float32Array(960);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const len = input[0].length;
    const chs = input.length;
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < chs; c++) s += input[c][i];
      this.acc[this.n++] = s / chs;
      if (this.n === 960) {
        let sum = 0;
        for (let k = 0; k < 960; k++) sum += this.acc[k] * this.acc[k];
        const rms = Math.sqrt(sum / 960);
        const copy = this.acc.slice(0);
        this.port.postMessage([rms, copy], [copy.buffer]);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('moon-bridge-tap', MoonBridgeTap);

























class MoonBridgePlay extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 48000;
    this.target = 9600;
    this.buf = [new Float32Array(this.cap), new Float32Array(this.cap)];
    this.rp = [0, 0];
    this.wp = [0, 0];
    this.av = [0, 0];
    this.last = [0, 0];
    this.port.onmessage = (ev) => {
      this.push(ev.data[0], 0);
      this.push(ev.data[1] || ev.data[0], 1);
    };
  }
  push(data, c) {
    const b = this.buf[c];
    if (!data || !data.length) return;
    for (let i = 0; i < data.length; i++) {
      if (this.av[c] >= this.cap) break;
      b[this.wp[c]] = data[i];
      this.wp[c] = (this.wp[c] + 1) % this.cap;
      this.av[c]++;
    }







    if (this.av[c] > this.target) {
      const excess = this.av[c] - this.target;
      this.rp[c] = (this.rp[c] + excess) % this.cap;
      this.av[c] = this.target;
    }
  }
  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const L = out[0];
    const R = out[1] || out[0];
    for (let i = 0; i < L.length; i++) {


      if (this.av[0] > 0) {
        L[i] = this.buf[0][this.rp[0]];
        this.last[0] = L[i];
        this.rp[0] = (this.rp[0] + 1) % this.cap;
        this.av[0]--;
      } else {
        L[i] = this.last[0];
      }
      if (this.av[1] > 0) {
        R[i] = this.buf[1][this.rp[1]];
        this.last[1] = R[i];
        this.rp[1] = (this.rp[1] + 1) % this.cap;
        this.av[1]--;
      } else {
        R[i] = this.last[1];
      }
    }
    return true;
  }
}
registerProcessor('moon-bridge-play', MoonBridgePlay);