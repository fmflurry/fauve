import type { SigilKind } from '@fauve/shared';

/** Centered on 0,0, about 120 wide: the same paths draw the choices of the forge. */
export const sigilPaths: Record<SigilKind, string> = {
  spiral: 'M44 52 L58 -8 L14 -54 L-46 -34 L-54 24 L-14 50 L22 22 L10 -14 L-18 -4',
  sun: 'M0 -24A24 24 0 1 1 -0.1 -24ZM0 -60V-46M0 46V60M-60 0H-46M46 0H60M-42 -42L-33 -33M33 33L42 42M-42 42L-33 33M33 -33L42 -42',
  bolt: 'M14 -58L-30 8H4L-12 58L34 -12H0Z',
  leaf: 'M-42 46C-46 -20 -6 -54 50 -52C52 6 16 48 -30 34M-52 58L16 -18',
  wave: 'M-58 -18C-40 -44 -22 -44 -2 -18S38 8 58 -18M-58 24C-40 -2 -22 -2 -2 24S38 50 58 24',
  heart: 'M0 50C-66 8 -58 -46 -24 -46C-10 -46 0 -36 0 -24C0 -36 10 -46 24 -46C58 -46 66 8 0 50Z',
  eye: 'M-60 0C-34 -40 34 -40 60 0C34 40 -34 40 -60 0ZM0 -15A15 15 0 1 1 -0.1 -15Z',
  none: '',
};
