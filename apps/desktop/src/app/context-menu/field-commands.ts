export type FieldCommand = 'cut' | 'copy' | 'paste' | 'selectAll';

export type FieldState = {
  readonly readOnly: boolean;
  readonly secret: boolean;
  readonly hasSelection: boolean;
  readonly canCut: boolean;
  readonly hasValue: boolean;
};

export function fieldCommands(field: FieldState): readonly FieldCommand[] {
  const copyable = field.hasSelection && !field.secret;
  return [
    ...(copyable && field.canCut && !field.readOnly ? (['cut'] as const) : []),
    ...(copyable ? (['copy'] as const) : []),
    ...(field.readOnly ? [] : (['paste'] as const)),
    ...(field.hasValue ? (['selectAll'] as const) : []),
  ];
}
