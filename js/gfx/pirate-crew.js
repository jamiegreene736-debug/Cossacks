// Draw the articulated rigs once per shared pose, regardless of crew size.
const bounds = {
  deckhand:[84,65], skeleton_pirate:[84,65], cursed_musketeer:[94,65], pirate_captain:[92,76],
  undead_cavalry:[116,92], siege_crab:[116,76], phantom_ship:[134,117], kraken:[166,137],
};
const tau = 2*Math.PI, {sin,cos} = Math;
const ink='#282026', bone='#ebd7a4', brass='#dc9b40', ghost='#4fffd0';

export function piratePose(u,time) {
  const elapsed=time-(u.performanceImpactAt ?? -Infinity);
  if (elapsed>=0 && elapsed<.42) return 'strike:'+Math.floor(elapsed*12/.42);
  if (Number.isFinite(u.performanceWindup) && u.performanceWindup<=.32 && !u.moving)
    return 'wind:'+Math.max(0,11-Math.floor(u.performanceWindup*12/.32));
  if (u.state==='work' && !u.moving && u.workAction)
    return u.workAction+':'+Math.floor(((time*1.26+u.id*.373)%1)*12);
  const cargo=u.job?.carriedAmount>0 ? u.job.resourceType : null;
  const stride=u.type==='undead_cavalry'?52:u.type==='phantom_ship'?81:29;
  const phase=u.moving ? (u.gaitDistance || 0)/stride : time*.61+u.id*.379;
  return (cargo || (u.moving?'walk':'idle'))+':'+Math.floor((phase%1)*12);
}

export function buildPirateSprites() {
  return Object.fromEntries(Object.entries(bounds).map(([type,[w,h]])=>{
    const cache=new Map(), ax=w/2, ay=h-(type==='kraken'?33:11);
    return [type,{pirate:true,w,h,ax,ay,getPose(key){
      if (cache.has(key)) return cache.get(key);
      const canvas=document.createElement('canvas');
      canvas.width=w*3; canvas.height=h*3;
      const g=canvas.getContext('2d');
      g.scale(3,3); g.translate(ax,ay);
      paint(g,type,key);
      cache.set(key,canvas);
      return canvas;
    }}];
  }));
}

