import type { CardAttachment } from '@fauve/shared';
import {
  acceptFiles,
  fileProblem,
  fileSizeLabel,
  filesRoom,
  tileFiles,
  viewedFile,
} from '@/modules/bots/core/rules/card-files';

const file = (name: string, mime: string): CardAttachment => ({
  id: '00000000-0000-4000-8000-000000000001',
  token: 'a'.repeat(32),
  name,
  mime,
  size: 2048,
});

describe('card files', () => {
  it('counts the room a card has left', () => {
    expect([filesRoom(0, 0), filesRoom(1, 1), filesRoom(3, 0), filesRoom(2, 2)]).toEqual([
      3, 1, 0, 0,
    ]);
  });

  it('refuses an empty file and one over 50 MB, and takes a 49 MB video', () => {
    const megabyte = 1024 * 1024;
    expect(fileProblem({ name: 'a.txt', size: 0, type: 'text/plain' })).toBe('a.txt is empty.');
    expect(fileProblem({ name: 'b.zip', size: 51 * megabyte, type: 'application/zip' })).toBe(
      'b.zip is over 50 MB.',
    );
    expect(fileProblem({ name: 'demo.mp4', size: 49 * megabyte, type: 'video/mp4' })).toBeNull();
    expect(fileProblem({ name: 'c.pdf', size: 10, type: 'application/pdf' })).toBeNull();
  });

  it('keeps the files that fit and names the rest', () => {
    const picked = [
      { name: 'a.png', size: 5, type: 'image/png' },
      { name: 'b.png', size: 0, type: 'image/png' },
      { name: 'c.png', size: 5, type: 'image/png' },
      { name: 'd.png', size: 5, type: 'image/png' },
    ];
    const { accepted, problem } = acceptFiles(picked, 1);
    expect(accepted.map((entry) => entry.name)).toEqual(['a.png']);
    expect(problem).toBe('b.png is empty. A card holds 3 files at most.');
    expect(acceptFiles(picked.slice(0, 1), 3).problem).toBeNull();
  });

  it('reads a size at a glance', () => {
    expect([fileSizeLabel(900), fileSizeLabel(12_400), fileSizeLabel(3_250_000)]).toEqual([
      '900 B',
      '12 KB',
      '3.3 MB',
    ]);
  });

  it('shows up to three photos and counts every file on a tile', () => {
    expect(tileFiles([])).toBeNull();
    const tile = tileFiles([
      file('a.png', 'image/png'),
      file('brief.pdf', 'application/pdf'),
      file('b.jpg', 'image/jpeg'),
    ]);
    expect(tile?.images.map((entry) => entry.name)).toEqual(['a.png', 'b.jpg']);
    expect(tile?.label).toBe('3 attachments');
    expect(tileFiles([file('x.pdf', 'application/pdf')])?.label).toBe('1 attachment');
  });

  it('hands the viewer an image or a plain file, never a page', () => {
    expect(viewedFile(file('a.png', 'image/png')).kind).toBe('image');
    expect(viewedFile(file('a.html', 'text/html')).kind).toBe('file');
    expect(viewedFile(file('a.heic', 'image/heic')).kind).toBe('file');
  });
});
