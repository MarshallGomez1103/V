// Copia el audio del micrófono al hilo principal en bloques de 2048 muestras.
// JavaScript plano: el navegador lo carga como módulo de AudioWorklet.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(2048)
    this.size = 0
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.block[this.size++] = channel[i]
        if (this.size === this.block.length) {
          this.port.postMessage(this.block.slice(0))
          this.size = 0
        }
      }
    }
    return true
  }
}

registerProcessor('pcm-capture', PcmCapture)
