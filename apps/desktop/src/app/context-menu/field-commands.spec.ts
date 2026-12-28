import { fieldCommands } from '@/context-menu/field-commands';

const plain = {
  readOnly: false,
  secret: false,
  hasSelection: false,
  canCut: false,
  hasValue: false,
};

describe('fieldCommands', () => {
  it('offers paste only in an empty field', () => {
    expect(fieldCommands(plain)).toEqual(['paste']);
  });

  it('offers cut, copy, paste, and select all on a selection', () => {
    expect(fieldCommands({ ...plain, hasSelection: true, canCut: true, hasValue: true })).toEqual([
      'cut',
      'copy',
      'paste',
      'selectAll',
    ]);
  });

  it('never copies or cuts a secret', () => {
    expect(
      fieldCommands({ ...plain, secret: true, hasSelection: true, canCut: true, hasValue: true }),
    ).toEqual(['paste', 'selectAll']);
  });

  it('does not cut or paste into a read-only field', () => {
    expect(
      fieldCommands({ ...plain, readOnly: true, hasSelection: true, canCut: true, hasValue: true }),
    ).toEqual(['copy', 'selectAll']);
  });

  it('copies a selection a writing box will not cut', () => {
    expect(fieldCommands({ ...plain, hasSelection: true, canCut: false, hasValue: true })).toEqual([
      'copy',
      'paste',
      'selectAll',
    ]);
  });
});
