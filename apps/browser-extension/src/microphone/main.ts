const statusLine = document.getElementById('status');
const ask = document.getElementById('ask');

function say(text: string): void {
  if (statusLine !== null) {
    statusLine.textContent = text;
  }
}

async function askOnce(): Promise<void> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) {
      track.stop();
    }
    say('Fauve may now use the microphone. Close this tab and go back to the side panel.');
    ask?.remove();
  } catch {
    say(
      'Chrome did not allow the microphone. Allow it for Fauve in the site settings of this page, then try again.',
    );
  }
}

ask?.addEventListener('click', () => {
  void askOnce();
});
