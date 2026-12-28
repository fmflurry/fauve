export type DraftPiece = string | { readonly id: string; readonly name: string };

export type ComposerDraft = {
  readonly pieces: readonly DraftPiece[];
  readonly attachments: readonly ComposerAttachment[];
};

export type ComposerAttachment = {
  readonly id: number;
  readonly kind: 'image' | 'file';
  readonly name: string;
  readonly mimeType: string;
  readonly dataBase64: string;
  readonly size: number;
  readonly preview: string | null;
};
