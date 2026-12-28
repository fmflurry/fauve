import { randomBytes, createHash } from 'node:crypto';

const pairingAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function newDeviceToken(): string {
  return randomBytes(32).toString('hex');
}

export function newPairingCode(): string {
  const bytes = randomBytes(8);
  let code = '';
  for (const byte of bytes) {
    code += pairingAlphabet[byte % pairingAlphabet.length] ?? 'A';
  }
  return code;
}
