export class TileHealth {
  private loaded = 0;
  private errors = 0;

  tileLoaded(): void {
    this.loaded += 1;
  }

  tileFailed(): void {
    this.errors += 1;
  }

  get failed(): boolean {
    return this.loaded === 0 && this.errors > 0;
  }
}
