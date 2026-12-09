// A freestanding cast-iron gas lamp. The lamp stays upright in the view,
// while its foot and shadow sit in the same map coordinates as the paving.
const STAMP_SCALE = 4;
const STAMP_WIDTH = 14;
const STAMP_HEIGHT = 42;
let lampImage;

function makeLamp() {
  const image = document.createElement('canvas');
  image.width = STAMP_WIDTH * STAMP_SCALE;
  image.height = STAMP_HEIGHT * STAMP_SCALE;
  const g = image.getContext('2d');
  g.scale(STAMP_SCALE, STAMP_SCALE);
  g.translate(STAMP_WIDTH / 2, STAMP_HEIGHT - 1);

  function panel(points, fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
    g.closePath();
    g.fill();
  }
  const iron = g.createLinearGradient(-2, 0, 2, 0);
  iron.addColorStop(0, '#292d2a');
  iron.addColorStop(0.28, '#697067');
  iron.addColorStop(0.46, '#444a45');
  iron.addColorStop(1, '#1d2423');
  // Faceted pedestal, fluted shaft and cast collars.
  panel([-2.7,0, -2.7,-.9, -1.65,-1.6, -1.45,-6.2, -.82,-8.2,
    -.64,-24.8, .64,-24.8, .82,-8.2, 1.45,-6.2, 1.65,-1.6, 2.7,-.9, 2.7,0], iron);
  g.fillStyle = '#848478';
  g.fillRect(-1.6,-5.7, .34,3.8);
  g.fillStyle = '#313b35';
  for (const [z, w] of [[-1.45,4.5],[-6.7,3.2],[-8.1,2.25],[-24.6,2.5]]) {
    g.fillRect(-w / 2,z,w,.62);
  }
  // A six-sided glass housing narrows into a socket. The darker return and
  // fine iron mullion preserve its volume even at normal RTS zoom.
  panel([-1.4,-24.5, -2.8,-25.7, -4.45,-32.9, 4.45,-32.9, 2.8,-25.7, 1.4,-24.5], '#252d29');
  const glass = g.createLinearGradient(0,-32.4,0,-25.8);
  glass.addColorStop(0,'#9c8a65');
  glass.addColorStop(.48,'#d6c194');
  glass.addColorStop(1,'#ecd2a0');
  panel([-3.7,-32.3, -1.1,-32.6, -.65,-25.9, -2.2,-26.2], '#bdaf8c');
  panel([-.76,-32.6, 2.35,-32.45, 1.65,-26.1, -.32,-25.86], glass);
  panel([2.7,-32.4, 3.8,-32.6, 2.29,-26.25, 1.99,-26.1], '#897e65');
  g.fillStyle = '#fff0b7';
  g.beginPath(); g.ellipse(.46,-27.8,.46,1.2,.06,0,Math.PI*2); g.fill();
  // Pitched copper cap with two separate weathered faces and a turned finial.
  panel([-4.9,-33, -4.9,-33.65, -2.3,-34.6, -.6,-36.5, .55,-36.5,
    2.4,-34.6, 4.9,-33.65, 4.9,-33], '#303832');
  panel([-4.8,-33.65, -2.3,-34.6, -.6,-36.5, -.9,-33.65], '#76786a');
  panel([-.9,-33.65, -.45,-36.5, .4,-36.5, 2,-33.65], '#555d52');
  g.fillStyle = '#414a40'; g.fillRect(-.38,-38.5,.76,2.6);
  g.beginPath(); g.arc(0,-38.5,.67,0,Math.PI*2); g.fill();
  return image;
}

export function drawHogwartsLantern(ctx, lantern, rotation) {
  lampImage ||= makeLamp();
  const scale = Math.max(.78,Math.min(1.08,lantern.height / 39));
  ctx.save();
  ctx.translate(lantern.x,lantern.y);
  ctx.rotate(-rotation);
  ctx.drawImage(lampImage,-STAMP_WIDTH * scale / 2,-(STAMP_HEIGHT - 1) * scale,
    STAMP_WIDTH * scale, STAMP_HEIGHT * scale);
  ctx.restore();
}

export function drawHogwartsLanternGround(ctx, lantern) {
  const scale = Math.max(.78,Math.min(1.08,lantern.height / 39));
  ctx.save();
  ctx.translate(lantern.x,lantern.y);
  ctx.scale(scale,scale);
  ctx.strokeStyle = 'rgba(44,42,40,.17)';
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(9,8); ctx.stroke();
  ctx.fillStyle = 'rgba(44,42,40,.11)';
  ctx.beginPath(); ctx.ellipse(9.9,8.8,2.7,1.55,.68,0,Math.PI*2); ctx.fill();
  ctx.fillStyle = 'rgba(44,42,40,.24)';
  ctx.beginPath(); ctx.ellipse(.5,.5,2.9,1.1,0,0,Math.PI*2); ctx.fill();
  ctx.restore();
}
