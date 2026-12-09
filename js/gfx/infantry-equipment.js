// Sockets in each registered painting's cropped source pixels. Keeping these
// with the equipment lets the original hand, body centre and feet register
// unchanged throughout the march and thrust.
const WALK_PIKE_X = [[59,37,59,46,50,75],[56,44,64,55,49,77]];
const WALK_MUSKET_X = [[14,11,22,10,5,3],[7,16,25,18,6,11]];
const WALK_PACK_X = [[47,55,55,43,39,43],[38,49,52,50,41,47]];
const STANDING_PACK_X = [[14,55,58,55],[19,57,61,62]];
const STANDING_PIKES = [
  [[26,132,28,2],[75,93,2,2],[75,93,2,2],[288,81,418,18]],
  [[35,129,40,2],[72,92,4,9],[75,117,2,34],[296,71,437,22]],
];
const STANDING_MUSKETS = [
  [[231,63,301,4],[37,58,9,9],[35,58,8,9],[330,59,407,59]],
  [[230,63,289,5],[45,58,21,10],[45,58,21,10],[357,75,435,75]],
];

export function infantryEquipment(key, row, frame, pose) {
  if (!pose || !['partisans','partisansWalk','musketeers','musketeersWalk'].includes(key)) return null;
  const pike = key.startsWith('partisans'), walking = key.endsWith('Walk');
  const point = (x,y) => ({ x: pose.destX + x*pose.scale, y: pose.destY + y*pose.scale });
  let pair;
  if (walking && pike) {
    const x = WALK_PIKE_X[row][frame];
    pair = [x+4,106,x,3];
  } else if (walking) {
    const x = WALK_MUSKET_X[row][frame];
    pair = [x+27,62,x,6];
  } else {
    pair = (pike ? STANDING_PIKES : STANDING_MUSKETS)[row][frame];
  }
  const root = point(pair[0],pair[1]), head = point(pair[2],pair[3]);
  const length = Math.hypot(head.x-root.x,head.y-root.y);
  const ux = (head.x-root.x)/length, uy = (head.y-root.y)/length;
  const extension = pike ? 17.5 : (row === 0 ? 3.0 : 0.9);
  const pack = pike ? null : point((walking ? WALK_PACK_X : STANDING_PACK_X)[row][frame],pose.sourceH*0.32);
  return { pike, row, root, head, ux, uy, length, extension, pack };
}

export function includeInfantryEquipment(box, kit) {
  if (!kit) return box;
  const ex = kit.head.x + kit.ux*kit.extension, ey = kit.head.y + kit.uy*kit.extension;
  const x = Math.floor(Math.min(box.x, ex-3, kit.pack ? kit.pack.x-5 : Infinity));
  const y = Math.floor(Math.min(box.y, ey-3));
  return { x, y, w: Math.ceil(Math.max(box.x+box.w,ex+3))-x,
    h: Math.ceil(Math.max(box.y+box.h,ey+3))-y };
}

export function paintInfantryPack(g, kit) {
  if (!kit?.pack) return;
  // A folded blanket, two buff leather ties and a flap on the pack just behind
  // the shoulder. Draw before the figure so the coat always covers its harness.
  g.save(); g.translate(kit.pack.x, kit.pack.y); g.rotate(0.16);
  const leather = g.createLinearGradient(-4,0,3,0);
  leather.addColorStop(0,'#342e25'); leather.addColorStop(.28,'#6f5940');
  leather.addColorStop(.75,'#805f40'); leather.addColorStop(1,'#463a2e');
  g.fillStyle = leather; g.beginPath(); g.roundRect(-3.7,-.4,7.4,6.7,1.1); g.fill();
  g.fillStyle = '#534634'; g.fillRect(-3.5,1.8,6.8,.55);
  const wool = g.createLinearGradient(0,-2.45,0,1.1);
  wool.addColorStop(0,'#6c6858'); wool.addColorStop(.24,'#a79879');
  wool.addColorStop(.52,'#8a826b'); wool.addColorStop(1,'#555447');
  g.fillStyle = wool; g.beginPath(); g.roundRect(-4.1,-2.45,8.7,3.6,1.3); g.fill();
  for (const x of [-2.65,2.2]) {
    g.fillStyle = '#564635'; g.fillRect(x,-2.4,.88,7.3);
    g.fillStyle = '#b79865'; g.fillRect(x+.17,-2.3,.35,3.2);
  }
  g.restore();
}

function headOutline(g, length) {
  g.beginPath();
  g.moveTo(-.15,-.55); g.lineTo(1.5,-2.4); g.lineTo(length*.48,-4.2);
  g.lineTo(length+1.0,-2.8); g.lineTo(length+1,2.8);
  g.lineTo(length*.48,4.2); g.lineTo(1.5,2.4); g.lineTo(-.15,.55); g.closePath();
}

export function paintInfantryWeapon(g, kit, image, p) {
  if (!kit) return;
  const { root,head,ux,uy,length,extension } = kit;
  g.save(); g.translate(root.x,root.y); g.transform(ux,uy,-uy,ux,0,0);
  if (kit.pike) {
    // Move the actual painted iron and cloth up an ash haft. The original
    // blade silhouette and tassel differ between the two nations.
    g.save(); g.globalCompositeOperation = 'destination-out'; headOutline(g,length); g.fill(); g.restore();
    const grain = g.createLinearGradient(0,-.52,0,.52);
    grain.addColorStop(0,'#c1a378'); grain.addColorStop(.34,'#9c794f');
    grain.addColorStop(.64,'#75583e'); grain.addColorStop(1,'#43372d');
    g.fillStyle = grain; g.fillRect(-.55,-.52,extension+1.1,1.04);
    g.translate(extension,0);
    g.save(); headOutline(g,length); g.clip();
    g.transform(ux,-uy,uy,ux,0,0); g.translate(-root.x,-root.y);
    g.drawImage(image,p.sourceX,p.sourceY,p.sourceW,p.sourceH,p.destX,p.destY,p.destW,p.destH);
    g.restore();
    g.fillStyle = '#81725d'; g.fillRect(-.5,-.56,.46,1.12);
    g.fillStyle = '#e0dbc9'; g.beginPath(); g.moveTo(length-.22,0);
    g.lineTo(length-2.8,-.29); g.lineTo(length-3.4,-.10); g.fill();
  } else {
    // The barrel catches a cool top light. Its fixed blade tapers along the
    // line already established in the source painting; the stock stays wood.
    g.fillStyle = '#635f54'; g.fillRect(length-.45,-.48,.68,.96);
    g.beginPath(); g.moveTo(length-.2,-.27); g.lineTo(length+extension,-.51);
    g.lineTo(length+.6,.23); g.lineTo(length-.2,.25); g.closePath();
    g.fillStyle = '#b9c1bf'; g.fill();
    g.strokeStyle = '#b2b2a5'; g.lineWidth = .27; g.beginPath();
    g.moveTo(.6,-.17); g.lineTo(length-.35,-.25); g.stroke();
  }
  g.restore();
}
