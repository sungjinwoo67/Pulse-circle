'use strict';
window.addEventListener('error', function(){});
window.addEventListener('unhandledrejection', function(){});
// ═══════════════════════════════════════════════════
//  VERSION
// ═══════════════════════════════════════════════════
const APP_VERSION = '1.1.0';
(function checkVersion(){
  const stored = localStorage.getItem('app_version');
  localStorage.setItem('app_version', APP_VERSION);
  if(stored && stored !== APP_VERSION){
    const banner = document.getElementById('update-banner');
    if(banner) banner.style.display = 'block';
  }
})();

// ═══════════════════════════════════════════════════
//  CONFIG
// ═══════════════════════════════════════════════════
const STATES    = ['NORMAL','REVERSE','BURST','SHRINK','DECOY'];
const MAX_MISSES = 3;

const AURAS_DEF = [
  { id:'default',   name:'Default',   req:1, color:'#00e5ff', glow:'#00e5ff55', arc:'#00ff88' },
  { id:'blue',      name:'Blue',      req:3, color:'#3b82f6', glow:'#3b82f655', arc:'#60a5fa' },
  { id:'red',       name:'Red',       req:5, color:'#ef4444', glow:'#ef444455', arc:'#ff6b6b' },
  { id:'lightning', name:'Lightning', req:8, color:'#fbbf24', glow:'#fbbf2455', arc:'#fde68a' },
];

const STATE_COLORS = {
  NORMAL:  { r:0,   g:229, b:255, tint:null },
  REVERSE: { r:255, g:0,   b:100, tint:'rgba(255,0,80,0.08)' },
  BURST:   { r:255, g:165, b:0,   tint:null },
  SHRINK:  { r:160, g:60,  b:255, tint:null },
  DECOY:   { r:80,  g:200, b:255, tint:null },
};

function stateRgba(state, alpha){
  alpha = alpha === undefined ? 1 : alpha;
  const c = STATE_COLORS[state] || STATE_COLORS.NORMAL;
  return 'rgba('+c.r+','+c.g+','+c.b+','+alpha+')';
}

// ═══════════════════════════════════════════════════
//  LOCAL STORAGE HELPERS
// ═══════════════════════════════════════════════════
const LS_PREFIX = 'aura2_';
function save(key, val){ try{ localStorage.setItem(LS_PREFIX+key, JSON.stringify(val)); }catch(_){} }
function load(key, def){ try{ const v=localStorage.getItem(LS_PREFIX+key); return v!==null?JSON.parse(v):def; }catch(_){ return def; } }

// ═══════════════════════════════════════════════════
//  PLAYER IDENTITY
// ═══════════════════════════════════════════════════
let PLAYER_NAME = localStorage.getItem('player_name') || '';

function confirmPlayerName(){
  try {
    const input = document.getElementById('name-input');
    let name = (input ? input.value : '').trim().slice(0, 12);
    if(!name) name = 'Player';
    localStorage.setItem('player_name', name);
    PLAYER_NAME = name;
    const modal = document.getElementById('name-modal');
    if(modal) modal.style.display = 'none';
    registerPlayer(name);
    refreshHome();
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  PLAYER DATA
// ═══════════════════════════════════════════════════
let PD = {
  level:        load('level', 1),
  xp:           load('xp', 0),
  bestScore:    load('bestScore', 0),
  selectedAura: load('selectedAura', 'default'),
  scores:       load('scores', []),
};

function savePD(){
  save('level', PD.level);
  save('xp', PD.xp);
  save('bestScore', PD.bestScore);
  save('selectedAura', PD.selectedAura);
  save('scores', PD.scores);
}

function getRank(level){
  if(level>=25) return 'S';
  if(level>=18) return 'A';
  if(level>=12) return 'B';
  if(level>=8)  return 'C';
  if(level>=5)  return 'D';
  if(level>=3)  return 'E';
  return 'F';
}

function xpForLevel(level){ return 25 + (level-1)*15; }
function addXP(amount){
  PD.xp += amount;
  while(PD.xp >= xpForLevel(PD.level)){
    PD.xp -= xpForLevel(PD.level);
    PD.level++;
    savePD();
    return true;
  }
  savePD();
  return false;
}

function submitScore(score){
  PD.scores.push(score);
  PD.scores.sort(function(a,b){ return b-a; });
  PD.scores = PD.scores.slice(0,5);
  if(score > PD.bestScore) PD.bestScore = score;
  savePD();
}
function getScores(){ return PD.scores.slice(); }

// Cached Supabase player UUID — persisted in localStorage so we never re-create
// the same player.
function getPlayerId(){ return load('playerId', null); }
function setPlayerId(id){ if(id) save('playerId', id); }

/**
 * Register the player with the backend on first launch (or if ID was lost).
 * Silently skips if already registered or if backend is unavailable.
 */
function registerPlayer(name){
  if(getPlayerId()) return;
  try {
    fetch(NATIVE_API_BASE + '/api/players', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: name }),
    })
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(data){ if(data && data.player_id) setPlayerId(data.player_id); })
    .catch(function(){});
  } catch(_) {}
}

