'use strict';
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
  const input = document.getElementById('name-input');
  let name = (input ? input.value : '').trim().slice(0, 12);
  if(!name) name = 'Player';
  localStorage.setItem('player_name', name);
  PLAYER_NAME = name;
  document.getElementById('name-modal').style.display = 'none';
  registerPlayer(name); // first run — create player row immediately
  refreshHome();
}

(function initNameModal(){
  if(!PLAYER_NAME){
    document.getElementById('name-modal').style.display = 'flex';
    setTimeout(function(){ const i = document.getElementById('name-input'); if(i) i.focus(); }, 50);
  } else {
    registerPlayer(PLAYER_NAME); // returning player — ensure ID is cached
  }
})();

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
function xpForLevel(l){ return 20 + l * 5; }

function addXP(amount){
  let leveled = false;
  PD.xp += amount;
  while(PD.xp >= xpForLevel(PD.level)){
    PD.xp -= xpForLevel(PD.level);
    PD.level++;
    leveled = true;
  }
  savePD();
  return leveled;
}

// ═══════════════════════════════════════════════════
//  LOCAL LEADERBOARD
// ═══════════════════════════════════════════════════
function submitScore(score){
  PD.scores.push(score);
  PD.scores.sort(function(a,b){ return b-a; });
  PD.scores = PD.scores.slice(0,5);
  if(score > PD.bestScore) PD.bestScore = score;
  savePD();
}

function getLeaderboard(){
  return PD.scores.slice();
}

// ═══════════════════════════════════════════════════
//  GLOBAL LEADERBOARD  (Supabase via API server)
// ═══════════════════════════════════════════════════
// When running as a native Capacitor app, set this to your deployed URL:
//   e.g. 'https://my-aura-game.replit.app'
// Leave empty ('') when running in a browser (uses relative path).
const NATIVE_API_BASE = (function(){
  try {
    return (window.Capacitor && window.Capacitor.isNativePlatform())
      ? '' // TODO: replace with your production URL, e.g. 'https://YOUR-APP.replit.app'
      : '';
  } catch(_){ return ''; }
})();

// Cached Supabase player UUID — persisted in localStorage so we never re-create
// the same player.
function getPlayerId(){ return load('playerId', null); }
function setPlayerId(id){ if(id) save('playerId', id); }

/**
 * Register the player with the backend on first launch (or if ID was lost).
 * Silently skips if already registered or if backend is unavailable.
 */
function registerPlayer(name){
  if(getPlayerId()) return; // already have an ID — skip
  fetch(NATIVE_API_BASE + '/api/players', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ name: name }),
  })
  .then(function(r){ return r.ok ? r.json() : null; })
  .then(function(data){ if(data && data.player_id) setPlayerId(data.player_id); })
  .catch(function(){}); // offline — will retry on next score submit
}

function getLocalLeaderboardFallback(){
  const scores = load('scores', []);
  const name   = localStorage.getItem('player_name') || 'Player';
  return scores.slice(0, 10).map(function(s){ return { name: name, score: s }; });
}

function fetchGlobalLeaderboard(){
  return fetch(NATIVE_API_BASE + '/api/leaderboard')
    .then(function(r){ return r.ok ? r.json() : []; })
    .catch(function(){ return []; });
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
  fetch(NATIVE_API_BASE + '/api/leaderboard', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  })
  .then(function(r){ return r.ok ? r.json() : null; })
  .then(function(data){
    if(data && data.player_id) setPlayerId(data.player_id);
  })
  .catch(function(){
    // Offline — score already saved to localStorage by submitScore(); no action needed.
  });
}

// ═══════════════════════════════════════════════════
//  DAILY MISSION SYSTEM
// ═══════════════════════════════════════════════════
const MISSION_TYPES = [
  { id:'perfects',  template: function(n){ return 'Land '+n+' PERFECT hits'; },    target: [8,12,16,20], xp: [20,30,40,50] },
  { id:'streak',    template: function(n){ return 'Reach a streak of '+n; },         target: [3,5,7,10],  xp: [25,35,50,65] },
  { id:'burst',     template: function()  { return 'Survive a BURST state'; },       target: [1],          xp: [30] },
  { id:'decoy',     template: function()  { return 'Score while in DECOY state'; },  target: [1,3,5],      xp: [25,40,55] },
];

