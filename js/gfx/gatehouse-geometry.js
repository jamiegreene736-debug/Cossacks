// The gatehouse art and its ground shadows use the same drum centres, roof
// pitch and extra wall storey. Distances are game-world units.
export function gatehouseDrums(halfLength, depth, interiorSide) {
  const radius = Math.max(15.4, Math.min(20.1, (halfLength - 16.8) * 0.58));
  const width = radius * 2;
  const naturalHeight = width * 700 / 373;
  const extraHeight = 23, eaves = 0.377, plinth = 0.80;
  return [-1, 1].map(sign => ({
    along: sign * (16.8 + radius), across: -interiorSide * (depth + radius * 0.38),
    width, naturalHeight, extraHeight, height: naturalHeight + extraHeight,
    footOffset: width * 0.14, roofHeight: naturalHeight * eaves, eaves, plinth,
  }));
}
