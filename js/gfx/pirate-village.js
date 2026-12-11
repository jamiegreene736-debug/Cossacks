import { constructionHeight } from './hogwarts-village.js';

// Each pivot and effect site is registered to the unmirrored cutout.
function port(type, name, w, h, width, base, sites) {
  return { key: 'pirate_' + type, name, w, h, width, base, sites };
}
export const PIRATE_PORT = Object.freeze({
  town_center: port('town_center','Shipwreck Hall',342,360,320,.81,[[.23,.68],[.74,.69],[.40,.53],[.58,.33],[.32,.38],[.65,.63]]),
  castle: port('castle','Skull Keep',382,357,460,.82,[[.25,.56],[.72,.62],[.38,.36],[.58,.25],[.14,.67],[.55,.72],[.81,.46]]),
  tower: port('tower','Wraith Light',222,360,225,.87,[[.52,.22],[.36,.62],[.65,.72],[.45,.48],[.58,.83]]),
  house: port('house','Smuggler’s Shack',322,311,136,.80,[[.23,.62],[.76,.65],[.54,.35],[.44,.74],[.26,.33]]),
  barracks: port('barracks','The Crooked Anchor',351,302,241,.81,[[.28,.64],[.73,.68],[.36,.32],[.61,.46],[.85,.58]]),
  stable: port('stable','Bonehorse Stables',378,301,246,.82,[[.31,.48],[.69,.69],[.41,.64],[.67,.35],[.21,.77]]),
  foundry: port('foundry','Ghost Shipyard',355,302,220,.80,[[.24,.67],[.58,.62],[.38,.33],[.69,.47],[.43,.78]]),
  mill: port('mill','Saltwind Mill',356,326,168,.81,[[.32,.45],[.64,.56],[.28,.76],[.52,.32],[.82,.71]]),
  lumber_camp: port('lumber_camp','Driftwood Yard',347,320,177,.79,[[.39,.49],[.74,.63],[.23,.65],[.51,.32],[.42,.74]]),
  dairy_barn: port('dairy_barn','Castaway Barn',375,342,185,.80,[[.22,.68],[.69,.53],[.31,.34],[.52,.61],[.79,.68]]),
  marketplace: port('marketplace','Freeport Bazaar',359,300,210,.80,[[.19,.55],[.68,.72],[.37,.41],[.54,.25],[.85,.55]]),
  mine: port('mine','Treasure Vault',359,352,166,.82,[[.42,.48],[.73,.65],[.19,.65],[.56,.24],[.38,.73]]),
});

const lamps = {
  house:[[.15,.50]], town_center:[[.1,.61]], barracks:[[.51,.78],[.80,.78]], stable:[[.29,.47]],
  foundry:[[.24,.73]], marketplace:[[.5,.64]], mine:[[.49,.42]], dairy_barn:[[.38,.62]],
};

function glow(g,x,y,r,color) {
  const wash = g.createRadialGradient(x,y,0,x,y,r);
  wash.addColorStop(0,color);
  wash.addColorStop(1,'#42f6bb00');
  g.fillStyle = wash;
  g.fillRect(x-r,y-r,2*r,2*r);
}

function corsairFlag(g,t) {
  g.save();
  g.translate(45,4);
  g.fillStyle='#151d23';
  g.beginPath();
  for (let i=0;i<=20;i++) g.lineTo(-i,Math.sin(t-i*.37)*1.1);
  for (let i=20;i>=0;i--) g.lineTo(-i,11+Math.sin(t-i*.37)*1.1-(i>16?i%3:0));
  g.fill();
  g.translate(-9,4+Math.sin(t-3));
  g.fillStyle='#eee0c5';
  g.beginPath(); g.arc(0,0,2.65,0,2*Math.PI); g.fill();
  g.fillRect(-1.5,1,3,2);
  g.fillStyle='#142332';
  g.fillRect(-1.75,-.4,1.3,1.3); g.fillRect(.45,-.4,1.3,1.3);
  g.strokeStyle='#eee0c5'; g.lineWidth=.75;
  g.beginPath(); g.moveTo(-4,3); g.lineTo(4,6); g.moveTo(-4,6); g.lineTo(4,3); g.stroke();
  g.restore();
}