function getTodayKey(){
  const d = new Date();
  return d.getFullYear()+'-'+d.getMonth()+'-'+d.getDate();
}

function generateDailyMission(){
  const dateKey = getTodayKey();
  const stored = load('mission', null);
  if(stored && stored.dateKey === dateKey){
    return stored;
  }
  let seed = 0;
  for(let i=0;i<dateKey.length;i++) seed = (seed*31 + dateKey.charCodeAt(i)) & 0xffff;
  const mtype = MISSION_TYPES[seed % MISSION_TYPES.length];
  const tierIdx = (seed >> 4) % mtype.target.length;
  const mission = {
    dateKey:   dateKey,
    id:        mtype.id,
    desc:      mtype.template(mtype.target[tierIdx]),
    target:    mtype.target[tierIdx],
    xpReward:  mtype.xp[tierIdx],
    progress:  0,
    done:      false,
  };
  save('mission', mission);
  return mission;
}

let dailyMission = generateDailyMission();

function saveMission(){ save('mission', dailyMission); }

function updateMissionProgress(type, amount){
  amount = amount === undefined ? 1 : amount;
  if(dailyMission.done) return false;
  if(dailyMission.id !== type) return false;
  dailyMission.progress = Math.min(dailyMission.target, dailyMission.progress + amount);
  if(dailyMission.progress >= dailyMission.target){
    dailyMission.done = true;
    saveMission();
    return true;
  }
  saveMission();
  return false;
}

function renderMissionCard(){
  const m = dailyMission;
  const pct = Math.min(100, (m.progress / m.target) * 100);
  document.getElementById('mission-desc').textContent = m.desc;
  document.getElementById('mission-reward-label').textContent = '+'+m.xpReward+' XP';
  document.getElementById('mission-bar').style.width = pct + '%';
  document.getElementById('mission-progress-label').textContent = m.progress+' / '+m.target;
  const doneLabel = document.getElementById('mission-done-label');
  const progLabel = document.getElementById('mission-progress-label');
  if(m.done){
    doneLabel.style.display = 'block';
    progLabel.style.display = 'none';
    document.getElementById('mission-bar').style.background = '#00ff88';
  } else {
    doneLabel.style.display = 'none';
    progLabel.style.display = 'block';
  }
}

// ═══════════════════════════════════════════════════
//  SCREEN MANAGEMENT
// ═══════════════════════════════════════════════════
let _prevScreen = null;

function showScreen(id){
  document.querySelectorAll('.screen').forEach(function(s){
    s.classList.remove('active');
  });
  const el = document.getElementById(id);
  el.classList.add('active');
  _prevScreen = id;
}

function goHome(){
  document.body.classList.remove('game-active');
  refreshHome();
  showScreen('home-screen');
}

// ═══════════════════════════════════════════════════
//  HOME REFRESH
// ═══════════════════════════════════════════════════
function refreshHome(){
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
  const rows = document.getElementById('lb-rows');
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
}

// ═══════════════════════════════════════════════════
//  AURA MENU
// ═══════════════════════════════════════════════════
function renderAuraMenu(){
  const list = document.getElementById('aura-list');
  list.innerHTML = AURAS_DEF.map(function(a){
    const unlocked = PD.level >= a.req;
    const equipped  = PD.selectedAura === a.id;
    let badge = equipped
      ? '<span class="aura-badge equipped">EQUIPPED</span>'
      : (!unlocked
        ? '<span class="aura-badge locked-badge">LVL '+a.req+'</span>'
        : '<span class="aura-badge equip">EQUIP</span>');
    const onclick = (unlocked && !equipped) ? 'equipAura(\''+a.id+'\')' : '';
    return '<div class="aura-card '+(equipped?'selected':'')+' '+(!unlocked?'locked':'')+'" onclick="'+onclick+'">'
      +'<div class="aura-dot" style="background:radial-gradient(circle at 38% 38%,'+a.color+',#111);box-shadow:0 0 14px '+a.glow+'"></div>'
      +'<div class="aura-info">'
        +'<div class="aura-name">'+a.name+' Aura</div>'
        +'<div class="aura-req">Requires Level '+a.req+'</div>'
      +'</div>'
      +badge
    +'</div>';
  }).join('');
}

