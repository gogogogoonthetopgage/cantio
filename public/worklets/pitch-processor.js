/**
 * Cantio — AudioWorkletProcessor for low-latency vocal pitch frame capture.
 *
 * Accumulates incoming mono audio samples into a 2048-sample circular ring buffer
 * and posts ordered Float32Array frames + RMS/peak metrics to the main thread
 * every 512 samples (hop size ≈ 10.67 ms at 48 kHz).
 */

class CantioPitchProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.windowSize = typeof opts.windowSize === 'number' && opts.windowSize >= 256 ? opts.windowSize : 2048;
    this.hopSize = typeof opts.hopSize === 'number' && opts.hopSize >= 128 ? opts.hopSize : 512;

    this.ringBuffer = new Float32Array(this.windowSize);
    this.writeIndex = 0;
    this.totalSamples = 0;
    this.samplesSinceHop = 0;
    this.active = true;

    this.port.onmessage = (event) => {
      const data = event.data;
      if (data && data.type === 'stop') {
        this.active = false;
      } else if (data && data.type === 'reset') {
        this.ringBuffer.fill(0);
        this.writeIndex = 0;
        this.totalSamples = 0;
        this.samplesSinceHop = 0;
      }
    };
  }

  process(inputs) {
    if (!this.active) {
      return false;
    }

    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const channel = input[0];
    if (!channel || channel.length === 0) {
      return true;
    }

    const len = channel.length;
    for (let i = 0; i < len; i++) {
      this.ringBuffer[this.writeIndex] = channel[i];
      this.writeIndex = (this.writeIndex + 1) % this.windowSize;
      this.totalSamples++;
      this.samplesSinceHop++;

      if (this.samplesSinceHop >= this.hopSize && this.totalSamples >= this.windowSize) {
        this.samplesSinceHop = 0;
        this.emitFrame();
      }
    }

    return true;
  }

  emitFrame() {
    const frame = new Float32Array(this.windowSize);
    const tailLen = this.windowSize - this.writeIndex;
    frame.set(this.ringBuffer.subarray(this.writeIndex), 0);
    if (this.writeIndex > 0) {
      frame.set(this.ringBuffer.subarray(0, this.writeIndex), tailLen);
    }

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.windowSize; i++) {
      const v = frame[i];
      sumSq += v * v;
      const absV = v < 0 ? -v : v;
      if (absV > peak) {
        peak = absV;
      }
    }
    const rms = Math.sqrt(sumSq / this.windowSize);

    this.port.postMessage(
      {
        type: 'frame',
        frame,
        rms,
        peak,
        sampleRate,
        currentTime,
      },
      [frame.buffer]
    );
  }
}

registerProcessor('cantio-pitch-processor', CantioPitchProcessor);
