// All landmarks are expressed in the final, cropped elevation. A roof, a
// lantern and the fire that replaces it must still agree after a camera turn.
export const TOWER_RISE = 1.62; // additional shaft height in tower widths
export const OTTOMAN_HALL_WIDTH = 256;

// Width relative to the divan, centre of the footprint, lamp sockets,
// cypresses (x, ground line, height in local units), hanging standards.
const sites = {
  town_center: [1, .825, [[.54,.67],[.67,.62],[.305,.80]], [[.055,.915,62],[.948,.854,56]], [[.40,.53,14,35],[.87,.46,12,30]]],
  house: [.49, .815, [[.34,.76]], [[.88,.917,31]]],
  mill: [.52, .82, [[.34,.76],[.815,.72]], [[.92,.85,28]]],
  lumber_camp: [.61, .77, [[.37,.69],[.56,.585],[.773,.495]]],
  mine: [.55, .79, [[.226,.59],[.555,.59],[.815,.54]]],
  barracks: [.84, .76, [[.58,.594],[.701,.55],[.35,.636]], [[.07,.92,37],[.953,.798,36]], [[.315,.405,9,24],[.835,.233,8,22]]],
  stable: [.88, .745, [[.63,.755],[.797,.64],[.505,.40]], [[.084,.814,35],[.949,.778,32]]],
  foundry: [.80, .79, [[.38,.715],[.65,.593],[.808,.538]]],
  tower: [.42, .925, [[.247,.87],[.362,.863]]],
  castle: [2.25, .74, [[.518,.79],[.613,.77],[.39,.591],[.675,.50]], [[.31,.954,56],[.79,.905,52]], [[.445,.345,13,36],[.56,.333,13,36],[.475,.692,11,29],[.638,.67,11,29]]],
  school: [.88, .76, [[.417,.557],[.602,.557],[.392,.86],[.612,.86]], [[.072,.858,43],[.934,.858,43]], [[.32,.289,9,24],[.68,.289,9,24]]],
  pool: [.70, .77, [[.364,.578],[.582,.606],[.78,.75]], [[.065,.78,37],[.944,.82,36]]],
  beach: [.90, .73, [[.42,.46],[.65,.395],[.852,.347]]],
  printer_shop: [.73, .79, [], [[.084,.83,40],[.925,.83,42]]],
  park: [.92, .68, [], [[.115,.76,48],[.866,.79,41]]],
  playground: [.82, .70, [], [[.133,.77,36],[.872,.77,38]]],
};
const homes = {
  ottomanOrielHouse: [[.34,.74],[.525,.741]],
  ottomanMerchantHouse: [[.328,.735],[.527,.73]],
};
export function ottomanWidth(type) { return sites[type]?.[0] * OTTOMAN_HALL_WIDTH || 0; }
export function ottomanBase(type) { return sites[type]?.[1]; }
export function ottomanFacing(placement = 0, camera = 0) {
  return Math.cos(placement + camera) < -.001 ? -1 : 1;
}

function oval(g, x, y, rx, ry, color) {
  g.fillStyle = color;
  g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI); g.fill();
}

function standard(g, x, y, w, h, slope) {
  g.save();
  g.translate(x,y); g.transform(1, slope, 0, 1, 0, 0);
  g.fillStyle = '#52331e'; g.fillRect(-w*.68,-1,w*1.36,1.4);
  for (const side of [-1,1]) oval(g,side*w*.68,-.4,1,1,'#edbc63');
  const cloth = g.createLinearGradient(-w/2,0,w/2,0);
  for (const [t,c] of [[0,'#681a13'],[.24,'#bf3922'],[.54,'#841811'],[.81,'#aa2816'],[1,'#53100c']]) cloth.addColorStop(t,c);
  g.fillStyle = cloth;
  g.beginPath(); g.moveTo(-w/2,0); g.lineTo(w/2,0); g.lineTo(w/2,h*.82);
  g.lineTo(0,h); g.lineTo(-w/2,h*.82); g.closePath();
  g.shadowColor = '#27140ccc'; g.shadowBlur = 4; g.shadowOffsetY = 4;
  g.fill(); g.shadowBlur = g.shadowOffsetY = 0;
  g.lineWidth = .55; g.strokeStyle = '#e2b059'; g.stroke();
  g.fillStyle = '#edbd66'; g.fillRect(-w/2,1,w,.9); g.fillRect(-w/2,h*.76,w,.7);
  // Embroidered crescent, cut from the same piece of cloth.
  g.beginPath(); g.arc(0,h*.39,w*.315,0,Math.PI*2);
  g.arc(w*.1,h*.36,w*.256,0,Math.PI*2); g.fill('evenodd');
  g.restore();
}

