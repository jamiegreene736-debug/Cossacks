// The squadron rosette sits on the fixed upper saddlecloth. The twelve
// articulated poses share the saddle origin, including when mirrored.
export function drawCavalryPainting(g, image, p, row, rim) {
  g.save();
  g.translate(p.destX, p.destY);
  g.scale(p.scale, p.scale);
  g.drawImage(image, p.sourceX, p.sourceY, p.sourceW, p.sourceH, 0, 0, p.sourceW, p.sourceH);
  const x = row === 0 ? 115 : 116;
  const y = row === 0 ? 186 : 194;
  g.fillStyle = rim;
  g.strokeStyle = '#e9c780';
  g.lineWidth = 1.1;
  g.beginPath();
  g.arc(x, y, 5.6, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#fff1bc';
  g.beginPath();
  g.moveTo(x, y - 3.7);
  g.lineTo(x + 2.2, y);
  g.lineTo(x, y + 3.7);
  g.lineTo(x - 2.2, y);
  g.closePath();
  g.fill();
  g.restore();
}
