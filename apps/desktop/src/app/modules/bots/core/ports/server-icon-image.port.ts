export abstract class ServerIconImagePort {
  abstract shrink(file: Blob): Promise<string | null>;
}
