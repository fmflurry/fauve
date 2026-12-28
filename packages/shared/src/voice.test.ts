import { describe, expect, it } from 'vitest';
import { parseVoiceStatus, parseVoiceTranscript, voiceMaxBytes } from './voice.js';

describe('voice dictation protocol', () => {
  it('caps a recording at two minutes of 16 kHz 16-bit sound', () => {
    expect(voiceMaxBytes).toBe(3_840_000);
  });

  it('reads the model status the gateway answers', () => {
    expect(parseVoiceStatus({ state: 'installing', progress: 0.4, message: null })).toEqual({
      success: true,
      data: { state: 'installing', progress: 0.4, message: null },
    });
    expect(parseVoiceStatus({ state: 'ready', progress: null, message: null }).success).toBe(true);
  });

  it('refuses a status it does not know', () => {
    expect(parseVoiceStatus({ state: 'warming', progress: null, message: null }).success).toBe(
      false,
    );
    expect(parseVoiceStatus({ state: 'installing', progress: 2, message: null }).success).toBe(
      false,
    );
  });

  it('reads the words of a recording, and refuses anything else', () => {
    expect(parseVoiceTranscript({ text: 'Bonjour.' })).toEqual({
      success: true,
      data: { text: 'Bonjour.' },
    });
    expect(parseVoiceTranscript({ text: 4 }).success).toBe(false);
  });
});
