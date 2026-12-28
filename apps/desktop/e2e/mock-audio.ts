import type { Page } from '@playwright/test';

/** A microphone that hears a tone on `phrase`, and a voice that ends on `finish-speaking`. */
export async function mockAudio(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          const context = new AudioContext({ sampleRate: 16000 });
          await context.resume();
          const dest = context.createMediaStreamDestination();
          const track = dest.stream.getAudioTracks()[0];
          window.addEventListener(
            'lose-microphone',
            () => track.dispatchEvent(new Event('ended')),
            { once: true },
          );
          window.addEventListener('phrase', (event) => {
            const wave = context.createOscillator();
            wave.connect(dest);
            wave.start();
            wave.stop(context.currentTime + (event instanceof CustomEvent ? event.detail : 0.36));
          });
          window.addEventListener(
            'probe',
            () => (document.body.dataset['track'] = track.readyState),
          );
          return dest.stream;
        },
      },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(readonly text: string) {}
      },
    });
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [{ lang: 'fr-FR', name: 'Thomas', localService: true }],
        speak: (item: SpeechSynthesisUtterance) => {
          document.body.dataset['spoken'] = (document.body.dataset['spoken'] ?? '') + item.text;
          document.body.dataset['voice'] = item.voice?.name;
          Reflect.apply(item.onstart!, item, []);
          window.addEventListener('finish-speaking', () => Reflect.apply(item.onend!, item, []), {
            once: true,
          });
        },
        cancel: () => (document.body.dataset['cut'] = 'yes'),
      },
    });
  });
}
