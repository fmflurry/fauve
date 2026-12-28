import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

export const iconCanvas = 1024;
export const iconBody = 824;
export const iconPadding = (iconCanvas - iconBody) / 2;
const squircleExponent = 5;

const sourcePath = resolve('assets/brand/fauve-icon-source.png');
const previewPath = resolve('assets/brand/icon-1024.png');

export function squircleAlpha(x, y, size) {
  const radius = size / 2;
  let cover = 0;
  for (const ox of [0.25, 0.75]) {
    for (const oy of [0.25, 0.75]) {
      const dx = Math.abs(x + ox - radius) / radius;
      const dy = Math.abs(y + oy - radius) / radius;
      const field = dx ** squircleExponent + dy ** squircleExponent;
      if (field <= 1) {
        cover += 1;
      }
    }
  }
  return cover / 4;
}

export function renderIcon(sourcePng) {
  const source = decodePng(sourcePng);
  const crop = cropMascot(source);
  extendBackground(crop);
  const plate = resize(crop, iconBody, iconBody);
  applyGlass(plate, true);
  const mask = buildMask(iconBody);
  applyMask(plate, mask);
  const master = blank(iconCanvas, iconCanvas);
  paintShadow(master, mask, 16, 0.5, 18);
  paintShadow(master, mask, 6, 0.22, 36);
  blit(master, plate, iconPadding, iconPadding);
  const adaptive = resize(crop, iconCanvas, iconCanvas);
  applyGlass(adaptive, false);
  return { master, adaptive };
}

function cropMascot(image) {
  let minX = image.width;
  let minY = image.height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const index = (y * image.width + x) * 4;
      const peak = Math.max(image.data[index], image.data[index + 1], image.data[index + 2]);
      if (peak > 8) {
        if (x < minX) {
          minX = x;
        }
        if (y < minY) {
          minY = y;
        }
        if (x > maxX) {
          maxX = x;
        }
        if (y > maxY) {
          maxY = y;
        }
      }
    }
  }
  if (maxX <= minX || maxY <= minY) {
    throw new Error('The source icon has no mascot to crop');
  }
  const side = Math.max(maxX - minX + 1, maxY - minY + 1);
  const left = Math.round((minX + maxX) / 2 - side / 2);
  const top = Math.round((minY + maxY) / 2 - side / 2);
  const cropped = blank(side, side);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const sx = clamp(left + x, 0, image.width - 1);
      const sy = clamp(top + y, 0, image.height - 1);
      copyPixel(image, sy * image.width + sx, cropped, y * side + x);
    }
  }
  return cropped;
}

function extendBackground(image) {
  const { width, height, data } = image;
  const margin = Math.floor(width * 0.22);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inCorner = (x < margin || x >= width - margin) && (y < margin || y >= height - margin);
      if (!inCorner) {
        continue;
      }
      const index = (y * width + x) * 4;
      if (Math.max(data[index], data[index + 1], data[index + 2]) > 12) {
        continue;
      }
      const dx = cx - x;
      const dy = cy - y;
      const length = Math.hypot(dx, dy) || 1;
      for (let step = 1; step < length; step += 1) {
        const sx = Math.round(x + (dx / length) * step);
        const sy = Math.round(y + (dy / length) * step);
        const source = (sy * width + sx) * 4;
        if (Math.max(data[source], data[source + 1], data[source + 2]) > 18) {
          data[index] = data[source];
          data[index + 1] = data[source + 1];
          data[index + 2] = data[source + 2];
          data[index + 3] = 255;
          break;
        }
      }
    }
  }
}