// Insert two new storeys along the V-shaped bed joint below the corbels.
// Keep the authored lookout, balcony, door and battered footing at 1:1.
export function drawOttomanTower(g, image, source, left, top, w, h, random) {
  const rise = w*TOWER_RISE, original = h-rise, seam = top + original*.638;
  for (const upper of [false,true]) {
    const y = seam + (upper ? 0 : rise);
    const edge = upper ? top : top+h;
    g.save(); g.beginPath(); g.moveTo(left,edge); g.lineTo(-left,edge);
    g.lineTo(-left,y-w*.24); g.lineTo(0,y); g.lineTo(left,y-w*.24); g.closePath();
    g.clip();
    g.drawImage(image,source.x,source.y,source.width,source.height,left,upper?top:top+rise,w,original);
    g.restore();
  }
  const face = w*.399;
  for (const side of [-1,1]) {
    const sun = side > 0;
    g.save(); g.translate(0,seam); g.transform(side,-.48,0,1,0,0);
    g.fillStyle = sun ? '#867560' : '#4b4031'; g.fillRect(0,-1,face,rise+2);
    const row = rise/36;
    for (let i=0; i<36; i++) {
      const y = i*row;
      let x = 0;
      while (x < face) {
        const len = Math.min(face-x, x===0 && i%2 ? 4 : random(7,12));
        const shade = Math.floor(random(-14,12)) + (sun ? 198 : 119);
        g.fillStyle = 'rgb('+shade+','+(shade-18)+','+(shade-43)+')';
        g.fillRect(x,y,len-.24,row-.26);
        g.fillStyle = 'rgba(255,239,198,.38)'; g.fillRect(x,y,len-.24,.33);
        g.fillStyle = 'rgba(54,32,20,.16)';
        for (let j=0;j<7;j++) g.fillRect(x+random(0,len),y+random(0,row),.45,.29);
        x += len;
      }
    }
    // Break up the flat courses with grain sampled from the dressed pier
    // next to the original door. Keep the same sunward and shaded faces.
    g.save();
    g.globalAlpha = .47;
    for (let i=0; i<10; i++) {
      g.drawImage(image,sun?518:384,1118+i*7,69,60,0,i*rise/10,face,rise/10);
    }
    g.restore();
    for (const y of [0,rise*.5,rise]) {
      g.fillStyle = '#382914'; g.fillRect(-.2,y-2,face+1.4,5);
      g.fillStyle = sun?'#ecd8b3':'#978169'; g.fillRect(-.2,y-2,face+1.4,3.7);
      g.fillStyle = sun?'#1c666a':'#194045'; g.fillRect(0,y-1.4,face+1,2.5);
      for (let x=1; x<face; x+=3) oval(g,x,y-.1,.68,.83,'#cfba84');
    }
    for (const cy of [rise*.23,rise*.73]) {
      for (const x of [face*.26,face*.74]) {
        g.beginPath(); g.moveTo(x-3.5,cy+7); g.lineTo(x-3.5,cy-4);
        g.quadraticCurveTo(x-3.5,cy-8,x,cy-10); g.quadraticCurveTo(x+3.5,cy-8,x+3.5,cy-4);
        g.lineTo(x+3.5,cy+7);
        g.strokeStyle = sun?'#a56541':'#613b28'; g.lineWidth=1.6; g.stroke();
        g.fillStyle = sun?'#71604c':'#483a2d'; g.fill();
        g.fillStyle = '#19181a'; g.fillRect(x-1.45,cy-5,2.9,12);
        g.fillStyle = '#a18664'; g.fillRect(x-1.45,cy-1,2.9,.48);
        g.fillRect(x-.2,cy-5,.4,12);
        g.fillStyle = '#d6b589'; g.fillRect(x-4.3,cy+7,8.6,1.2);
      }
    }
    const shade = g.createLinearGradient(0,0,0,18);
    shade.addColorStop(0,'#26180dbc'); shade.addColorStop(1,'#26180d00');
    g.fillStyle=shade; g.fillRect(0,0,face,18);
    if (sun) standard(g,face*.5,rise*.49,12,44,0);
    g.restore();
  }
}