function equipAura(id){
  PD.selectedAura = id;
  savePD();
  applyAuraCSS(id);
  renderAuraMenu();
}

function applyAuraCSS(id){
  const aura = AURAS_DEF.find(function(a){ return a.id===id; }) || AURAS_DEF[0];
  document.documentElement.style.setProperty('--accent', aura.color);
  document.documentElement.style.setProperty('--glow', aura.glow);
}

// ═══════════════════════════════════════════════════
//  GAME LAUNCH
// ═══════════════════════════════════════════════════
let game = null;

function startGame(){
  document.body.classList.add('game-active');
  showScreen('game-screen');
  if(game){ game.destroy(); }
  game = new AuraGame();
  game.start();
}

// ═══════════════════════════════════════════════════
//  GAME ENGINE
// ═══════════════════════════════════════════════════
class AuraGame {
  constructor(){
    this.canvas = document.getElementById('game-canvas');
    this.ctx    = this.canvas.getContext('2d');
    this.raf    = null;
    this.running = false;
    this._resH  = () => this.resize();
    window.addEventListener('resize', this._resH);
    this.resize();

    this.score      = 0;
    this.streak     = 0;
    this.bestStreak = 0;
    this.perfects   = 0;
    this.sessionXp  = 0;
    this.missed     = 0;

    this.angle     = 0;
    this.direction = 1;

    this.arcStart      = 0;
    this.arcSize       = 60;
    this.arcSizeTarget = 60;

    this.awakeMode = false;

    this.currentState  = 'NORMAL';
    this.stateTimer    = 0;
    this.stateInterval = 12000; // overwritten on first switch using level-aware range
    this.burstClock    = 0;
    this.lastTime      = null;

    this.glitchX       = 0;
    this.glitchY       = 0;
    this.decoyArcStart = 180;

    this.burstSurvived = false;
    this.decoyScored   = false;

    this.particles  = [];
    this.partTimer  = 0;
    this.shockwaves = [];

    this._activePointerId = null;

    // Slow-motion on near-miss (visual only — no scoring change)
    this.slowMoTimer = 0;       // seconds remaining
    this.slowMoFactor = 1;      // 1 = normal, 0.25 = quarter speed

    // "Beat your best" chase
    this.startingBest = PD.bestScore;
    this.newBestFired = false;

    this.aura = AURAS_DEF.find(function(a){ return a.id===PD.selectedAura; }) || AURAS_DEF[0];

    this.breathT = 0;

    this.held = false;

    this._tint       = document.getElementById('state-tint');
    this._burstOvl   = document.getElementById('burst-overlay');
    this._indicator  = document.getElementById('state-indicator');
    this._livesWrap  = document.getElementById('lives-wrap');
    this._holdRing   = document.getElementById('hold-ring');
    this._multLabel  = document.getElementById('hud-mult');
  }

  resize(){
    const size = Math.min(window.innerWidth * 0.92, window.innerHeight * 0.68, 520);
    this.canvas.width  = size;
    this.canvas.height = size;
    this.sz = size;
    this.cx = size/2;
    this.cy = size/2;
    this.R  = size * 0.43;
    const hr = this._holdRing;
    if(hr){
      const d = this.R * 2 * 1.12;
      hr.style.width  = d+'px';
      hr.style.height = d+'px';
      hr.style.left   = ((this.sz - d)/2)+'px';
      hr.style.top    = ((this.sz - d)/2)+'px';
    }
  }