function applyGlass(image, rim) {
  const { width, height, data } = image;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const nx = (x + 0.5) / width;
      const ny = (y + 0.5) / height;
      const radius = width / 2;
      const dx = Math.abs(x + 0.5 - radius) / radius;
      const dy = Math.abs(y + 0.5 - radius) / radius;
      const field = dx ** squircleExponent + dy ** squircleExponent;
      const inside = field <= 1;
      let red = data[index];
      let green = data[index + 1];
      let blue = data[index + 2];
      if (inside) {
        const sheen = Math.max(0, 1 - ny / 0.46) ** 2 * 0.2;
        const lower = Math.max(0, (ny - 0.64) / 0.36) ** 2 * 0.18;
        red = red * (1 - lower) + 255 * sheen;
        green = green * (1 - lower) + 255 * sheen;
        blue = blue * (1 - lower) + 255 * sheen;
        const broad = ellipse(nx, ny, 0.5, 0.18, 0.5, 0.18);
        if (broad > 0) {
          const gain = broad ** 2 * 0.12;
          red = mix(red, 255, gain);
          green = mix(green, 255, gain);
          blue = mix(blue, 255, gain);
        }
        const spec = ellipse(nx, ny, 0.5, 0.1, 0.32, 0.045);
        if (spec > 0) {
          const gain = spec ** 2 * 0.72;
          red = mix(red, 255, gain);
          green = mix(green, 255, gain);
          blue = mix(blue, 255, gain);
        }
      }
      if (rim && field > 0.74) {
        const edge = Math.min(1, (field - 0.74) / 0.26);
        const inset = edge ** 2 * (0.28 + 0.4 * ny);
        red *= 1 - inset;
        green *= 1 - inset;
        blue *= 1 - inset;
        if (ny < 0.55) {
          const highlight = edge * (1 - ny / 0.55) * 0.42;
          red = mix(red, 255, highlight);
          green = mix(green, 255, highlight);
          blue = mix(blue, 255, highlight);
        }
      }
      if (!inside && !rim) {
        continue;
      }
      data[index] = clampByte(red);
      data[index + 1] = clampByte(green);
      data[index + 2] = clampByte(blue);
      data[index + 3] = 255;
    }
  }
}

function ellipse(nx, ny, cx, cy, rx, ry) {
  const value = ((nx - cx) / rx) ** 2 + ((ny - cy) / ry) ** 2;
  return value >= 1 ? 0 : 1 - value;
}

function buildMask(size) {
  const mask = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      mask[y * size + x] = squircleAlpha(x, y, size);
    }
  }
  return mask;
}

function applyMask(image, mask) {
  for (let index = 0; index < mask.length; index += 1) {
    image.data[index * 4 + 3] = clampByte(mask[index] * 255);
  }
}

function paintShadow(canvas, mask, offsetY, opacity, radius) {
  const alpha = new Float32Array(canvas.width * canvas.height);
  for (let y = 0; y < iconBody; y += 1) {
    const dy = y + iconPadding + offsetY;
    if (dy < 0 || dy >= canvas.height) {
      continue;
    }
    for (let x = 0; x < iconBody; x += 1) {
      alpha[dy * canvas.width + (x + iconPadding)] = mask[y * iconBody + x];
    }
  }
  const blurred = blurAlpha(alpha, canvas.width, canvas.height, radius);
  for (let index = 0; index < blurred.length; index += 1) {
    const cover = blurred[index] * opacity;
    if (cover <= 0) {
      continue;
    }
    const pixel = index * 4;
    const dest = canvas.data[pixel + 3] / 255;
    const out = cover + dest * (1 - cover);
    canvas.data[pixel] = 0;
    canvas.data[pixel + 1] = 0;
    canvas.data[pixel + 2] = 0;
    canvas.data[pixel + 3] = clampByte(out * 255);
  }
}

function blurAlpha(source, width, height, radius) {
  let current = Float32Array.from(source);
  for (let pass = 0; pass < 3; pass += 1) {
    current = boxBlur(current, width, height, radius);
  }
  return current;
}