function cypress(g, x, y, h, random) {
  const r = h*.118;
  oval(g,x+2,y,r*1.55,2.6,'#261f1866');
  const pot = g.createLinearGradient(x-r,0,x+r,0);
  pot.addColorStop(0,'#774221'); pot.addColorStop(.36,'#d89157'); pot.addColorStop(1,'#462612');
  oval(g,x,y-4,r,5,pot); oval(g,x,y-7,r*1.16,2.1,pot);
  oval(g,x,y-7.6,r,1.45,'#46301b');
  g.fillStyle='#513621'; g.fillRect(x-1,y-12,2,5);
  for (let i=0;i<450;i++) {
    const t = (i+1)/450;
    const radius = r*Math.pow(Math.sin(t*Math.PI),.46)*(1.22-.68*t);
    const dx = random(-1,1);
    const light = random(0,.75) - dx*.34 + t*.18;
    oval(g,x+dx*radius,y-10-t*(h-10),.27+radius*.155,.7+radius*.17,
      light>.95?'#919443':light>.63?'#646c2d':light>.36?'#424f25':'#213420');
  }
}

function lantern(g,x,y,k) {
  g.save(); g.translate(x,y); g.scale(k,k);
  const glow = g.createRadialGradient(0,0,0,0,0,10);
  glow.addColorStop(0,'#ffbf54ce'); glow.addColorStop(.42,'#fb942856'); glow.addColorStop(1,'#fe852000');
  g.fillStyle=glow; g.fillRect(-10,-10,20,20);
  g.fillStyle='#432917'; g.fillRect(-.35,-6,.7,10);
  oval(g,0,0,2.25,3.9,'#412914'); oval(g,0,0,1.62,2.65,'#ffae32');
  oval(g,-.33,-.12,.84,2.09,'#fff8bd');
  for(const dy of [-2.65,2.65]) {
    g.fillStyle='#895528'; g.fillRect(-2.25,dy-.45,4.5,.9);
    g.fillStyle='#ffdc84'; g.fillRect(-2.25,dy-.45,2,.42);
  }
  g.restore();
}

export function finishOttomanFacade(g,type,key,left,top,w,h,damage,random) {
  const [, , sockets, trees=[], banners=[]] = sites[type];
  g.save(); g.translate(left,top);
  g.globalCompositeOperation='source-atop';
  const light=g.createLinearGradient(w*.2,0,w*.75,h);
  light.addColorStop(0,'#ffd07822'); light.addColorStop(.47,'#ffcb8006'); light.addColorStop(1,'#2419283c');
  g.fillStyle=light; g.fillRect(0,0,w,h);
  if (damage) {
    g.fillStyle=damage===2?'#281b19a6':'#34222342'; g.fillRect(0,0,w,h);
  }
  g.globalCompositeOperation='source-over';
  if (damage<2) {
    for(const [x,y,width,height] of banners) standard(g,w*x,h*y,width,height,type==='school'?0:-.35);
    for(const [x,y] of homes[key] || sockets) lantern(g,w*x,h*y,Math.min(1.1,Math.max(.68,w/150)));
  }
  for(const [x,y,height] of trees) cypress(g,w*x,h*y,height,random);
  g.restore();
}

// Sample solid pixels once at bake time. Even slender spires, sails and open
// colonnades then receive flames on masonry instead of in the transparent sky.
export function ottomanFireSites(g, box, scale, frame) {
  const {left, top, w, h} = frame;
  const count = w > 300 ? 13 : w > 135 ? 8 : 5;
  const sample = document.createElement('canvas');
  sample.width = 72; sample.height = 96;
  const read = sample.getContext('2d', {willReadFrequently:true});
  read.drawImage(g.canvas,(left-box[0])*scale,(top-box[1])*scale,w*scale,h*scale,0,0,72,96);
  const pixels = read.getImageData(0,0,72,96).data;
  const result = [];
  for (let i=0; i<count; i++) {
    const x = Math.round(36 + ((i*.618 + .5)%1 - .5)*54);
    const rows = [];
    for (let y=3; y<87; y++) {
      if (pixels[(y*72+x)*4+3]>200) rows.push(y);
    }
    if (rows.length) {
      const v = rows[Math.floor(rows.length * [.22,.52,.15,.74][i%4])]/96;
      result.push({u:x/72,v});
    }
  }
  return result;
}

const clamp = t => Math.max(0,Math.min(1,t));
export function ottomanBuildLine(progress) {
  return 1 - Math.pow(clamp((progress-.035)/.9),.82);
}