function getLocalLeaderboardFallback(){
  const scores = load('scores', []);
  const name   = localStorage.getItem('player_name') || 'Player';
  return scores.slice(0, 10).map(function(s){ return { name: name, score: s }; });
}

function fetchGlobalLeaderboard(){
  try {
    return fetch(NATIVE_API_BASE + '/api/leaderboard')
      .then(function(r){ return r.ok ? r.json() : []; })
      .catch(function(){ return []; });
  } catch(_) {
    return Promise.resolve([]);
  }
}

/**
 * Submit score on game over only.
 * Sends name + score + cached player_id (server reuses existing player row).
 * Falls back silently to localStorage-only if offline.
 */
function submitGlobalScore(score){
  if(score <= 0) return;
  const body = {
    name:      PLAYER_NAME,
    score:     score,
    player_id: getPlayerId(),
  };
  try {
    fetch(NATIVE_API_BASE + '/api/leaderboard', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    })
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(data){
      if(data && data.player_id) setPlayerId(data.player_id);
    })
    .catch(function(){});
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  DAILY MISSION SYSTEM
// ═══════════════════════════════════════════════════
let dailyMission = null;
function missionKey(){
  const d = new Date();
  return 'mission_'+d.getUTCFullYear()+'-'+(d.getUTCMonth()+1)+'-'+d.getUTCDate();
}
function generateDailyMission(){
  try {
    const stored = load(missionKey(), null);
    if(stored) return stored;
    const pool = [
      { id:'burst',   title:'Survive a BURST state', metric:'burst',   target:1,  xp:30 },
      { id:'perfects', title:'Land 10 PERFECT hits', metric:'perfects', target:10, xp:50 },
      { id:'streak',  title:'Reach a 5-hit streak', metric:'streak',   target:5,  xp:40 },
      { id:'decoy',   title:'Hit a DECOY once',     metric:'decoy',    target:1,  xp:45 },
    ];
    const m = pool[Math.floor(Math.random()*pool.length)];
    const obj = { ...m, progress:0, done:false };
    save(missionKey(), obj);
    return obj;
  } catch(_) {
    return { id:'fallback', title:'Play a round', metric:'fallback', target:1, xp:0, progress:0, done:false };
  }
}
function saveMission(){ try { if(dailyMission) save(missionKey(), dailyMission); } catch(_) {} }
function updateMissionProgress(metric, amount){
  try {
    if(!dailyMission || dailyMission.done || dailyMission.metric !== metric) return false;
    dailyMission.progress += amount;
    if(dailyMission.progress >= dailyMission.target){
      dailyMission.progress = dailyMission.target;
      dailyMission.done = true;
      saveMission();
      return true;
    }
    saveMission();
    return false;
  } catch(_) {
    return false;
  }
}