function boxBlur(source, width, height, radius) {
  const horizontal = new Float32Array(source.length);
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) {
      sum += source[y * width + clamp(x, 0, width - 1)];
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[y * width + x] = sum / window;
      sum -= source[y * width + clamp(x - radius, 0, width - 1)];
      sum += source[y * width + clamp(x + radius + 1, 0, width - 1)];
    }
  }
  const vertical = new Float32Array(source.length);
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) {
      sum += horizontal[clamp(y, 0, height - 1) * width + x];
    }
    for (let y = 0; y < height; y += 1) {
      vertical[y * width + x] = sum / window;
      sum -= horizontal[clamp(y - radius, 0, height - 1) * width + x];
      sum += horizontal[clamp(y + radius + 1, 0, height - 1) * width + x];
    }
  }
  return vertical;
}

function blit(dest, source, left, top) {
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const src = (y * source.width + x) * 4;
      const dst = ((top + y) * dest.width + (left + x)) * 4;
      const mixed = over(
        dest.data[dst],
        dest.data[dst + 1],
        dest.data[dst + 2],
        dest.data[dst + 3],
        source.data[src],
        source.data[src + 1],
        source.data[src + 2],
        source.data[src + 3],
      );
      dest.data[dst] = mixed[0];
      dest.data[dst + 1] = mixed[1];
      dest.data[dst + 2] = mixed[2];
      dest.data[dst + 3] = mixed[3];
    }
  }
}

function over(dr, dg, db, da, sr, sg, sb, sa) {
  const sourceAlpha = sa / 255;
  const destAlpha = da / 255;
  const outAlpha = sourceAlpha + destAlpha * (1 - sourceAlpha);
  if (outAlpha === 0) {
    return [0, 0, 0, 0];
  }
  return [
    clampByte((sr * sourceAlpha + dr * destAlpha * (1 - sourceAlpha)) / outAlpha),
    clampByte((sg * sourceAlpha + dg * destAlpha * (1 - sourceAlpha)) / outAlpha),
    clampByte((sb * sourceAlpha + db * destAlpha * (1 - sourceAlpha)) / outAlpha),
    clampByte(outAlpha * 255),
  ];
}

function resize(image, width, height) {
  const out = blank(width, height);
  for (let y = 0; y < height; y += 1) {
    const sy = ((y + 0.5) * image.height) / height - 0.5;
    const y0 = Math.floor(sy);
    const y1 = y0 + 1;
    const fy = sy - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = ((x + 0.5) * image.width) / width - 0.5;
      const x0 = Math.floor(sx);
      const x1 = x0 + 1;
      const fx = sx - x0;
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const sample =
          pixel(image, x0, y0, channel) * (1 - fx) * (1 - fy) +
          pixel(image, x1, y0, channel) * fx * (1 - fy) +
          pixel(image, x0, y1, channel) * (1 - fx) * fy +
          pixel(image, x1, y1, channel) * fx * fy;
        out.data[index + channel] = clampByte(sample);
      }
    }
  }
  return out;
}

function pixel(image, x, y, channel) {
  const cx = clamp(x, 0, image.width - 1);
  const cy = clamp(y, 0, image.height - 1);
  return image.data[(cy * image.width + cx) * 4 + channel];
}

export function readIconPng(png) {
  return decodePng(png);
}

function decodePng(png) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!png.subarray(0, 8).equals(signature)) {
    throw new Error('The icon source is not a PNG');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const data = png.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) {
        throw new Error('The icon PNG must be 8-bit, non-interlaced');
      }
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (channels === 0) {
    throw new Error('The icon PNG must be RGB or RGBA');
  }
  const inflated = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(width * height * 4);
  let cursor = 0;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[cursor];
    cursor += 1;
    const row = Buffer.from(inflated.subarray(cursor, cursor + stride));
    cursor += stride;
    unfilter(filter, row, previous, channels);
    for (let x = 0; x < width; x += 1) {
      const src = x * channels;
      const dst = (y * width + x) * 4;
      data[dst] = row[src];
      data[dst + 1] = row[src + 1];
      data[dst + 2] = row[src + 2];
      data[dst + 3] = channels === 4 ? row[src + 3] : 255;
    }
    previous = row;
  }
  return { width, height, data };
}