// Stagger adjoining bays by a few courses. The last course and temporary
// scaffold both clear before the completed stamp replaces the building site.
export function drawOttomanSite(g, b, sprite, time, scaffold) {
  const {left,top,w,h} = sprite.ottoman;
  const p = clamp(b.progress), bottom = top+h;
  const line = ottomanBuildLine(p);
  const bays = Math.ceil(w/16);
  const alpha = clamp((1-p)*12);
  const y = top+line*h;
  g.save();
  g.globalAlpha *= alpha;
  oval(g,0,0,w*.53,Math.max(8,bottom*.95),'#43322785');
  oval(g,0,0,w*.49,Math.max(6,bottom*.85),'#876847');
  g.restore();
  g.save(); g.beginPath();
  for(let i=0;i<bays;i++) {
    const stagger = Math.min(6,line*h,(1-line)*h)*Math.sin(i*3.7+b.id);
    const x = left+i*w/bays;
    const edge = i===0?sprite.x:x;
    const end = i===bays-1?sprite.x+sprite.w:x+w/bays;
    const course = y+stagger;
    g.rect(edge,course,end-edge+.12,sprite.y+sprite.h-course);
  }
  g.clip();
  if(p>.035) g.drawImage(sprite.c,sprite.x,sprite.y,sprite.w,sprite.h);
  g.restore();
  if (!alpha) return;
  g.save(); g.globalAlpha *= alpha;
  scaffold(g,{w:w*.94},top,bottom,1-line);
  // A timber hoist raises blocks to the active deck, with a short pause to unload.
  const boomY = Math.max(top-6,y-18);
  const x = w*.39, loadX = x-16;
  const phase = (time*.42 + b.id*.17)%1;
  const loadY = bottom-7-(bottom-boomY-14)*(.5-.5*Math.cos(phase*2*Math.PI));
  g.fillStyle='#543722'; g.fillRect(x,boomY,2.5,bottom-boomY);
  g.fillRect(loadX-3,boomY,x-loadX+8,2);
  g.fillStyle='#c39762'; g.fillRect(loadX-3,boomY,x-loadX+8,.7);
  g.fillRect(loadX,boomY,.85,loadY-boomY);
  oval(g,loadX,boomY+1,1.75,1.75,'#44322a');
  g.fillStyle='#523920'; g.fillRect(loadX-5,loadY,10,4.8);
  g.fillStyle='#d2b385'; g.fillRect(loadX-4,loadY,8,3.4);
  g.fillStyle='#fff0c4'; g.fillRect(loadX-4,loadY,8,.7);
  g.restore();
}

// Each bay fails at its own time. Both fire and masonry use this ballistic
// trajectory, measured from the top of the painting down to its foundations.
export function ottomanFall(progress, u, v, id) {
  const delay = .095 + .11*Math.sin(u*14+id)**2 + (1-v)*.08;
  const t = clamp((progress-delay)/.59);
  const drop = Math.min(1-v,t*t);
  return {drop, drift:Math.sin(29*u+id)*drop*.13,
    fade:clamp((1-v-t*t)*7+.86)*clamp((1-progress)*6)};
}

export function drawOttomanCollapse(g,b,sprite,progress) {
  const {left,top,w,h} = sprite.ottoman;
  const cols = Math.ceil(w/25), rows = Math.ceil(h/23);
  // Adjacent pieces share jagged fracture edges, so there are no holes
  // before impact and no grid of square tiles during the fall.
  const joint = (i,j) => [
    left + (i + (i>0 && i<cols ? .32*Math.sin(i*7+j*12.7+b.id) : 0))*w/cols,
    top + (j + (j>0 && j<rows ? .31*Math.cos(j*4+i*13.8+b.id) : 0))*h/rows,
  ];
  const base = ottomanBuildLine(b.builtFraction ?? 1);
  const sx = sprite.c.width/sprite.w, sy = sprite.c.height/sprite.h;
  for (let i=0;i<cols;i++) {
    const u = (i+.5)/cols;
    for(let j=0;j<rows;j++) {
      const v = Math.max(base,j/rows);
      const height = ((j+1)/rows-v)*h;
      if (height<=0) continue;
      const {drop,drift,fade} = ottomanFall(progress,u,v,b.id);
      if (fade<=0) continue;
      const polygon = [joint(i,j),joint(i+1,j),joint(i+1,j+1),joint(i,j+1)];
      const xs = polygon.map(pt=>pt[0]), ys = polygon.map(pt=>pt[1]);
      const x = Math.min(...xs), y = Math.max(top+base*h, Math.min(...ys));
      const width = Math.max(...xs)-x, extent = Math.max(...ys)-y;
      if (extent<=0) continue;
      const cx=x+width/2, cy=y+extent/2;
      g.save(); g.globalAlpha *= fade;
      g.translate(cx+drift*w,cy+drop*h);
      g.rotate(drift*5.6 + drop*Math.cos(j*3+i*7)*.64);
      g.translate(-cx,-cy);
      g.beginPath(); g.moveTo(...polygon[0]);
      for(let n=1;n<4;n++) g.lineTo(...polygon[n]);
      g.closePath(); g.clip();
      g.drawImage(sprite.c,(x-sprite.x)*sx,(y-sprite.y)*sy,width*sx,extent*sy,x,y,width,extent);
      g.restore();
    }
  }
}
