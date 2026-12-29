import { translate } from '@/core/i18n';
import type { LiveInput } from '@fauve/shared';
import type { ComputersFacade } from '@/modules/bots/application/facades/computers.facade';

const config: VideoDecoderConfig = { codec: 'avc1.42E02A', optimizeForLatency: true };

export class LiveScreen {
  private socket?: WebSocket;
  private decoder?: VideoDecoder;
  private readonly stop = new AbortController();
  private readonly timeout = setTimeout(
    () => this.fail(translate('Live desktop timed out.')),
    12000,
  );
  private decoding = false;
  private latest?: ArrayBuffer;
  private ready = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly started: () => void,
    private readonly failed: (message: string) => void,
  ) {}

  async open(facade: ComputersFacade): Promise<void> {
    try {
      const h264 =
        typeof VideoDecoder !== 'undefined' &&
        (await VideoDecoder.isConfigSupported(config).catch(() => null))?.supported;
      if (this.stop.signal.aborted) return;
      if (h264) {
        this.decoder = new VideoDecoder({
          output: (frame) => this.draw(frame, frame.displayWidth, frame.displayHeight),
          error: () => this.fail(translate('Could not decode live video.')),
        });
        this.decoder.configure(config);
      }
      const socket = await facade.live(!h264, this.stop.signal);
      this.socket = socket;
      socket.onclose = (event) => this.fail(event.reason || translate('Live connection closed.'));
      socket.onmessage = (event) => {
        if (this.stop.signal.aborted) return;
        try {
          const packet: ArrayBuffer = event.data;
          const kind = new Uint8Array(packet)[0];
          if (kind === 3) {
            // At most one decode and one newer frame, even on a slow client.
            this.latest = packet;
            if (!this.decoding) void this.jpeg();
          } else if (this.decoder && (kind === 1 || kind === 2)) {
            this.decoder.decode(
              new EncodedVideoChunk({
                data: new Uint8Array(packet, 1),
                type: kind === 1 ? 'key' : 'delta',
                timestamp: Math.round(performance.now() * 1000),
              }),
            );
          } else this.fail(translate('Unexpected video format.'));
        } catch {
          this.fail(translate('Could not read live video.'));
        }
      };
    } catch {
      this.fail(translate('Could not start live desktop.'));
    }
  }

  private async jpeg(): Promise<void> {
    this.decoding = true;
    try {
      while (this.latest && !this.stop.signal.aborted) {
        const bytes = this.latest;
        this.latest = undefined;
        const frame = await createImageBitmap(
          new Blob([new Uint8Array(bytes, 1)], { type: 'image/jpeg' }),
        );
        this.draw(frame, frame.width, frame.height);
      }
    } catch {
      this.fail(translate('Could not decode live video.'));
    } finally {
      this.decoding = false;
    }
  }

  private draw(frame: VideoFrame | ImageBitmap, width: number, height: number): void {
    try {
      if (this.stop.signal.aborted) return;
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
        this.canvas.style.setProperty('--ratio', String(width / height));
      }
      this.canvas.getContext('2d', { alpha: false })!.drawImage(frame, 0, 0);
      if (!this.ready) {
        clearTimeout(this.timeout);
        this.ready = true;
        this.started();
      }
    } catch {
      this.fail(translate('Could not display live video.'));
    } finally {
      frame.close();
    }
  }

  send(input: LiveInput): boolean {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return false;
    if (this.socket.bufferedAmount > 64000) {
      this.fail(translate('Connection too slow for remote input.'));
      return false;
    }
    this.socket.send(JSON.stringify(input));
    return true;
  }

  private fail(reason: string): void {
    if (this.stop.signal.aborted) return;
    this.close();
    this.failed(reason);
  }

  close(): void {
    clearTimeout(this.timeout);
    this.stop.abort();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onmessage = null;
      if (
        this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING
      ) {
        this.socket.close();
      }
      this.socket = undefined;
    }
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.latest = undefined;
  }
}