  start(){
    this.running = true;
    this.newArc();
    this.renderLives();
    this.initBestChase();
    this.updateHUD();
    this.bindInput();
    this.lastTime = null;
    this.raf = requestAnimationFrame(t=>this.loop(t));
  }

  initBestChase(){
    const el = document.getElementById('hud-best-chase');
    if(this.startingBest > 0){
      document.getElementById('hud-best-chase-value').textContent = this.startingBest.toLocaleString();
      el.style.display = 'flex';
      el.classList.remove('beaten');
    } else {
      el.style.display = 'none';
    }
  }

  destroy(){
    this.running = false;
    if(this.raf) cancelAnimationFrame(this.raf);
    this.unbindInput();
    window.removeEventListener('resize', this._resH);
    this._tint.style.opacity = '0';
    this._burstOvl.classList.remove('active');
    document.getElementById('game-screen').classList.remove('awakened-mode');
    const bc = document.getElementById('hud-best-chase');
    if(bc) bc.style.display = 'none';
  }

  bindInput(){
    // Pointer events unify mouse + touch + pen.
    // Multi-touch is locked out by tracking the first active pointer id.
    this._pDown = e => {
      if(this._activePointerId !== null) return;        // ignore extra fingers
      this._activePointerId = e.pointerId;
      e.preventDefault();
      this.onDown();
    };
    this._pUp = e => {
      if(e.pointerId !== this._activePointerId) return; // ignore extra fingers
      this._activePointerId = null;
      e.preventDefault();
      this.onUp();
    };
    this._pCancel = e => {
      if(e.pointerId !== this._activePointerId) return;
      this._activePointerId = null;
      this.onUp();
    };

    // Block pinch-zoom, double-tap zoom, and right-click menu.
    this._block = e => e.preventDefault();

    // Bind to window so the entire screen acts as the input surface
    // (works whether the player taps the canvas or any HUD margin).
    window.addEventListener('pointerdown',   this._pDown,   {passive:false});
    window.addEventListener('pointerup',     this._pUp,     {passive:false});
    window.addEventListener('pointercancel', this._pCancel, {passive:false});
    window.addEventListener('gesturestart',  this._block,   {passive:false});
    window.addEventListener('contextmenu',   this._block);
  }
  unbindInput(){
    if(!this._pDown) return;
    window.removeEventListener('pointerdown',   this._pDown);
    window.removeEventListener('pointerup',     this._pUp);
    window.removeEventListener('pointercancel', this._pCancel);
    window.removeEventListener('gesturestart',  this._block);
    window.removeEventListener('contextmenu',   this._block);
    this._activePointerId = null;
  }

  onDown(){
    this.held = true;
    this._holdRing.classList.add('visible');
  }
  onUp(){
    if(!this.held) return;
    this.held = false;
    this._holdRing.classList.remove('visible');
    this.checkHit();
  }

  get lvl(){ return PD.level; }

  // Smooth, monotonic difficulty curve — no tier-cliffs.
  // Speed: lv1≈80, lv5≈112, lv12≈168, lv20≈232, capped 280.
  get baseSpeed(){ return Math.min(80 + (this.lvl-1)*8, 280); }
  // Arc:   lv1≈75°, lv5≈67°, lv12≈53°, lv20≈37°, floored 28°.
  get arcBase(){ return Math.max(75 - (this.lvl-1)*2, 28); }

  // ── State pool gated by level ─────────────────────────────────────
  //   0– 5  easy        — NORMAL only
  //   6–12  add REVERSE + SHRINK
  //  13–20  add BURST
  //  20+    add rare DECOY
  // Weights keep NORMAL dominant so progression feels fair.
  getStatePool(){
    const lvl = this.lvl;
    if(lvl <=  5) return [['NORMAL', 1]];
    if(lvl <= 12) return [['NORMAL', 3], ['REVERSE', 1.5], ['SHRINK', 1.5]];
    if(lvl <= 20) return [['NORMAL', 3], ['REVERSE', 1.5], ['SHRINK', 1.5], ['BURST', 1.2]];
    return         [['NORMAL', 3], ['REVERSE', 1.5], ['SHRINK', 1.5], ['BURST', 1.3], ['DECOY', 0.6]];
  }