function gibbet(g,t) {
  g.save();
  g.translate(70,4);
  g.rotate(.095*Math.sin(t*.6));
  g.strokeStyle='#32251e'; g.lineWidth=.58;
  g.beginPath(); g.moveTo(0,0); g.lineTo(0,11); g.stroke();
  g.translate(0,16);
  g.fillStyle='#142225dd';
  g.beginPath(); g.ellipse(0,0,3.5,5.7,0,0,2*Math.PI); g.fill();
  g.fillStyle='#c8bd9e'; g.fillRect(-1.4,-3.9,2.8,2.5);
  for (let i=0;i<3;i++) g.fillRect(-1.5,-1+i,3,.6);
  g.fillRect(-1,1,.6,3); g.fillRect(.4,1,.6,3);
  g.strokeStyle='#765532';
  for (const w of [3.6,1.8]) {
    g.beginPath(); g.ellipse(0,0,w,5.7,0,0,2*Math.PI); g.stroke();
  }
  g.fillStyle='#997545'; g.fillRect(-3.4,2,6.8,.7);
  glow(g,0,-2,3,'#58ffbcbf');
  g.restore();
}

// Salvaged planks ride the hoist. Lantern wisps trace the rising deck.
export function drawDockWisps(g,f,progress,time,id) {
  const rise=constructionHeight(progress);
  if (rise<=0 || rise>=1) return;
  const y=f.top+f.h*(1-rise);
  g.save();
  g.globalAlpha *= Math.min(1,rise*6,(1-rise)*7);
  for(let i=0;i<9;i++){
    const phase=(time*.78+i*.41)%1;
    const x=f.left+f.w*(.14+.72*((i*.38+id*.23)%1))+Math.sin(i+time*4)*3;
    const h=y-phase*18+6;
    glow(g,x,h,5*(1-phase)+.7,'#68ffcbce');
    g.fillStyle='#d1fff0';
    g.fillRect(x,h,1,1.6);
  }
  g.restore();
}

export function drawPirateLife(g,f,b,time) {
  const t = time*3 + b.id, pulse = Math.sin(t)*.12 + 1;
  g.save();
  g.translate(f.left,f.top);
  g.scale(f.w/100,f.h/100);
  for (const [x,y] of lamps[b.type] || []) glow(g,x*100,y*100,7*pulse,'#ffbb4ccc');
  switch (b.type) {
    case 'town_center':
      corsairFlag(g,t);
      gibbet(g,t);
      break;
    case 'castle':
      for (const x of [37.7,53.6]) {
        glow(g,x,47,9*pulse,'#02ffaecc');
        glow(g,x,47,3*pulse,'#efffffee');
      }
      break;
    case 'tower': {
      const a = time*.83;
      g.save();
      g.translate(56,19.4);
      g.rotate(Math.atan2(.29*Math.sin(a),Math.cos(a)));
      const reach = 24+53*Math.abs(Math.cos(a));
      const beam = g.createLinearGradient(0,0,reach,0);
      beam.addColorStop(0,'#b3ffecae'); beam.addColorStop(1,'#63ffd000');
      g.fillStyle=beam;
      g.beginPath(); g.moveTo(0,-1); g.lineTo(reach,-12); g.lineTo(reach,12); g.lineTo(0,1); g.fill();
      g.restore();
      glow(g,56,19.4,14*pulse,'#adfff3ec');
      break;
    }
    case 'mill':
    case 'lumber_camp': {
      const mill=b.type==='mill';
      g.save();
      g.translate(44,mill?40:66);
      g.scale(.84,1); g.rotate(time*(mill?1.15:4.2));
      for (let i=0;i<(mill?4:12);i++) {
        g.rotate(Math.PI/(mill?2:6));
        g.fillStyle=mill?'#4d2f18':'#958b76'; g.fillRect(-.8,0,1.6,mill?31:8);
        if (mill) {
          g.fillStyle='#d1b883ee'; g.fillRect(0,9,6,21);
          g.fillStyle='#335951'; g.fillRect(0,25,6,3);
          g.fillStyle='#684b31';
          for(let j=9;j<=30;j+=3) g.fillRect(-.8,j,7,.48);
        }
      }
      g.fillStyle=mill?'#816042':'#998c74'; g.beginPath(); g.arc(0,0,mill?2.4:6.5,0,2*Math.PI); g.fill();
      if (!mill) {
        g.fillStyle='#66513c'; g.fillRect(-1.3,-1.3,2.6,2.6);
        g.strokeStyle='#d2c6b5'; g.lineWidth=.5;
        g.beginPath();g.arc(0,0,6.1,0,Math.PI*.53);g.stroke();
      }
      g.restore();
      break;
    }
    case 'foundry':
      for (let j=0;j<11;j++) {
        const rise=(time*.8+j*.383)%1;
        glow(g,24+Math.sin(j*14+t)*4*rise,73-rise*23,(1-rise)*1.25,'#fff3aa');
      }
      break;
  }
  if (['castle','town_center','tower','foundry'].includes(b.type)) {
    g.scale(1,.27);
    for (let j=0;j<6;j++) glow(g,12+j*15+Math.sin(t*.23+j)*9,312+Math.sin(t*.41+j)*14,23,'#82fcd237');
  }
  g.restore();
}
