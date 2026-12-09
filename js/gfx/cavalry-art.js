// Source-space lower contours of the eight posed paintings. The scan includes
// a grey studio floor joined to the farrier's shoes. Follow each sole down
// individually, keeping the space between the legs transparent on any ground.
// x is measured from the crop's left edge, y upward from its bottom edge.
const SOLES = [
  [
    [[0,34],[27,34],[30,17],[48,16],[55,18],[51,32],[88,32],[92,21],[110,20],[118,22],[113,30],[185,22],[190,5],[208,4],[215,6],[210,19],[220,18],[226,10],[243,9],[249,12],[245,17],[313,17]],
    [[0,34],[12,34],[15,29],[24,28],[32,32],[66,33],[66,25],[78,24],[86,28],[88,41],[342,41],[354,30],[371,28],[383,32],[385,35]],
    [[0,24],[111,24],[117,8],[136,7],[145,10],[143,25],[310,25]],
    [[0,35],[10,35],[14,29],[24,28],[33,32],[59,35],[61,26],[74,25],[81,29],[83,36],[198,23],[207,6],[222,5],[234,8],[227,21],[448,21]],
  ], [
    [[0,34],[29,34],[32,21],[46,18],[57,20],[50,34],[89,34],[94,26],[108,25],[116,27],[112,34],[186,26],[192,10],[211,9],[220,11],[211,24],[220,25],[226,15],[243,14],[250,18],[245,23],[320,23]],
    [[0,49],[4,49],[5,41],[18,39],[26,43],[27,48],[57,49],[61,41],[74,40],[81,42],[84,51],[341,48],[350,34],[365,34],[375,39],[410,42]],
    [[0,31],[111,31],[118,14],[135,13],[148,17],[143,30],[324,30]],
    [[0,45],[12,45],[15,37],[26,36],[33,39],[66,43],[66,32],[79,31],[88,34],[90,43],[211,29],[218,12],[236,11],[245,14],[240,26],[438,26]],
  ],
];

// The lower rear corner of each saddlecloth, measured on a normalised
// 160 × 145 tracing of each original crop. Leave boot, reins and coat clear.
const CLOTH = [
  [[34,85],[48,85],[42,87],[33,85]], [[30,88],[40,87],[31,89],[31,86]],
  [[40,87],[43,87],[44,86],[42,87],[43,87],[46,87]], [[36,88],[36,89],[36,89],[36,90],[36,89],[36,89]],
];

function cavalryCloth(g, p, row, frame, walk, rim) {
  const [u, v] = CLOTH[row + (walk ? 2 : 0)][frame];
  g.save();
  g.scale(p.sourceW / 160, p.sourceH / 145);
  g.translate(u, v);
  g.beginPath();
  g.moveTo(0, 0); g.quadraticCurveTo(1, -8, 5, -17);
  g.lineTo(13, -16); g.quadraticCurveTo(10, -9, 10, -1);
  g.closePath();
  g.fillStyle = rim; g.globalAlpha = 0.85; g.fill(); g.globalAlpha = 1;
  g.strokeStyle = '#bda477'; g.lineWidth = 0.95; g.stroke();
  // Embroidered diamond on the squadron facing.
  g.fillStyle = '#e8c78a'; g.beginPath();
  g.moveTo(6.8, -11.5); g.lineTo(8.4, -8.8); g.lineTo(5.9, -6.1);
  g.lineTo(4.3, -8.8); g.closePath(); g.fill();
  g.restore();
}

function cavalryBlade(g, p, row) {
  // The guard is painted into the figure. Trace the blade from that exact
  // socket. A shaded fuller and brighter cutting edge survive minification.
  g.save(); g.translate(-p.sourceX, -p.sourceY);
  const english = row === 0;
  const x = english ? 1387 : 1406, y = english ? 158 : 615;
  const tipX = english ? 1519 : 1516, tipY = english ? 125 : 571;
  g.beginPath(); g.moveTo(x, y - 2.6);
  g.quadraticCurveTo(tipX - 30, tipY + 15, tipX, tipY);
  g.quadraticCurveTo(tipX - 18, tipY + 22, x, y + 3.4);
  g.closePath(); g.fillStyle = '#94a5ab'; g.fill();
  g.strokeStyle = '#424952'; g.lineWidth = 1.7; g.stroke();
  g.beginPath(); g.moveTo(x + 1, y + 2);
  g.quadraticCurveTo(tipX - 19, tipY + 20, tipX - 1, tipY + 1);
  g.lineWidth = 2.4; g.strokeStyle = '#f3e8c8'; g.stroke(); g.restore();
}

export function drawCavalryPainting(g, image, p, row, frame, walk, rim) {
  g.save(); g.translate(p.destX, p.destY); g.scale(p.scale, p.scale);
  if (!walk) {
    g.beginPath(); g.moveTo(0, 0); g.lineTo(p.sourceW, 0);
    const contour = SOLES[row][frame];
    for (let i = contour.length - 1; i >= 0; i--) {
      g.lineTo(contour[i][0], p.sourceH - contour[i][1]);
    }
    // The neighboring horse's muzzle enters the left edge of the charge cell.
    if (frame === 3) {
      g.lineTo(0, p.sourceH * 0.52); g.lineTo(20, p.sourceH * 0.42);
      g.lineTo(20, 0);
    }
    g.closePath();
    // The far edge of the Ottoman collected stride contains a few pixels of
    // the next horse, level with its barrel and behind the raised foreleg.
    if (row === 1 && frame === 2) {
      g.rect(310, 248, 14, 42);
      g.rect(320, 358, 4, 21);
    }
    g.clip('evenodd');
  } else if (row === 1 && frame === 1) {
    g.beginPath(); g.rect(0, 0, p.sourceW, p.sourceH); g.rect(241, 201, 4, 19);
    g.clip('evenodd');
  }
  g.drawImage(image, p.sourceX, p.sourceY, p.sourceW, p.sourceH, 0, 0, p.sourceW, p.sourceH);
  cavalryCloth(g, p, row, frame, walk, rim);
  if (!walk && frame === 3) cavalryBlade(g, p, row);
  g.restore();
}
