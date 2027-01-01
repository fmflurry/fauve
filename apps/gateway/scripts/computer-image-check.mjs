function validFrame(frame) {
  return (
    frame &&
    Number.isSafeInteger(frame.width) &&
    frame.width > 0 &&
    Number.isSafeInteger(frame.height) &&
    frame.height > 0 &&
    frame.data instanceof Uint8Array &&
    frame.data.length === frame.width * frame.height * 4
  );
}

function coverage(frame, { x, y, width, height }, rgb) {
  const edges = [0, 0, 0, 0];
  const horizontal = Math.ceil(width / 6);
  const vertical = Math.ceil(height / 6);
  let hits = 0;
  for (let row = 0; row < height; row++) {
    let i = ((y + row) * frame.width + x) * 4;
    for (let col = 0; col < width; col++, i += 4) {
      const p = frame.data;
      if (
        p[i + 3] !== 255 ||
        Math.abs(p[i] - rgb[0]) > 36 ||
        Math.abs(p[i + 1] - rgb[1]) > 36 ||
        Math.abs(p[i + 2] - rgb[2]) > 36
      )
        continue;
      hits++;
      if (col < horizontal) edges[0]++;
      if (col >= width - horizontal) edges[1]++;
      if (row < vertical) edges[2]++;
      if (row >= height - vertical) edges[3]++;
    }
  }
  return {
    area: hits / (width * height),
    weakestEdge: Math.min(
      Math.min(edges[0], edges[1]) / (horizontal * height),
      Math.min(edges[2], edges[3]) / (vertical * width),
    ),
  };
}

export function markerAppeared(before, after, region, rgb) {
  if (
    !validFrame(before) ||
    !validFrame(after) ||
    before.width !== after.width ||
    before.height !== after.height ||
    !Array.isArray(rgb) ||
    rgb.length !== 3 ||
    ![...rgb].every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
  )
    return false;
  const { x, y, width, height } = region ?? {};
  if (
    ![x, y, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    width < 12 ||
    height < 12 ||
    x + width > after.width ||
    y + height > after.height
  )
    return false;
  const match = coverage(after, region, rgb);
  return match.area >= 0.7 && match.weakestEdge >= 0.5 && coverage(before, region, rgb).area < 0.15;
}
