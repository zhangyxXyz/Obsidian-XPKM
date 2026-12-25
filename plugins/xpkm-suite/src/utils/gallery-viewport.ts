export type Point = { x: number; y: number };

/** All distances are CSS pixels relative to the center of the available image area. */
export class GalleryViewport {
  width = 0;
  height = 0;
  angle = 0;
  scale = 1;
  fit = 1;
  x = 0;
  y = 0;

  get rotated(): boolean {
    return this.angle % 180 !== 0;
  }

  reset(frameWidth: number, frameHeight: number, angle = 0): void {
    this.angle = angle;
    const w = this.rotated ? this.height : this.width;
    const h = this.rotated ? this.width : this.height;
    this.fit = w && h && frameWidth && frameHeight ? Math.min(1, frameWidth / w, frameHeight / h) : 1;
    this.scale = this.fit;
    this.x = this.y = 0;
  }

  /** Keep the image point under the cursor or moving pinch midpoint stationary. */
  zoom(scale: number, from: Point = { x: 0, y: 0 }, to = from): void {
    const next = Math.min(8, Math.max(this.fit / 4, scale));
    const ratio = next / this.scale;
    this.x = to.x + (this.x - from.x) * ratio;
    this.y = to.y + (this.y - from.y) * ratio;
    this.scale = next;
  }

  constrain(frameWidth: number, frameHeight: number): void {
    const w = (this.rotated ? this.height : this.width) * this.scale;
    const h = (this.rotated ? this.width : this.height) * this.scale;
    // Leave a grabbable part of the image visible even after a long drag.
    const limit = (offset: number, size: number, frame: number) => {
      const range = (size + frame) / 2 - Math.min(48, size / 2, frame / 2);
      return Math.min(range, Math.max(-range, offset));
    };
    this.x = limit(this.x, w, frameWidth);
    this.y = limit(this.y, h, frameHeight);
  }
}