  // Lower levels get longer recovery time between switches.
  getStateIntervalRange(){
    const lvl = this.lvl;
    if(lvl <=  5) return [20000, 30000]; // effectively rare (pool is NORMAL-only anyway)
    if(lvl <= 12) return [12000, 18000];
    if(lvl <= 20) return [ 9500, 15000];
    return         [ 8000, 13000];
  }

  newArc(){
    this.arcStart      = Math.random() * 360;
    this.arcSizeTarget = this.arcBase * (this.awakeMode ? 0.85 : 1);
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
      // Distance to nearest arc edge (in degrees, 0–180)
      const dStart = Math.min(Math.abs(a-s), 360-Math.abs(a-s));
      const dEnd   = Math.min(Math.abs(a-e), 360-Math.abs(a-e));
      const dist   = Math.min(dStart, dEnd);
      this.onMiss(dist);
    }
  }

  onPerfect(){
    this.streak++;
    this.perfects++;
    if(this.streak > this.bestStreak) this.bestStreak = this.streak;

    const mult     = this.awakeMode ? 2 : 1;
    const streakB  = Math.floor(this.streak/3);
    const pts      = (10 + streakB*5) * mult;
    const xpGain   = (2 + streakB) * mult;

    this.score    += pts;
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

    // NEW BEST mid-game trigger (fires once when score crosses prior best)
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

    // Close-miss = within 15° of the arc edge → cinematic feedback
    const isClose = typeof dist === 'number' && dist <= 15;

    this.updateHUD();
    this.renderLives();

    if(isClose){
      this.showFeedback('CLOSE', dist);
      // Slow-mo 0.2–0.3s scaled by how close it was (closer = longer)
      const t = 1 - (dist / 15);                   // 0..1
      this.slowMoTimer  = 0.2 + t * 0.1;           // 0.2–0.3 seconds
      this.slowMoFactor = 0.25;                    // quarter speed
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

    document.getElementById('go-score').textContent   = this.score.toLocaleString();
    document.getElementById('go-streak').textContent  = this.bestStreak;
    document.getElementById('go-perfects').textContent = this.perfects;
    document.getElementById('go-level').textContent   = PD.level;
    document.getElementById('go-xp').textContent      = '+'+this.sessionXp+' XP earned';
    document.getElementById('go-best').textContent    = 'Best: '+PD.bestScore.toLocaleString();

    const nb = document.getElementById('go-new-best');
    nb.style.display = isNewBest ? 'inline-block' : 'none';

    document.body.classList.remove('game-active');
    showScreen('gameover-screen');
  }

  loop(ts){
    if(!this.running) return;
    const dt = this.lastTime !== null ? Math.min(ts - this.lastTime, 50) : 16;
    this.lastTime = ts;
    this.update(dt);
    this.draw();
    this.raf = requestAnimationFrame(t=>this.loop(t));
  }

  update(dt){
    let dtS = dt/1000;

    // Apply slow-mo (visual time scale) — does NOT affect lives or scoring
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
      this.stateTimer    = 0;
      const range        = this.getStateIntervalRange();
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

    let speed = this.baseSpeed * (this.awakeMode ? 1.4 : 1);
    if(this.lvl >= 8 && Math.random() < 0.0003) speed *= 1.3;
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
      p.vy += 50*dtS;
      return p.life > 0;
    });

    this.shockwaves = this.shockwaves.filter(function(sw){
      sw.radius += 540 * dtS;
      return sw.radius <= sw.maxR;
    });
  }

  draw(){
    const {ctx, cx, cy, R, sz} = this;
    ctx.clearRect(0, 0, sz, sz);

    ctx.save();
    ctx.translate(cx + this.glitchX, cy + this.glitchY);

    const breath = 0.5 + 0.5*Math.sin(this.breathT * 1.1);
    const glowR  = R + 4 + breath*9;
    const grad   = ctx.createRadialGradient(0,0, R-6, 0,0, glowR+22);
    grad.addColorStop(0, stateRgba(this.currentState, 0.35 + breath*0.1));
    grad.addColorStop(1, 'transparent');
    ctx.beginPath();
    ctx.arc(0,0, glowR+22, 0, Math.PI*2);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0,0, R, 0, Math.PI*2);
    ctx.strokeStyle = stateRgba(this.currentState, 0.28 + breath*0.14);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0,0, R-14, 0, Math.PI*2);
    ctx.strokeStyle = stateRgba(this.currentState, 0.08);
    ctx.lineWidth = 1;
    ctx.stroke();

    for(let t=0; t<12; t++){
      const tr = (t*30 - 90) * Math.PI/180;
      const inner = R - 10;
      const outer = R + (t%3===0 ? 6 : 3);
      ctx.beginPath();
      ctx.moveTo(Math.cos(tr)*inner, Math.sin(tr)*inner);
      ctx.lineTo(Math.cos(tr)*outer, Math.sin(tr)*outer);
      ctx.strokeStyle = stateRgba(this.currentState, t%3===0 ? 0.25 : 0.1);
      ctx.lineWidth = t%3===0 ? 1.5 : 1;
      ctx.stroke();
    }

    this.drawArc(ctx, R);

    if(this.currentState === 'DECOY'){
      const flicker = 0.18 + 0.12*Math.sin(Date.now()/140);
      ctx.globalAlpha = flicker;
      this.drawDecoyArc(ctx, R);
      ctx.globalAlpha = 1;
    }

    this.drawPointer(ctx, R);

    ctx.beginPath();
    ctx.arc(0,0, 4, 0, Math.PI*2);
    ctx.fillStyle = stateRgba(this.currentState, 0.45);
    ctx.shadowColor = stateRgba(this.currentState, 1);
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;

    this.shockwaves.forEach(function(sw){
      ctx.beginPath();
      ctx.arc(0,0, sw.radius, 0, Math.PI*2);
      ctx.strokeStyle = 'rgba(255,165,0,'+(0.65*(1-sw.radius/sw.maxR))+')';
      ctx.lineWidth   = 3;
      ctx.stroke();
    });

    ctx.restore();

    this.drawParticles(ctx);
  }

  drawArc(ctx, R){
    const s = d2r(this.arcStart - 90);
    const e = d2r(this.arcStart + this.arcSize - 90);
    const ac = this.aura.arc;

    ctx.save();
    ctx.beginPath();
    ctx.arc(0,0, R, s, e);
    ctx.strokeStyle = ac;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.shadowColor = ac;
    ctx.shadowBlur  = 22;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0,0, R, s, e);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.restore();
  }

  drawDecoyArc(ctx, R){
    const s = d2r(this.decoyArcStart - 90);
    const e = d2r(this.decoyArcStart + this.arcSize - 90);
    ctx.save();
    ctx.beginPath();
    ctx.arc(0,0, R, s, e);
    ctx.strokeStyle = '#ff6633';
    ctx.lineWidth   = 11;
    ctx.lineCap     = 'round';
    ctx.shadowColor = '#ff6633';
    ctx.shadowBlur  = 14;
    ctx.stroke();
    ctx.restore();
  }

  drawPointer(ctx, R){
    const rad = d2r(this.angle - 90);
    const px  = Math.cos(rad)*R;
    const py  = Math.sin(rad)*R;

    for(let i=1; i<=7; i++){
      const ta = this.angle - this.direction*i*5.5;
      const tr = d2r(ta - 90);
      ctx.beginPath();
      ctx.arc(Math.cos(tr)*R, Math.sin(tr)*R, Math.max(0.5, 3.5-i*0.4), 0, Math.PI*2);
      ctx.fillStyle = stateRgba(this.currentState, 0.055*(8-i));
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(px, py, 13, 0, Math.PI*2);
    ctx.strokeStyle = stateRgba(this.currentState, 0.2);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px, py, 9, 0, Math.PI*2);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = stateRgba(this.currentState, 1);
    ctx.shadowBlur  = 20;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI*2);
    ctx.fillStyle = stateRgba(this.currentState, 1);
    ctx.fill();
  }

  drawParticles(ctx){
    this.particles.forEach(function(p){
      const a = p.life/p.maxLife;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r*a, 0, Math.PI*2);
      ctx.fillStyle  = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 5;
      ctx.fill();
      ctx.restore();
    });
  }

  switchState(){
    // Pick the next state from the level-gated weighted pool.
    // If the pool only has one state (low levels), nothing to switch to.
    const pool = this.getStatePool().filter(p => p[0] !== this.currentState);
    if(pool.length === 0) return;

    let total = 0;
    for(let i=0; i<pool.length; i++) total += pool[i][1];
    let r = Math.random() * total;
    let next = pool[0][0];
    for(let i=0; i<pool.length; i++){
      r -= pool[i][1];
      if(r <= 0){ next = pool[i][0]; break; }
    }

    const flash = document.getElementById('state-flash');
    flash.style.background = stateRgba(next, 1);
    flash.classList.remove('flash');
    void flash.offsetWidth;
    flash.classList.add('flash');

    const popup = document.getElementById('state-name-popup');
    popup.textContent = next;
    popup.style.color = stateRgba(next, 1);
    popup.classList.remove('show');
    void popup.offsetWidth;
    popup.classList.add('show');

    const tint = this._tint;
    if(next === 'REVERSE'){
      tint.style.background = '#ff0044';
      tint.style.opacity = '0.06';
    } else {
      tint.style.opacity = '0';
    }

    if(next === 'BURST'){
      this._burstOvl.classList.add('active');
    } else {
      this._burstOvl.classList.remove('active');
    }

    this.currentState = next;
    this.burstClock   = 0;
    if(next !== 'BURST') this.burstSurvived = false;

    this._indicator.textContent       = next;
    this._indicator.style.color       = stateRgba(next, 1);
    this._indicator.style.borderColor = stateRgba(next, 0.35);
    this._indicator.style.background  = 'rgba(0,0,0,0.5)';

    if(next === 'SHRINK') this.arcSize = this.arcSizeTarget;
    if(next === 'DECOY')  this.decoyArcStart = (this.arcStart + 90 + Math.random()*80) % 360;
    if(next === 'BURST')  this.spawnShockwave();
    if(next === 'DECOY' && Math.random() < 0.55) this.triggerScanline();
  }

  triggerScanline(){
    const sl = document.getElementById('scanline');
    sl.classList.remove('scanning');
    void sl.offsetWidth;
    sl.classList.add('scanning');
  }

  showFeedback(type, dist){
    const el = document.getElementById('feedback-text');
    if(type === 'PERFECT'){
      el.textContent = 'PERFECT!';
    } else if(type === 'CLOSE'){
      const deg = Math.max(1, Math.round(dist));
      el.textContent = 'SO CLOSE  +' + deg + '°';
    } else {
      el.textContent = 'MISS';
    }
    el.className = '';
    void el.offsetWidth;
    el.className = type === 'PERFECT' ? 'show-perfect'
                 : type === 'CLOSE'   ? 'show-close'
                 :                       'show-miss';
  }

  shakeScreen(){
    const gs = document.getElementById('game-screen');
    gs.classList.remove('screen-shake');
    void gs.offsetWidth;
    gs.classList.add('screen-shake');
    setTimeout(function(){ gs.classList.remove('screen-shake'); }, 320);
  }

  showAwakened(){
    const el = document.getElementById('awakened-banner');
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  showLevelUp(){
    const el = document.getElementById('level-up-popup');
    el.textContent = '⬆ LEVEL '+PD.level;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  showMissionComplete(){
    const el   = document.getElementById('mission-popup');
    document.getElementById('mp-body').textContent = dailyMission.desc;
    document.getElementById('mp-xp').textContent   = '+'+dailyMission.xpReward+' XP';
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    const leveled = addXP(dailyMission.xpReward);
    this.sessionXp += dailyMission.xpReward;
    if(leveled) setTimeout(() => this.showLevelUp(), 600);
  }

  updateHUD(){
    document.getElementById('hud-score').textContent  = this.score.toLocaleString();
    document.getElementById('hud-streak').textContent = this.streak;
    this._multLabel.textContent = this.awakeMode ? '×2 AWAKENED' : (this.streak>=3 ? '×'+(1+Math.floor(this.streak/3)*0.5)+' MULTI' : '');

    // Best-score chase: light up the pill when current score passes prior best
    if(this.startingBest > 0){
      const bc = document.getElementById('hud-best-chase');
      if(this.score > this.startingBest){
        if(!bc.classList.contains('beaten')){
          bc.classList.add('beaten');
          document.getElementById('hud-best-chase-value').textContent = 'BEATEN!';
        }
      }
    }
  }

  showNewBest(){
    const el = document.getElementById('new-best-banner');
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  renderLives(){
    const wrap = this._livesWrap;
    wrap.innerHTML = '';
    for(let i=0; i<MAX_MISSES; i++){
      const d = document.createElement('div');
      d.className = 'life-dot' + (i < this.missed ? ' lost' : '');
      wrap.appendChild(d);
    }
  }

  spawnPerfectParticles(){
    for(let i=0; i<16; i++){
      const ang = Math.random()*Math.PI*2;
      const spd = 55 + Math.random()*90;
      this.particles.push({
        x: this.cx, y: this.cy,
        vx: Math.cos(ang)*spd, vy: Math.sin(ang)*spd - 35,
        color: i%3===0 ? this.aura.arc : this.aura.color,
        r: 2.5 + Math.random()*3, life: 0.55+Math.random()*0.3, maxLife: 0.85,
      });
    }
  }

  spawnAmbientParticle(){
    const ang = Math.random()*Math.PI*2;
    const r   = this.R*(0.5+Math.random()*0.45);
    this.particles.push({
      x: this.cx + Math.cos(ang)*r,
      y: this.cy + Math.sin(ang)*r,
      vx: (Math.random()-0.5)*28, vy: -18-Math.random()*28,
      color: '#ffd700',
      r: 1.5+Math.random()*2, life: 0.75+Math.random()*0.4, maxLife: 1.15,
    });
  }

  spawnShockwave(){
    // Push a shockwave object; it's advanced + drawn inside the main loop
    // so we never start a competing requestAnimationFrame.
    this.shockwaves.push({ radius: 0, maxR: this.R + 50 });
  }
}

// ═══════════════════════════════════════════════════
//  SHARE
// ═══════════════════════════════════════════════════
function shareScore(){
  const score = document.getElementById('go-score').textContent;
  const name  = localStorage.getItem('player_name') || 'Player';
  const text  = name+' scored '+score+' in Aura Circle! Can you beat me? 🎯';
  if(navigator.share){
    navigator.share({ title:'Aura Circle', text: text, url: location.href }).catch(function(){});
  } else {
    navigator.clipboard.writeText(text)
      .then(function(){ flashShareBtn('Copied!'); })
      .catch(function(){ alert(text); });
  }
}

function flashShareBtn(msg){
  const btn = document.querySelector('.btn-share');
  const orig = btn.textContent;
  btn.textContent = msg;
  setTimeout(function(){ btn.textContent = orig; }, 1800);
}

// ═══════════════════════════════════════════════════
//  UTILS
// ═══════════════════════════════════════════════════
function d2r(d){ return d*Math.PI/180; }
function norm360(a){ return ((a%360)+360)%360; }
function rb(a,b){ return a+Math.random()*(b-a); }

// ═══════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════
applyAuraCSS(PD.selectedAura);
refreshHome();

// ═══════════════════════════════════════════════════
//  PWA SERVICE WORKER REGISTRATION
// ═══════════════════════════════════════════════════
if('serviceWorker' in navigator){
  window.addEventListener('load', function(){
    navigator.serviceWorker.register('/service-worker.js')
      .catch(function(err){ console.warn('SW registration failed:', err); });
  });
}
