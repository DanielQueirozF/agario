(() => {
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
const mini = document.getElementById('minimap');
const mctx = mini.getContext('2d');
const $ = id => document.getElementById(id);
const WORLD = { w: 5200, h: 5200 };
const COLORS = ['#f87171','#fb923c','#fbbf24','#a3e635','#34d399','#2dd4bf','#38bdf8','#60a5fa','#818cf8','#a78bfa','#e879f9','#f472b6'];
const BOT_NAMES = ['Nébula','Pixel','Cometa','Magma','Orion','Vórtice','Kiwi','Atlas','Nexus','Lótus','Raptor','Cosmo','Byte','Trovão','Mistral','Zênite','Drift','Ônix','Solar','Cobalto','Pulsar','Jade','Kairo','Íris'];

const CONFIG = {
  foodTarget: 6500,
  botCount: 2120,
  minEatRatio: 1.16,
  splitCooldown: 500,
  ejectCooldown: 150,
  botThink: 180,
  maxPlayerCells: 16,
  minSplitMass: 36,
  splitSpeed: 24,
  mergeTime: 15000
};


let width = innerWidth, height = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);
let entities = [], foods = [], ejected = [], player = null;
let running = false, paused = false, dead = false;
let lastFrame = 0, elapsed = 0, lastSplit = 0, lastEject = 0, spawnTimer = 0, botThinkTimer = 0;
let camera = { x: WORLD.w/2, y: WORLD.h/2, zoom: 1 };
let pointer = { x: width/2, y: height/2 };
let selectedColor = '#38bdf8';
let spatial = new Map();
let idCounter = 1;

const rand = (a,b) => a + Math.random()*(b-a);
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const radiusFor = mass => Math.sqrt(Math.max(1,mass)*9);
const formatTime = seconds => {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
};
function resize(){
  width = innerWidth; height = innerHeight; dpr = Math.min(devicePixelRatio || 1,2);
  canvas.width = Math.floor(width*dpr); canvas.height = Math.floor(height*dpr);
  canvas.style.width = width+'px'; canvas.style.height = height+'px';
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
addEventListener('resize', resize); resize();

function makeCell({x,y,mass,color,name,isPlayer=false,kind='bot',style='explorer'}){
  return { id:idCounter++, x,y,mass,r:radiusFor(mass), color,name,isPlayer,kind,style,
    vx:0,
    vy:0,
    targetX:x,
    targetY:y,
    parts:[],
    born:performance.now(),
    lastSplit:0,
    mergeAt:0,
    thinkX:x,thinkY:y,thinkAt:0, wanderAngle:rand(0,Math.PI*2), maxMass:mass };
}
function addFood(x=rand(80,WORLD.w-80),y=rand(80,WORLD.h-80),mass=1,color=COLORS[Math.floor(rand(0,COLORS.length))]){
  foods.push({x,y,mass,r:Math.max(3,Math.sqrt(mass)*3.2),color});
}
function spawnBot(i){
  const styles=['explorer','aggressive','defensive','strategic'];
  const style=styles[i%styles.length];
  const mass=rand(18,48);
  const bot=makeCell({x:rand(250,WORLD.w-250),y:rand(250,WORLD.h-250),mass,color:COLORS[i%COLORS.length],name:BOT_NAMES[i%BOT_NAMES.length],kind:'bot',style});
  entities.push(bot);
}
function startGame(){
  entities=[]; foods=[]; ejected=[]; spatial.clear(); idCounter=1;
  for(let i=0;i<CONFIG.foodTarget;i++) addFood();
  for(let i=0;i<CONFIG.botCount;i++) spawnBot(i);
  const name=($('player-name').value.trim().slice(0,16) || 'Jogador');
  player=makeCell({x:WORLD.w/2+rand(-200,200),y:WORLD.h/2+rand(-200,200),mass:30,color:selectedColor,name,isPlayer:true,kind:'player'});
  entities.push(player);
  running=true; paused=false; dead=false; elapsed=0; lastFrame=performance.now();
  $('start-screen').classList.add('hidden'); $('death-screen').classList.add('hidden');
  updateHud();
  requestAnimationFrame(loop);
}
function killPlayer(){
  if(dead)return;
  dead=true; running=false;
  $('final-score').textContent=Math.floor(player.mass*10).toLocaleString('pt-BR');
  $('final-mass').textContent=Math.floor(player.maxMass).toLocaleString('pt-BR');
  $('final-time').textContent=formatTime(elapsed);
  $('death-screen').classList.remove('hidden');
}
function worldFromScreen(sx,sy){
  return {x:(sx-width/2)/camera.zoom+camera.x,y:(sy-height/2)/camera.zoom+camera.y};
}
function screenFromWorld(x,y){
  return {x:(x-camera.x)*camera.zoom+width/2,y:(y-camera.y)*camera.zoom+height/2};
}
function clampCell(c){
  c.r=radiusFor(c.mass);
  c.x=clamp(c.x,c.r,WORLD.w-c.r);
  c.y=clamp(c.y,c.r,WORLD.h-c.r);
}
function playerTarget(){
  const p=worldFromScreen(pointer.x,pointer.y);
  player.parts.forEach(part=>{part.targetX=p.x;part.targetY=p.y;});
}
function cellParts(){return entities.flatMap(c=>c.parts);}
function allPlayerCells(){return entities.filter(c=>c.isPlayer);}
function splitPlayer() {
  if (!running || paused || dead) return;

  if (performance.now() - lastSplit < CONFIG.splitCooldown) return;

  const cells = allPlayerCells();

  // Limite máximo de células
  if (cells.length >= CONFIG.maxPlayerCells) return;

  const aim = worldFromScreen(pointer.x, pointer.y);

  let didSplit = false;

  for (const c of cells) {

      // Verifica limite de células
      if (allPlayerCells().length >= CONFIG.maxPlayerCells) break;

      // Verifica massa mínima
      if (c.mass < CONFIG.minSplitMass) continue;

      // Calcula direção do ataque
      let dx = aim.x - c.x;
      let dy = aim.y - c.y;

      let len = Math.hypot(dx, dy) || 1;

      dx /= len;
      dy /= len;

      // Divide a massa pela metade
      const newMass = c.mass / 2;

      c.mass -= newMass;
      c.r = radiusFor(c.mass);
      const mergeAt = performance.now() + CONFIG.mergeTime;
        c.mergeAt = mergeAt;
      // Cria nova célula
      const newCell = makeCell({
          x: c.x + dx * (c.r + radiusFor(newMass) + 10),
          y: c.y + dy * (c.r + radiusFor(newMass) + 10),
          mass: newMass,
          color: c.color,
          name: c.name,
          isPlayer: true,
          kind: 'player'
      });

      newCell.mergeAt = mergeAt;

      // Impulso na direção do mouse
      newCell.vx = dx * CONFIG.splitSpeed;
      newCell.vy = dy * CONFIG.splitSpeed;

      newCell.targetX = aim.x;
      newCell.targetY = aim.y;

      newCell.lastSplit = performance.now();

      entities.push(newCell);

      didSplit = true;
  }

  if (didSplit) {
      lastSplit = performance.now();
  }
}

function mergePlayerCells() {

  const cells = allPlayerCells();
  const now = performance.now();

  for (let i = 0; i < cells.length; i++) {

      const a = cells[i];

      if (!entities.includes(a)) continue;

      // Verifica se já pode se fundir
      if (now < a.mergeAt) continue;

      for (let j = i + 1; j < cells.length; j++) {

          const b = cells[j];

          if (!entities.includes(b)) continue;

          if (now < b.mergeAt) continue;

          // Distância entre as células
          const dist = distance(a, b);

          // Precisam estar encostadas
          if (dist <= a.r + b.r) {

              const totalMass = a.mass + b.mass;

              // Calcula posição proporcional à massa
              a.x = (a.x * a.mass + b.x * b.mass) / totalMass;
              a.y = (a.y * a.mass + b.y * b.mass) / totalMass;

              // Soma as massas
              a.mass = totalMass;
              a.r = radiusFor(a.mass);

              // Combina as velocidades
              a.vx = (a.vx * (totalMass - b.mass) + b.vx * b.mass) / totalMass;
              a.vy = (a.vy * (totalMass - b.mass) + b.vy * b.mass) / totalMass;

              // Atualiza pontuação máxima
              a.maxMass = Math.max(a.maxMass, b.maxMass, a.mass);

              // Remove a célula fundida
              entities = entities.filter(c => c !== b);

              // Atualiza a lista local
              cells.splice(j, 1);
              j--;
          }
      }
  }
}
function ejectMass(){
  if(!running||paused||dead||performance.now()-lastEject<CONFIG.ejectCooldown)return;
  const aim=worldFromScreen(pointer.x,pointer.y);
  for(const c of allPlayerCells()){
    if(c.mass<22)continue;
    let dx=aim.x-c.x,dy=aim.y-c.y,len=Math.hypot(dx,dy)||1;dx/=len;dy/=len;
    c.mass-=12;c.r=radiusFor(c.mass);
    ejected.push({x:c.x+dx*(c.r+8),y:c.y+dy*(c.r+8),vx:dx*12,vy:dy*12,mass:10,r:7,color:c.color,life:0});
  }
  lastEject=performance.now();
}
function buildSpatial(){
  spatial.clear();
  const size=120;
  const insert=(obj,type)=>{
    const gx=Math.floor(obj.x/size),gy=Math.floor(obj.y/size),key=gx+','+gy;
    if(!spatial.has(key))spatial.set(key,[]);
    spatial.get(key).push({obj,type});
  };
  foods.forEach(f=>insert(f,'food'));
  ejected.forEach(f=>insert(f,'ejected'));
  entities.forEach(c=>insert(c,'cell'));
}
function nearby(x,y,range){
  const size=120, out=[];
  const minX=Math.floor((x-range)/size),maxX=Math.floor((x+range)/size);
  const minY=Math.floor((y-range)/size),maxY=Math.floor((y+range)/size);
  for(let gx=minX;gx<=maxX;gx++)for(let gy=minY;gy<=maxY;gy++){
    const arr=spatial.get(gx+','+gy);if(arr)out.push(...arr);
  }
  return out;
}
function canEat(a,b){
  if(a===b||a.isPlayer===b.isPlayer&&a.id===b.id)return false;
  if(a.isPlayer&&b.isPlayer)return false;
  if(a.mass < b.mass*CONFIG.minEatRatio)return false;
  return distance(a,b) < a.r-b.r*0.18;
}
function chooseBotTarget(bot){
  let best=null,bestScore=-Infinity;
  const candidates=nearby(bot.x,bot.y,700);
  for(const item of candidates){
    const o=item.obj;
    if(item.type==='food'||item.type==='ejected'){
      const d=Math.hypot(o.x-bot.x,o.y-bot.y)+1;
      const score=(item.type==='ejected'?o.mass*1.4:o.mass*2)/d;
      if(score>bestScore){bestScore=score;best={x:o.x,y:o.y};}
    }else if(o!==bot){
      const d=distance(bot,o)+1, ratio=bot.mass/o.mass;
      if(ratio>1.2 && (bot.style==='aggressive'||bot.style==='strategic')){
        const score=(o.isPlayer?1.5:1)*bot.mass/(d*o.mass);
        if(score>bestScore){bestScore=score;best={x:o.x,y:o.y};}
      }else if(ratio<0.78){
        const score=bot.style==='defensive'?2500/d:1300/d;
        if(score>bestScore){bestScore=score;best={x:bot.x+(bot.x-o.x)*1.7,y:bot.y+(bot.y-o.y)*1.7};}
      }
    }
  }
  if(bot.style==='defensive'&&bestScore<0.001)best=null;
  if(!best){
    bot.wanderAngle+=rand(-.55,.55);
    best={x:bot.x+Math.cos(bot.wanderAngle)*500,y:bot.y+Math.sin(bot.wanderAngle)*500};
  }
  bot.thinkX=clamp(best.x,100,WORLD.w-100);bot.thinkY=clamp(best.y,100,WORLD.h-100);
}
function updateCell(c,dt){
  const target=c.isPlayer?worldFromScreen(pointer.x,pointer.y):{x:c.thinkX,y:c.thinkY};
  if(!c.isPlayer&&performance.now()-c.thinkAt>CONFIG.botThink+rand(-45,80)){
    chooseBotTarget(c);c.thinkAt=performance.now();
  }
  c.r=radiusFor(c.mass);
  let dx=target.x-c.x,dy=target.y-c.y,dist=Math.hypot(dx,dy);
  const speed=clamp(6.8/(Math.pow(c.mass,0.19)),1.05,5.5);
  const desired=dist>4?speed:0;
  if(dist>0){c.vx+=(dx/dist*desired-c.vx)*Math.min(1,dt*0.009);c.vy+=(dy/dist*desired-c.vy)*Math.min(1,dt*0.009);}
  // Inércia e desaceleração suaves.
  c.x+=c.vx*dt*0.06;c.y+=c.vy*dt*0.06;
  const friction=Math.pow(.985,dt/16.67);c.vx*=friction;c.vy*=friction;
  if(c.born+500>performance.now()){c.x+=c.vx*dt*.04;c.y+=c.vy*dt*.04;}
  clampCell(c);
  c.maxMass=Math.max(c.maxMass,c.mass);
}
function resolveEating(){
  buildSpatial();
  const removed=new Set();
  for(const eater of entities){
    const candidates=nearby(eater.x,eater.y,eater.r+110);
    for(const item of candidates){
      if(item.type==='food'){
        const f=item.obj;if(removed.has(f))continue;
        if(Math.hypot(eater.x-f.x,eater.y-f.y)<eater.r+f.r){eater.mass+=f.mass;removed.add(f);}
      }else if(item.type==='ejected'){
        const f=item.obj;if(removed.has(f))continue;
        if(Math.hypot(eater.x-f.x,eater.y-f.y)<eater.r+f.r){eater.mass+=f.mass;removed.add(f);}
      }else{
        const prey=item.obj;if(removed.has(prey)||!canEat(eater,prey))continue;
        // Evita consumir células aliadas (pedaços do mesmo jogador).
        if(eater.isPlayer&&prey.isPlayer)continue;
        eater.mass+=prey.mass*.88;removed.add(prey);
        // A partida só termina quando todas as partes do jogador forem consumidas.
      }
    }
  }
  if(removed.size){
    foods=foods.filter(x=>!removed.has(x));
    ejected=ejected.filter(x=>!removed.has(x));
    entities=entities.filter(x=>!removed.has(x));
  }
  if(player&&!dead){
    const owned=entities.filter(c=>c.isPlayer);
    if(!owned.length)killPlayer();
    else player=owned[0];
  }
}
function updateEjected(dt){
  for(const f of ejected){f.x+=f.vx*dt*.06;f.y+=f.vy*dt*.06;f.vx*=Math.pow(.94,dt/16.67);f.vy*=Math.pow(.94,dt/16.67);f.life+=dt;f.x=clamp(f.x,10,WORLD.w-10);f.y=clamp(f.y,10,WORLD.h-10);}
  ejected=ejected.filter(f=>f.life<18000);
}
function updateCamera(dt){
  if(!player)return;
  const owned=allPlayerCells();
  const total=owned.reduce((s,c)=>s+c.mass,0);
  const cx=owned.reduce((s,c)=>s+c.x*c.mass,0)/(total||1);
  const cy=owned.reduce((s,c)=>s+c.y*c.mass,0)/(total||1);
  const targetZoom=clamp(1.12/Math.pow(total/30,.13),.42,1.12);
  const t=1-Math.pow(.001,dt/1000);
  camera.x+=(cx-camera.x)*t;camera.y+=(cy-camera.y)*t;camera.zoom+=(targetZoom-camera.zoom)*Math.min(1,dt*.003);
}
function drawGrid(){
  const step=100, left=camera.x-width/(2*camera.zoom),right=camera.x+width/(2*camera.zoom);
  const top=camera.y-height/(2*camera.zoom),bottom=camera.y+height/(2*camera.zoom);
  ctx.strokeStyle='rgba(119,151,190,.09)';ctx.lineWidth=1;
  ctx.beginPath();
  for(let x=Math.floor(left/step)*step;x<right;x+=step){const sx=(x-camera.x)*camera.zoom+width/2;ctx.moveTo(sx,0);ctx.lineTo(sx,height);}
  for(let y=Math.floor(top/step)*step;y<bottom;y+=step){const sy=(y-camera.y)*camera.zoom+height/2;ctx.moveTo(0,sy);ctx.lineTo(width,sy);}
  ctx.stroke();
  const a=screenFromWorld(0,0),b=screenFromWorld(WORLD.w,WORLD.h);
  ctx.strokeStyle='rgba(56,189,248,.28)';ctx.lineWidth=3;ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);
}
function drawFood(f){
  const p=screenFromWorld(f.x,f.y),r=Math.max(1.2,f.r*camera.zoom);
  if(p.x<-r||p.x>width+r||p.y<-r||p.y>height+r)return;
  ctx.fillStyle=f.color;ctx.globalAlpha=.9;ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();ctx.globalAlpha=1;
}
function drawCell(c){
  const p=screenFromWorld(c.x,c.y),r=c.r*camera.zoom;
  if(p.x<-r-20||p.x>width+r+20||p.y<-r-20||p.y>height+r+20)return;
  ctx.save();ctx.shadowColor=c.color;ctx.shadowBlur=Math.min(22,r*.22);
  ctx.fillStyle=c.color;ctx.globalAlpha=.92;ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();
  ctx.shadowBlur=0;ctx.globalAlpha=1;ctx.lineWidth=Math.max(1.5,2*camera.zoom);ctx.strokeStyle='rgba(255,255,255,.7)';ctx.stroke();
  const labelSize=clamp(r*.27,9,22);ctx.fillStyle='#07111f';ctx.font=`800 ${labelSize}px system-ui`;ctx.textAlign='center';ctx.textBaseline='middle';
  if(r>13){ctx.fillText(c.name,p.x,p.y-(r>25?4:0));if(r>27){ctx.font=`700 ${clamp(labelSize*.62,8,13)}px system-ui`;ctx.fillText(Math.floor(c.mass),p.x,p.y+labelSize*.85);}}
  ctx.restore();
}
function render(){
  ctx.fillStyle='#0b1423';ctx.fillRect(0,0,width,height);
  ctx.save();drawGrid();
  for(const f of foods)drawFood(f);
  for(const f of ejected)drawFood(f);
  const ordered=[...entities].sort((a,b)=>a.r-b.r);
  for(const c of ordered)drawCell(c);
  ctx.restore();
  drawMinimap();
}
function drawMinimap(){
  const w=mini.width,h=mini.height;mctx.clearRect(0,0,w,h);mctx.fillStyle='#101d30';mctx.fillRect(0,0,w,h);
  mctx.strokeStyle='rgba(148,163,184,.3)';mctx.strokeRect(.5,.5,w-1,h-1);
  for(const c of entities){
    mctx.fillStyle=c.isPlayer?'#fff':c.color;
    const x=c.x/WORLD.w*w,y=c.y/WORLD.h*h;
    mctx.beginPath();mctx.arc(x,y,c.isPlayer?3:1.8,0,Math.PI*2);mctx.fill();
  }
  if(player){mctx.strokeStyle='rgba(255,255,255,.5)';mctx.strokeRect((camera.x-width/(2*camera.zoom))/WORLD.w*w,(camera.y-height/(2*camera.zoom))/WORLD.h*h,width/camera.zoom/WORLD.w*w,height/camera.zoom/WORLD.h*h);}
}
function updateHud(){
  const mass=allPlayerCells().reduce((s,c)=>s+c.mass,0);
  $('mass').textContent=Math.floor(mass).toLocaleString('pt-BR');
  $('score').textContent=Math.floor(mass*10).toLocaleString('pt-BR');
  $('time').textContent=formatTime(elapsed);
  const leaders=[...entities].sort((a,b)=>b.mass-a.mass).slice(0,10);
  $('leader-list').innerHTML='';
  leaders.forEach((c,i)=>{
    const li=document.createElement('li');li.textContent=`${c.name} · ${Math.floor(c.mass)}`;
    if(c.isPlayer)li.className='me';$('leader-list').appendChild(li);
  });
}
function loop(now){
  if(!running)return;
  if(paused){lastFrame=now;requestAnimationFrame(loop);return;}
  const dt=Math.min(40,Math.max(0,now-lastFrame||16.67));lastFrame=now;elapsed+=dt/1000;
  for(const c of entities) updateCell(c,dt);

  updateEjected(dt);

  // Verifica se as células podem se fundir
  mergePlayerCells();

  resolveEating();
  if(dead){render();return;}
  spawnTimer+=dt;
  if(spawnTimer>300&&foods.length<CONFIG.foodTarget){for(let i=0;i<Math.min(12,CONFIG.foodTarget-foods.length);i++)addFood();spawnTimer=0;}
  updateCamera(dt);render();
  if(Math.floor(elapsed*2)%2===0)updateHud();
  requestAnimationFrame(loop);
}
canvas.addEventListener('pointermove',e=>{pointer.x=e.clientX;pointer.y=e.clientY;});
canvas.addEventListener('pointerdown',()=>{if(!running)$('start-screen').classList.remove('hidden');});
addEventListener('keydown',e=>{
  if(e.code==='Space'){e.preventDefault();splitPlayer();}
  if(e.key.toLowerCase()==='w')ejectMass();
  if(e.key==='Escape'&&running){paused=!paused;if(paused){$('help-toast').classList.remove('hidden');}else{$('help-toast').classList.add('hidden');lastFrame=performance.now();}}
});
$('play').addEventListener('click',startGame);
$('restart').addEventListener('click',startGame);
$('soundless-help').addEventListener('click',()=>$('help-toast').classList.toggle('hidden'));
$('color-options').addEventListener('click',e=>{
  const btn=e.target.closest('.color-choice');if(!btn)return;
  selectedColor=btn.dataset.color;
  document.querySelectorAll('.color-choice').forEach(x=>x.classList.toggle('selected',x===btn));
});
$('player-name').addEventListener('keydown',e=>{if(e.key==='Enter')startGame();});

// Tela inicial: fundo de arena com partículas animadas, sem iniciar a partida.
function attract(){
  if(running)return;
  ctx.fillStyle='#0b1423';ctx.fillRect(0,0,width,height);
  const t=performance.now()*.00015;
  ctx.save();ctx.translate(width/2,height/2);ctx.scale(.85,.85);
  ctx.strokeStyle='rgba(119,151,190,.08)';ctx.lineWidth=1;
  for(let x=-width;x<width;x+=80){ctx.beginPath();ctx.moveTo(x,-height);ctx.lineTo(x,height);ctx.stroke();}
  for(let y=-height;y<height;y+=80){ctx.beginPath();ctx.moveTo(-width,y);ctx.lineTo(width,y);ctx.stroke();}
  for(let i=0;i<35;i++){const a=i*2.4+t,r=80+(i%9)*34,x=Math.cos(a)*r,y=Math.sin(a)*r;ctx.fillStyle=COLORS[i%COLORS.length];ctx.globalAlpha=.7;ctx.beginPath();ctx.arc(x,y,3+(i%4),0,Math.PI*2);ctx.fill();}
  ctx.globalAlpha=1;ctx.restore();requestAnimationFrame(attract);
}
attract();
})();