// ═══════════════════════════════════════════════════
//  SCREEN / NAV
// ═══════════════════════════════════════════════════
let _prevScreen = 'home-screen';
function showScreen(id){
  try {
    document.querySelectorAll('.screen').forEach(function(s){
      s.classList.remove('active');
    });
    const el = document.getElementById(id);
    if(el) el.classList.add('active');
    _prevScreen = id;
  } catch(_) {}
}

function goHome(){
  try {
    document.body.classList.remove('game-active');
    document.body.style.zoom = '1';
    document.body.style.transform = 'scale(1)';
    document.documentElement.style.zoom = '1';
    refreshHome();
    showScreen('home-screen');
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  HOME REFRESH
// ═══════════════════════════════════════════════════
function refreshHome(){
  try {
    const lbRows = document.getElementById('lb-rows');
    if(!lbRows) return;
    const aura = AURAS_DEF.find(function(a){ return a.id===PD.selectedAura; }) || AURAS_DEF[0];
    const rank  = getRank(PD.level);

  document.getElementById('home-player-name').textContent = localStorage.getItem('player_name') || 'Player';
  document.getElementById('home-rank').textContent = rank;
  document.getElementById('home-rank').style.color = aura.color;
  document.getElementById('home-rank').style.textShadow = '0 0 20px '+aura.glow;
  document.getElementById('home-level').textContent = 'LEVEL '+PD.level;
  const needed = xpForLevel(PD.level);
  document.getElementById('home-xp-label').textContent = 'XP '+PD.xp+' / '+needed;
  document.getElementById('home-xp-bar').style.width = (PD.xp/needed*100)+'%';
  document.getElementById('home-xp-bar').style.background = 'linear-gradient(90deg,'+aura.color+',#7c3aed)';

  document.getElementById('home-aura-label').textContent = aura.name.toUpperCase();
  const orb = document.getElementById('home-aura-preview');
  orb.style.borderColor = aura.color;
  orb.style.color = aura.color;
  orb.style.boxShadow = '0 0 18px '+aura.glow;

  document.getElementById('home-best-score').textContent = PD.bestScore;
  document.getElementById('home-rank-right').textContent = rank;
  document.getElementById('home-rank-right').style.color = aura.color;

  // Leaderboard: show loading then fetch global
  const rows = lbRows;
  rows.innerHTML = '<div class="lb-empty">Loading global scores...</div>';
  fetchGlobalLeaderboard().then(function(globalLB){
    const list   = (globalLB && globalLB.length) ? globalLB : getLocalLeaderboardFallback();
    const isLocal = !(globalLB && globalLB.length);
    if(!list.length){
      rows.innerHTML = '<div class="lb-empty">No scores yet — be the first!</div>';
      return;
    }
    const medals = ['gold','silver','bronze'];
    rows.innerHTML = (isLocal ? '<div class="lb-offline-note">Showing local scores</div>' : '')
      + list.map(function(e, i){
        const isYou = e.name === PLAYER_NAME;
        return '<div class="lb-row">'
          +'<span class="lb-rank '+(medals[i]||'')+'">#'+(i+1)+'</span>'
          +'<span style="color:'+(isYou?'var(--accent)':'#aaa')+';font-size:0.82rem;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e.name+(isYou?' ★':'')+'</span>'
          +'<span class="lb-score">'+Number(e.score).toLocaleString()+'</span>'
          +'</div>';
      }).join('');
  }).catch(function(){
    const list = getLocalLeaderboardFallback();
    if(!list.length){
      rows.innerHTML = '<div class="lb-empty">No scores yet — be the first!</div>';
      return;
    }
    const medals = ['gold','silver','bronze'];
    rows.innerHTML = '<div class="lb-offline-note">Showing local scores</div>'
      + list.map(function(e, i){
        const isYou = e.name === PLAYER_NAME;
        return '<div class="lb-row">'
          +'<span class="lb-rank '+(medals[i]||'')+'">#'+(i+1)+'</span>'
          +'<span style="color:'+(isYou?'var(--accent)':'#aaa')+';font-size:0.82rem;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+e.name+(isYou?' ★':'')+'</span>'
          +'<span class="lb-score">'+Number(e.score).toLocaleString()+'</span>'
          +'</div>';
      }).join('');
  });

    dailyMission = generateDailyMission();
    renderMissionCard();
    renderAuraMenu();
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  AURA MENU
// ═══════════════════════════════════════════════════
function renderAuraMenu(){
  try {
    const list = document.getElementById('aura-list');
    if(!list) return;
    list.innerHTML = AURAS_DEF.map(function(a){
    const unlocked = PD.level >= a.req;
    const equipped  = PD.selectedAura === a.id;
    let badge = equipped
      ? '<span class="aura-badge equipped">EQUIPPED</span>'
      : (!unlocked
          ? '<span class="aura-badge locked">LOCKED · LV '+a.req+'</span>'
          : '<span class="aura-badge unlocked">UNLOCK</span>');
    return '<div class="aura-item '+(equipped?'equipped':'')+' '+(!unlocked?'locked':'')+'" onclick="selectAura(\''+a.id+'\')">'
      + '<div class="aura-swatch" style="border-color:'+a.color+'; box-shadow:0 0 18px '+a.glow+'; background: radial-gradient(circle at 30% 30%, '+a.color+' 0%, rgba(0,0,0,0.15) 58%, rgba(0,0,0,0.45) 100%);"></div>'
      + '<div class="aura-info">'
      +   '<div class="aura-name">'+a.name+'</div>'
      +   '<div class="aura-req">Requires level '+a.req+'</div>'
      + '</div>'
      + badge
      + '</div>';
    }).join('');
  } catch(_) {}
}

function selectAura(id){
  try {
    const aura = AURAS_DEF.find(function(a){ return a.id===id; });
    if(!aura || PD.level < aura.req) return;
    PD.selectedAura = id;
    savePD();
    applyAuraCSS(id);
    refreshHome();
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  GAME LAUNCH
// ═══════════════════════════════════════════════════
let game = null;

function startGame(){
  try {
    document.body.classList.add('game-active');
    showScreen('game-screen');
    if(game){ game.destroy(); }
    game = new AuraGame();
    game.start();
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  GAME ENGINE
// ═══════════════════════════════════════════════════
class AuraGame {
  constructor(){
    this.canvas = document.getElementById('game-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    this.bindResize();

    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.perfects = 0;
    this.sessionXp = 0;
    this.missed = 0;

    this.angle = 0;
    this.direction = 1;

    this.arcStart = 0;
    this.arcSize = 60;
    this.arcSizeTarget = 60;

    this.awakeMode = false;

    this.currentState = 'NORMAL';
    this.stateTimer = 0;
    this.stateInterval = 12000;
    this.burstClock = 0;
    this.lastTime = null;

    this.glitchX = 0;
    this.glitchY = 0;
    this.decoyArcStart = 180;

    this.burstSurvived = false;
    this.decoyScored = false;

    this.particles = [];
    this.partTimer = 0;
    this.shockwaves = [];

    this._activePointerId = null;

    this.slowMoTimer = 0;
    this.slowMoFactor = 1;

    this.startingBest = PD.bestScore;
    this.newBestFired = false;

    this.aura = AURAS_DEF.find(function(a){ return a.id===PD.selectedAura; }) || AURAS_DEF[0];

    this.breathT = 0;
    this.held = false;

    this._tint = document.getElementById('state-tint');
    this._burstOvl = document.getElementById('burst-overlay');
    this._indicator = document.getElementById('state-indicator');
    this._livesWrap = document.getElementById('lives-wrap');
    this._holdRing = document.getElementById('hold-ring');
    this._multLabel = document.getElementById('hud-mult');
  }

  resize(){
    const size = Math.min(window.innerWidth * 0.92, window.innerHeight * 0.68, 520);
    this.canvas.width = size;
    this.canvas.height = size;
    this.sz = size;
    this.cx = size/2;
    this.cy = size/2;
    this.R = size * 0.43;
    const hr = this._holdRing;
    if(hr){
      const d = this.R * 2 * 1.12;
      hr.style.width = d+'px';
      hr.style.height = d+'px';
      hr.style.left = ((this.sz - d)/2)+'px';
      hr.style.top = ((this.sz - d)/2)+'px';
    }
  }

  start(){
    if(this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.running = true;
    this.newArc();
    this.renderLives();
    this.initBestChase();
    this.updateHUD();
    this.bindInput();
    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(t => this.loop(t));
  }

  destroy(){
    this.running = false;
    if(this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.lastTime = null;
    this.unbindInput();
    this.unbindResize();
  }

  bindResize(){
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
  }
  unbindResize(){
    if(this._resize) window.removeEventListener('resize', this._resize);
  }

  bindInput(){
    this._pDown = e => {
      if(this._activePointerId !== null) return;
      this._activePointerId = e.pointerId;
      this.held = true;
      this._holdRing.classList.add('visible');
      this.checkHit();
      e.preventDefault();
    };
    this._pUp = e => {
      if(e.pointerId !== this._activePointerId) return;
      this._activePointerId = null;
      this.held = false;
      this._holdRing.classList.remove('visible');
      this.checkHit();
    };
    this._pCancel = e => {
      if(e.pointerId !== this._activePointerId) return;
      this._activePointerId = null;
      this.held = false;
      this._holdRing.classList.remove('visible');
      this.checkHit();
    };
    window.addEventListener('pointerdown', this._pDown, {passive:false});
    window.addEventListener('pointerup', this._pUp, {passive:false});
    window.addEventListener('pointercancel', this._pCancel, {passive:false});
  }
  unbindInput(){
    window.removeEventListener('pointerdown', this._pDown);
    window.removeEventListener('pointerup', this._pUp);
    window.removeEventListener('pointercancel', this._pCancel);
  }

  get lvl(){ return PD.level; }

  get baseSpeed(){ return Math.min(90 + this.lvl * 10, 300); }
  get arcBase(){ return Math.max(20, 60 - this.lvl * 3); }

  getStatePool(){
    const lvl = this.lvl;
    if(lvl <=  5) return [['NORMAL', 1]];
    if(lvl <= 12) return [['NORMAL', 3], ['REVERSE', 1.5], ['SHRINK', 1.5]];
    if(lvl <= 20) return [['NORMAL', 3], ['REVERSE', 1.5], ['SHRINK', 1.5], ['BURST', 1.2]];
    return [['NORMAL', 3], ['REVERSE', 1.5], ['SHRINK', 1.5], ['BURST', 1.3], ['DECOY', 0.6]];
  }

  getStateIntervalRange(){
    const lvl = this.lvl;
    if(lvl <=  5) return [20000, 30000];
    if(lvl <= 12) return [12000, 18000];
    if(lvl <= 20) return [ 9500, 15000];
    return [ 8000, 13000];
  }

  newArc(){
    this.arcStart = Math.random() * 360;
    this.arcSizeTarget = this.arcBase;
    if(this.currentState !== 'SHRINK') this.arcSize = this.arcSizeTarget;
    if(this.currentState === 'DECOY'){
      this.decoyArcStart = (this.arcStart + 80 + Math.random()*100) % 360;
    }
  }

  checkHit(){
    const a = norm360(this.angle);
    const s = norm360(this.arcStart);
    const e = norm360(s + this.arcSize);
    const hit = s <= e ? (a>=s && a<=e) : (a>=s || a<=e);
    if(hit){
      this.onPerfect();
    } else {
      const dStart = Math.min(Math.abs(a-s), 360-Math.abs(a-s));
      const dEnd = Math.min(Math.abs(a-e), 360-Math.abs(a-e));
      const dist = Math.min(dStart, dEnd);
      this.onMiss(dist);
    }
  }

  onPerfect(){
    this.streak++;
    this.perfects++;
    if(this.streak > this.bestStreak) this.bestStreak = this.streak;

    const mult = this.awakeMode ? 2 : 1;
    const streakB = Math.floor(this.streak/3);
    const pts = (10 + streakB*5) * mult;
    const xpGain = (2 + streakB) * mult;

    this.score += pts;
    this.sessionXp += xpGain;

    const leveled = addXP(xpGain);
    if(leveled) this.showLevelUp();

    let missionCompleted = false;
    missionCompleted = updateMissionProgress('perfects', 1) || missionCompleted;
    if(this.currentState === 'DECOY'){
      missionCompleted = updateMissionProgress('decoy', 1) || missionCompleted;
    }
    if(this.streak === 3 || this.streak === 5 || this.streak === 7 || this.streak === 10){
      missionCompleted = updateMissionProgress('streak', 1) || missionCompleted;
      if(dailyMission.id === 'streak' && this.streak >= dailyMission.target && !dailyMission.done){
        dailyMission.progress = dailyMission.target;
        dailyMission.done = true;
        saveMission();
        missionCompleted = true;
      }
    }
    if(missionCompleted) this.showMissionComplete();

    if(!this.newBestFired && this.startingBest > 0 && this.score > this.startingBest){
      this.newBestFired = true;
      this.showNewBest();
    }

    this.updateHUD();
    this.showFeedback('PERFECT');
    this.spawnPerfectParticles();
    this.newArc();

    if(this.streak >= 5 && !this.awakeMode){
      this.awakeMode = true;
      this.showAwakened();
      document.getElementById('game-screen').classList.add('awakened-mode');
    }
  }

  onMiss(dist){
    this.missed++;
    this.streak = 0;
    this.awakeMode = false;
    document.getElementById('game-screen').classList.remove('awakened-mode');

    const isClose = typeof dist === 'number' && dist <= 15;

    this.updateHUD();
    this.renderLives();

    if(isClose){
      this.showFeedback('CLOSE', dist);
      const t = 1 - (dist / 15);
      this.slowMoTimer = 0.2 + t * 0.1;
      this.slowMoFactor = 0.25;
    } else {
      this.showFeedback('MISS');
    }
    this.shakeScreen();
    this.newArc();

    if(this.missed >= MAX_MISSES){
      setTimeout(() => this.gameOver(), 250);
    }
  }

  gameOver(){
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.unbindInput();
    document.getElementById('game-screen').classList.remove('awakened-mode');
    this._tint.style.opacity = '0';
    this._burstOvl.classList.remove('active');

    const isNewBest = this.score > 0 && this.score >= PD.bestScore;
    submitScore(this.score);
    submitGlobalScore(this.score);

    document.getElementById('go-score').textContent = this.score.toLocaleString();
    document.getElementById('go-streak').textContent = this.bestStreak;
    document.getElementById('go-perfects').textContent = this.perfects;
    document.getElementById('go-level').textContent = PD.level;
    document.getElementById('go-xp').textContent = '+'+this.sessionXp+' XP earned';
    document.getElementById('go-best').textContent = 'Best: '+PD.bestScore.toLocaleString();

    const nb = document.getElementById('go-new-best');
    nb.style.display = isNewBest ? 'inline-block' : 'none';

    document.body.classList.remove('game-active');
    document.body.style.zoom = '1';
    document.body.style.transform = 'scale(1)';
    document.documentElement.style.zoom = '1';
    showScreen('gameover-screen');
  }

  loop(ts){
    if(!this.running) return;
    if(this.raf) this.raf = null;
    const dt = this.lastTime !== null ? Math.min(ts - this.lastTime, 50) : 16;
    this.lastTime = ts;
    this.update(dt);
    this.draw();
    if(this.running) this.raf = requestAnimationFrame(t => this.loop(t));
  }

  update(dt){
    let dtS = dt/1000;

    if(this.slowMoTimer > 0){
      this.slowMoTimer -= dtS;
      dtS *= this.slowMoFactor;
      if(this.slowMoTimer <= 0){
        this.slowMoTimer = 0;
        this.slowMoFactor = 1;
      }
    }

    this.stateTimer += dt;
    if(this.stateTimer >= this.stateInterval){
      this.stateTimer = 0;
      const range = this.getStateIntervalRange();
      this.stateInterval = rb(range[0], range[1]);
      this.switchState();
    }

    if(this.currentState === 'BURST'){
      this.burstClock += dt;
      if(!this.burstSurvived && this.burstClock > 3000){
        this.burstSurvived = true;
        const mc = updateMissionProgress('burst', 1);
        if(mc) this.showMissionComplete();
      }
    }

    let speed = this.baseSpeed;
    if(this.currentState === 'BURST'){
      const bt = (this.burstClock % 1200)/1200;
      speed *= 1 + Math.sin(bt * Math.PI*2) * 0.65;
    }

    this.direction = this.currentState === 'REVERSE' ? -1 : 1;
    this.angle = norm360(this.angle + speed * dtS * this.direction);

    if(this.currentState === 'SHRINK'){
      this.arcSize = Math.max(this.arcSizeTarget * 0.45, this.arcSize - 5*dtS);
    } else {
      this.arcSize += (this.arcSizeTarget - this.arcSize) * 0.08;
    }

    this.breathT += dtS;

    if(this.currentState === 'DECOY' && Math.random() < 0.06){
      this.glitchX = (Math.random()-0.5)*3;
      this.glitchY = (Math.random()-0.5)*3;
    } else {
      this.glitchX *= 0.7;
      this.glitchY *= 0.7;
    }

    this.partTimer += dt;
    if(this.awakeMode && this.partTimer > 55){
      this.partTimer = 0;
      this.spawnAmbientParticle();
    }

    this.particles = this.particles.filter(function(p){
      p.life -= dtS;
      p.x += p.vx*dtS;
      p.y += p.vy*dtS;
      return p.life > 0;
    });

    this.shockwaves = this.shockwaves.filter(function(sw){
      sw.t += dtS;
      return sw.t < sw.maxT;
    });
  }

  draw(){
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0,0,w,h);
  }

  updateHUD(){}
  renderLives(){}
  initBestChase(){}
  bindInput(){}
  unbindInput(){}
  showLevelUp(){}
  showMissionComplete(){}
  showNewBest(){}
  showAwakened(){}
  showFeedback(){}
  spawnPerfectParticles(){}
  shakeScreen(){}
  switchState(){}
  spawnAmbientParticle(){}
}

function shareScore(){
  try {
    const scoreEl = document.getElementById('go-score');
    const score = scoreEl ? scoreEl.textContent : '0';
    const name  = localStorage.getItem('player_name') || 'Player';
    const text  = name+' scored '+score+' in Aura Circle! Can you beat me? 🎯';
    if(navigator.share){
      navigator.share({ title:'Aura Circle', text: text, url: location.href }).catch(function(){});
    } else {
      navigator.clipboard.writeText(text)
        .then(function(){ flashShareBtn('Copied!'); })
        .catch(function(){ alert(text); });
    }
  } catch(_) {}
}

function flashShareBtn(msg){
  const btn = document.querySelector('.btn-share');
  if(!btn) return;
  const orig = btn.textContent;
  btn.textContent = msg;
  setTimeout(function(){ btn.textContent = orig; }, 1800);
}

function d2r(d){ return d*Math.PI/180; }
function norm360(a){ return ((a%360)+360)%360; }
function rb(a,b){ return a+Math.random()*(b-a); }

function initApp(){
  try {
    document.body.classList.remove('game-active');
    const playBtn = document.querySelector('.btn.btn-primary');
    if(playBtn && !playBtn.dataset.bound){
      playBtn.dataset.bound = '1';
      playBtn.addEventListener('click', startGame);
    }
    const modal = document.getElementById('name-modal');
    if(modal && !PLAYER_NAME){
      modal.style.display = 'flex';
      setTimeout(function(){ const i = document.getElementById('name-input'); if(i) i.focus(); }, 50);
    } else if(PLAYER_NAME){
      registerPlayer(PLAYER_NAME);
    }
    applyAuraCSS(PD.selectedAura);
    refreshHome();
  } catch(_) {}
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', initApp, { once: true });
} else {
  initApp();
}

if('serviceWorker' in navigator){
  window.addEventListener('load', function(){
    navigator.serviceWorker.register('/service-worker.js')
      .catch(function(){});
  });
}