function unfilter(filter, row, previous, channels) {
  for (let index = 0; index < row.length; index += 1) {
    const left = index >= channels ? row[index - channels] : 0;
    const up = previous[index];
    const upLeft = index >= channels ? previous[index - channels] : 0;
    if (filter === 1) {
      row[index] = (row[index] + left) & 255;
    } else if (filter === 2) {
      row[index] = (row[index] + up) & 255;
    } else if (filter === 3) {
      row[index] = (row[index] + Math.floor((left + up) / 2)) & 255;
    } else if (filter === 4) {
      row[index] = (row[index] + paeth(left, up, upLeft)) & 255;
    } else if (filter !== 0) {
      throw new Error('The icon PNG filter is unsupported');
    }
  }
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dlu = Math.abs(estimate - upLeft);
  if (dl <= du && dl <= dlu) {
    return left;
  }
  return du <= dlu ? up : upLeft;
}

export function encodePng(image) {
  const stride = image.width * 4;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    raw[(stride + 1) * y] = 0;
    image.data.copy(raw, (stride + 1) * y + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(image.width, 0);
  ihdr.writeUInt32BE(image.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeIco(file, images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries = images.map((image) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(image.width >= 256 ? 0 : image.width, 0);
    entry.writeUInt8(image.height >= 256 ? 0 : image.height, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.png.length;
    return entry;
  });
  writeFileSync(file, Buffer.concat([header, ...entries, ...images.map((image) => image.png)]));
}

function replaceIosIcons(image) {
  const directory = resolve('apps/desktop/src-tauri/icons/ios');
  for (const name of readdirSync(directory)) {
    if (!name.endsWith('.png')) {
      continue;
    }
    const current = decodePng(readFileSync(join(directory, name)));
    writePng(join(directory, name), resize(image, current.width, current.height));
  }
}

function blank(width, height) {
  return { width, height, data: Buffer.alloc(width * height * 4) };
}

function copyPixel(from, fromIndex, to, toIndex) {
  from.data.copy(to.data, toIndex * 4, fromIndex * 4, fromIndex * 4 + 4);
}

function mix(base, target, amount) {
  return base * (1 - amount) + target * amount;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clampByte(value) {
  return clamp(Math.round(value), 0, 255);
}

function writePng(file, image) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodePng(image));
}

function isDirectRun() {
  const invoked = process.argv[1];
  return invoked !== undefined && import.meta.url === pathToFileURL(invoked).href;
}

if (isDirectRun()) {
  const rendered = renderIcon(readFileSync(sourcePath));
  writePng(previewPath, rendered.master);
  writePng(resolve('apps/mobile/assets/icon.png'), rendered.adaptive);
  writePng(resolve('apps/mobile/assets/adaptive-icon.png'), rendered.adaptive);
  writePng(resolve('apps/desktop/public/icon-512.png'), resize(rendered.master, 512, 512));
  writePng(resolve('apps/desktop/public/icon-192.png'), resize(rendered.master, 192, 192));
  writePng(
    resolve('apps/desktop/public/apple-touch-icon.png'),
    resize(rendered.adaptive, 180, 180),
  );
  writeIco(
    resolve('apps/desktop/public/favicon.ico'),
    [48, 32, 16].map((size) => ({
      width: size,
      height: size,
      png: encodePng(resize(rendered.adaptive, size, size)),
    })),
  );
  const tauri = spawnSync(
    'pnpm',
    ['--filter', '@fauve/desktop', 'exec', 'tauri', 'icon', previewPath, '--ios-color', '#000000'],
    { stdio: 'inherit' },
  );
  if (tauri.status !== 0) {
    throw new Error('tauri icon failed');
  }
  replaceIosIcons(rendered.adaptive);
  process.stdout.write(`Wrote ${previewPath}\n`);
}
