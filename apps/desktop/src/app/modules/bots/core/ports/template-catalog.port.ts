export abstract class TemplateCatalogPort {
  abstract readOrPublish(code?: string): Promise<readonly string[] | null>;
}