function paint(g,type,key) {
  const [action,num]=key.split(':'), phase=Number(num)/12, t=phase*tau;
  const cargo=['food','wood','stone','gold'].includes(action);
  const walking=action==='walk'||cargo;
  const impact=action==='strike', wind=action==='wind' ? phase : 0;
  const hit=impact ? sin(Math.PI*(.35+phase*.65)) : 0;
  const sway=sin(t), bob=walking?Math.abs(sway)*2:sway*.65;
  g.lineCap=g.lineJoin='round';
  function path(points,fill,stroke=ink,width=1) {
    g.beginPath();
    for(let i=0;i<points.length;i+=2) g.lineTo(points[i],points[i+1]);
    if(fill){g.closePath();g.fillStyle=fill;g.fill();}
    if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke();}
  }
  function line(color,width,...points){path(points,null,color,width);}
  function oval(x,y,rx,ry,c,s=ink,w=.85){
    g.beginPath(); g.ellipse(x,y,rx,ry,0,0,tau);
    g.fillStyle=c;g.fill();
    if(s){g.strokeStyle=s;g.lineWidth=w;g.stroke();}
  }
  function metal(y,h,light,mid,dark) {
    const fill=g.createLinearGradient(0,y,0,y+h);
    fill.addColorStop(0,light);fill.addColorStop(.42,mid);fill.addColorStop(1,dark);
    return fill;
  }
  function light(x,y,r,c=ghost) {
    const l=g.createRadialGradient(x,y,0,x,y,r);
    l.addColorStop(0,'#eeffff'); l.addColorStop(.23,c); l.addColorStop(1,c+'00');
    oval(x,y,r,r,l,null);
  }
  function limb(x,y,k,j,a,b,c=bone,w=2) {
    line(ink,w+1.7,x,y,k,j,a,b);
    line(c,w,x,y,k,j,a,b);
    oval(k,j,w*.74,w*.72,c,ink,.5);
    line('#fff8dcaa',.55,k,j-.4,a,b-.4);
  }
  function skull(x,y,size) {
    g.save(); g.translate(x,y); g.scale(size,size);
    oval(0,0,5.6,5.2,metal(-5,10,'#ffefc5',bone,'#977653'));
    path([-.8,2,5,1,4,6.2,0,6.2],bone);
    for(let i=1;i<4;i++)line('#563c2e',.5,i,5,i,6);
    for(const ex of [.05,4]){
      oval(ex,.6,ex===4?1.4:1.95,1.7,ink,null);
      light(ex,.8,1.42);
    }
    path([2,3,2.8,2,3.4,3.6],ink,null);g.restore();
  }
  function fire(x,y,n) {
    for(let i=0;i<3;i++){
      const h=n*(.68+.3*sin(t+i*2));
      path([x-3,y,x-5-i*2,y-h,x+2,y,x-1,y+2],i===1?'#afffdfcf':'#10f3b6ab',null);
    }
    light(x,y,4);
  }
  function sailor(mounted) {
    const captain=type==='pirate_captain', worker=type==='deckhand';
    const tool=worker && ['build','mine','chop','farm','forage','gather'].includes(action);
    const rifle=type==='cursed_musketeer'||(worker&&(impact||wind));
    const work=tool?(1-cos(t))*.5:0;
    const lean=hit*4-wind*2+work*3;
    const coat=captain?'#ac2631':rifle?'#284c68':worker?'#84744c':'#1e6158';
    const hip=-14-bob;
    if(!mounted){
      for(const side of [1,-1]){
        const stride=walking?side*sway*6:side*(3+hit*3);
        const heel=walking?-Math.max(0,side*cos(t))*5:0;
        limb(side*2,hip,2+stride*.58,hip/2+heel*.5,stride,heel-2,side>0?'#b3966b':bone);
        path([stride-2,heel-6,stride+1,heel-6,stride+1,heel-2,stride+4,heel-1,stride+4,heel+1,stride-2,heel+1],'#473330');
        line(brass,.8,stride-2,heel-5,stride+1,heel-5);
      }
    }
    g.save();g.translate(0,hip); g.rotate(lean*.049);
    if(!rifle)limb(3,-10,8,-6,9+(walking?-sway*4:0),-2);
    path([-5,-13,4,-11,5,0,1,6,-2,2,-7,6,-6,2,-10-sway,5],metal(-13,20,coat,coat,ink));
    for(let j=0;j<4;j++)line(bone,1,-1,-10+j*2,2,-9+j*2,4,-10+j*2);
    line(brass,1.25,-3,-11,0,-2);
    line('#b93422',3,-5,-1,4,0);
    line(ink,1.7,-5,.7,4,1);
    oval(2,1,1.5,1.3,brass);
    if(captain||mounted){
      oval(-5,-11,4,2.3,brass);
      for(let j=-8;j<=-3;j++)line('#f5c461',.65,j,-10,j,-7);
    }
    if(mounted)limb(-4,2,1,7,-1,13);
    skull(1,-16,1);
    if(worker||type==='skeleton_pirate'){
      path([-5,-18,-4,-21,0,-23,5,-22,7,-18],worker?'#218980':'#b72e28');
      line('#f3bd5e',.7,-5,-18,6,-18);
      line(worker?'#218980':'#b72e28',2,-5,-18,-9,-16,-12,-17+sway*2);
    } else {
      if(captain) {
        path([-5,-21,-15,-23,-11,-25,-16,-27+sway,-9,-28+sway,-5,-25],'#fc5546');
        line('#ffc464',.7,-5,-21,-14,-27+sway);
      }
      path([-9,-23,-4,-22,0,-26,4,-22,9,-24,6,-18,-5,-18],'#202230');
      line(brass,1,-8,-22,-3,-21,0,-24,4,-21,8,-23);
      oval(0,-20,1.3,1.25,bone);
    }
    if(rifle){
      const kick=impact?Math.exp(-phase*6):0;
      g.save(); g.translate(1-kick*4,-8-kick*2);
      g.rotate((impact?-.25*kick:wind?-.48*(1-wind):-.48+.05*sway));
      line(ink,4,-6,1,1,0,22,0); line('#8e5029',2.5,-6,1,3,0,14,0);
      line('#adbfb6',1,2,-1,22,-1);
      for(const x of [2,12,21]) line(brass,1,x,-1,x,1);
      limb(-5,-2,-2,4,5,1);limb(4,1,8,4,13,1);
      if(impact&&phase<.42) {
        path([22,-2,30,-7,28,-3,40,0,29,2,31,6,22,1],'#80ffe6af',null);
        light(25,0,10*kick+3);
      } else light(22,0,1.9+wind*3);
      g.restore();
    } else if (cargo) {
      oval(8,-6,6.5,6,action==='wood'?'#8c512b':action==='stone'?'#8f9599':action==='gold'?brass:'#a24b39');
      for(const x of [5,11])line('#d4b884',1,x,-11,x,0);
      limb(-5,-10,0,-3,10,-4);
    } else if(worker&&!tool) {
      limb(-4,-10,-6,-4,-4+(walking?sway*6:0),0);
    } else {
      const arc=tool?-1+work*2.7:impact?1.8-1.75*phase:-1.15*wind+.13*sway+.13;
      const handX=7+sin(arc)*5, handY=-7-cos(arc)*3;
      limb(-5,-10,-2+sin(arc)*4,-4,handX,handY);
      g.save();g.translate(handX,handY);g.rotate(arc+.25);
      if(tool){
        line('#4a281c',2.5,0,3,0,-11);
        line('#c79251',1,0,3,0,-11);
        path(action==='mine'?[-7,-10,0,-14,7,-10,0,-11]:[-4,-13,4,-14,4,-9,-4,-10],'#9aa5a5');
        if(action==='build'&&work>.91)light(3,-12,5,'#ffd052');
      }else{
        if(impact&&phase<.5){
          g.beginPath();g.arc(0,0,18,-3.38,-1.4);g.strokeStyle='#8dffd9aa';g.lineWidth=2.5;g.stroke();
        }
        path([-1,-2,-2,-9,0,-15,5,-19,1,-11,1,-2],'#b2d4cd');
        line('#eefffc',1,0,-3,0,-10,4,-18);
        line(brass,1.7,-3,-2,3,-2,3,2,0,3);
      }
      oval(0,0,1.8,1.6,bone);g.restore();
    }
    g.restore();
  }
  function rider(){
    g.save();g.translate(0,-bob*1.6);
    for(const side of [-1,1])for(const end of [-1,1]){
      const p=t+(side>0?.8:0)+end*1.42;
      const x=end*12, foot=x+(walking?sin(p)*10:side*3);
      const y=walking?Math.min(0,cos(p)*9)+bob*1.6:0;
      limb(x,-22,x+end*4+(foot-x)/2,-11+y/2,foot,y-3,side<0?'#9a8363':bone,3);
      oval(foot,y-1,3,2,ink);fire(foot,y-2,8);
    }
    line('#1eb498',6,-16,-24,-26,-23,-36,-13+sway*4);
    for(let i=0;i<4;i++)line('#73ffceaf',2,-17,-25,-29,-24+i,-42,-19+i*3+sway*4);
    oval(0,-23,19,8,'#283633');
    for(let i=-12;i<=10;i+=4)line(bone,2,i,-28,i-2,-22,i,-17);
    line(brass,2,-15,-29,14,-28);
    line(ink,12,12,-24,19,-38,27,-36);line(bone,8,12,-24,19,-38,27,-36);
    for(let i=0;i<5;i++)fire(11+i*2,-26-i*3,12);
    g.save();g.translate(24,-36+sin(t)*1.5-hit*3);g.rotate(.48);
    path([-6,-4,-7,-12,0,-6,6,-4,15,0,15,5,6,6,-3,4],bone);
    oval(2,-1,3,2,ink);light(2,-1,2.5);
    line('#742d23',2,9,-3,8,5);line(ink,1,14,3,7,3);g.restore();
    line('#744433',1.4,31,-31,13,-24,-6,-34);
    g.translate(-3,-16);sailor(true);
    g.restore();
  }
  function crab(){
    const shell=metal(-37,23,'#fbb261','#b83b22','#521e2a');
    for(const s of [-1,1])for(let i=0;i<4;i++){
      const a=t+i*2+s;
      limb(s*(13-i*3),-18,s*(29+i*2),-22+i*5,s*(38-i*5)+(walking?sin(a)*5:0),i-4+(walking?Math.min(0,cos(a)*7):0),'#a14027',4);
    }
    g.translate(hit*4,-bob);
    for(let x=-16;x<19;x+=7)path([x-4,-29,x-3,-40+Math.abs(x)*.4,x+4,-29],bone);
    oval(0,-23,24,13,shell,ink,1.7);
    for (let i=-3;i<=3;i++){
      line('#6a2725',1,i*5,-32,i*6,-23,i*5,-16);
      line('#ffa766',.7,i*5+1,-32,i*6+1,-24);
    }
    for(let x=-18;x<20;x+=6)oval(x,-23+x*x*.01,1.4,1.6,brass);
    skull(1,-29,1.14);
    for(const s of [-1,1]){
      light(s*7+4,-17,3);
      g.save();g.translate(s*17,-17);g.scale(s,1);g.rotate(-.29-wind*.7+hit*.79);
      line(ink,9,0,0,11,-7);line('#d95c32',6,0,0,11,-7);
      g.translate(12,-9);
      oval(0,0,8,9,'#ae3929');oval(-2,-3,4,3,'#f68047',null);
      path([2,6,19,2,12,9,1,9],'#cc492b');
      g.rotate(-.29-wind*.42+hit*.43);
      path([1,-8,11,-8,20,2,12,-1,9,2,6,-1,1,2],'#e06a39');
      if(impact&&phase<.25)light(18,2,6);
      g.restore();
    }
  }
  function ship(){
    g.translate(-hit*4,-5-sway*2);g.rotate(.035*cos(t)-hit*.05);
    for(let i=0;i<6;i++)line('#73ffdc7f',2,-55+cos(t+i)*5,-i*2,-20,-i,26+i,-i);
    for(const [x,h] of [[-14,84],[16,68]]){
      line('#40261e',3,x,-20,x,-h);line('#b4854c',.8,x+1,-20,x+1,-h);
      line('#382e2b',1,-36,-21,x,-h+6,47,-30);
      path([x,-h,x-11,-h-4+sway,x-25,-h-1,x-17,-h+2,x-23,-h+6,x,-h+6],'#13282a');
      for(const j of [0,1]){
        const y=-h+10+j*23, r=13+3*j;
        line(brass,2,x-r-1,y,x+r+1,y);
        const f=3+sway*2;
        path([x-r,y,x+r,y,x+r+f,y+11,x+r-1,y+21,x+5,y+19,x+1,y+22,x-1,y+18,x-r,y+21,x-r+f,y+9],
          metal(y,22,'#68c9ae','#246060','#15323c'));
        for (let i=3;i<2*r-1;i+=4) {
          line('#9af1cb55',.65,x-r+i,y+1,x-r+f+i,y+10,x-r+i,y+18);
        }
        for (let i=0;i<4;i++) line('#2c2521',.55,x-r+i*2,y+3,x-r+i*2,y+1);
        line('#e2c07b',.65,x-r+1,y+1,x+r-1,y+1);
        if(!j)skull(x+3,y+9,1.27);
      }
    }
    path([-44,-33,-24,-32,-21,-24,28,-24,43,-33,55,-34,39,-27,28,-7,12,-3,-24,-5,-40,-18],metal(-32,30,'#95603a','#4b3029','#192234'),ink,2);
    for(let j=0;j<4;j++)line(j===0?brass:'#ad7549',1,-40+j*4,-26+j*6,-21,-21+j*5,24,-21+j*4,39-j*3,-27+j*6);
    for(let i=-3;i<4;i++){
      oval(i*8,-16,3.1,3.1,ink,brass);
      light(i*8,-16,impact&&phase<.36?8:1.8);
    }
    if(impact&&phase<.42)fire(42,-25,19);
    skull(38,-28,1.15);
  }
  function kraken(){
    const skin=metal(-74,55,'#bb8caa','#723769','#221c37');
    for(let i=0;i<8;i++){
      if(i===4){
        oval(0,-47-bob,25,33,skin,ink,1.5);
        for(let j=0;j<30;j++) {
          const x=sin(j*11)*17, y=-65+cos(j*3)*9;
          oval(x,y-bob,.5+j%3*.25,.65,'#f7ccaa66',null);
        }
        for(let j=-2;j<=2;j++)line('#cc88a76b',2,j*5,-73-bob,j*8,-57-bob,j*6,-47-bob);
        path([-13,-30,0,-16,12,-30,0,-36],brass);
        for(const s of [-1,1]){
          oval(s*12,-41,9,6,ink);
          light(s*12,-41,6);oval(s*12,-41,1,4,ink,null);
          line('#ad6295',3,s*4,-43,s*20,-49);
        }
      }
      const s=i%2?1:-1, j=Math.floor(i/2), a=t+i*2;
      const reach=(s>0&&j>1)?hit*24:0;
      const curl=sin(a)*.65+.85+wind*.45;
      const nodes=[];
      let x=0,y=-26;
      for(let k=1;k<=15;k++){
        const f=k/15, r=9-f*7.8;
        const tip=Math.max(0,(f-.66)*3);
        const nx=s*((61-j*7+reach)*f+sin(f*6+a)*6*f-curl*tip*tip*17);
        const ny=-26+sin(f*3)*18+j*4+f*f*((j-2)*17+sin(a)*10-wind*26)
          +reach*(f-1)-tip*13*cos(a+i)**2;
        line(ink,r*2+1.6,x,y,nx,ny);
        nodes.push({x,y,nx,ny,r});
        x=nx;y=ny;
      }
      for(const n of nodes) line(j<2?'#553155':'#804269',n.r*2,n.x,n.y,n.nx,n.ny);
      for(const [k,n] of nodes.entries()) {
        const {x,y,nx,ny,r}=n;
        line('#ce8da666',r*.5,x,y-r*.5,nx,ny-r*.5);
        line('#341f4155',r*.7,x,y+r*.53,nx,ny+r*.53);
        if(k%2)oval(nx,ny+r*.58,r*.34,r*.29,'#8b4c4b','#e2aa92',.85);
      }
      if(impact&&s>0&&j>1)light(x,y,hit*9+1);
    }
  }
  const radius=type==='kraken'?47:type==='phantom_ship'?39:type==='siege_crab'?34:type==='undead_cavalry'?24:10;
  oval(0,1,radius,radius*.24,'#21182549',null);
  if(type==='pirate_captain')oval(0,0,17,5,'#ffb92e25','#edb849aa',1);
  if(type==='kraken')kraken();
  else if(type==='phantom_ship')ship();
  else if(type==='siege_crab')crab();
  else if(type==='undead_cavalry')rider();
  else {if(type==='pirate_captain')g.scale(1.17,1.17);sailor(false);}
}
