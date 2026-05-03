'use strict';
window.addEventListener('error', function(){});
window.addEventListener('unhandledrejection', function(){});

// ═══════════════════════════════════════════════════
//  VERSION
// ═══════════════════════════════════════════════════
const APP_VERSION = '1.2.2';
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
let PLAYER_NAME_PENDING = false;

function confirmPlayerName(){
  try {
    const input = document.getElementById('name-input');
    let name = (input ? input.value : '').trim().slice(0, 12);
    if(!name) name = 'Player';
    if(PLAYER_NAME_PENDING) return;
    PLAYER_NAME_PENDING = true;
    fetchGlobalLeaderboard().then(function(list){
      const exists = Array.isArray(list) && list.some(function(entry){
        return String(entry && entry.name || '').trim().toLowerCase() === name.toLowerCase();
      });
      const finalName = exists ? (name + '_' + Math.floor(Math.random() * 90 + 10)) : name;
      localStorage.setItem('player_name', finalName);
      PLAYER_NAME = finalName;
      const modal = document.getElementById('name-modal');
      if(modal) modal.style.display = 'none';
      registerPlayer(finalName);
      refreshHome();
    }).catch(function(){
      localStorage.setItem('player_name', name);
      PLAYER_NAME = name;
      const modal = document.getElementById('name-modal');
      if(modal) modal.style.display = 'none';
      registerPlayer(name);
      refreshHome();
    }).finally(function(){
      PLAYER_NAME_PENDING = false;
    });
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

function submitScore(score){
  PD.scores.push(score);
  PD.scores.sort(function(a,b){ return b-a; });
  PD.scores = PD.scores.slice(0,5);
  if(score > PD.bestScore) PD.bestScore = score;
  savePD();
}
function getScores(){ return PD.scores.slice(); }

// ═══════════════════════════════════════════════════
//  SUPABASE / BACKEND HELPERS
// ═══════════════════════════════════════════════════
const NATIVE_API_BASE = (function(){
  try {
    return (window.Capacitor && window.Capacitor.isNativePlatform()) ? '' : '';
  } catch(_){ return ''; }
})();

function getPlayerId(){ return load('playerId', null); }
function setPlayerId(id){ if(id) save('playerId', id); }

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

function submitGlobalScore(score){
  if(score <= 0) return;
  try {
    fetch(NATIVE_API_BASE + '/api/leaderboard', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ name: PLAYER_NAME, score: score, player_id: getPlayerId() }),
    })
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(data){ if(data && data.player_id) setPlayerId(data.player_id); })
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
      { id:'burst',    title:'Survive a BURST state', metric:'burst',    target:1,  xp:30 },
      { id:'perfects', title:'Land 10 PERFECT hits',  metric:'perfects', target:10, xp:50 },
      { id:'streak',   title:'Reach a 5-hit streak',  metric:'streak',   target:5,  xp:40 },
      { id:'decoy',    title:'Hit a DECOY once',       metric:'decoy',    target:1,  xp:45 },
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
    dailyMission.progress += (amount === undefined ? 1 : amount);
    if(dailyMission.progress >= dailyMission.target){
      dailyMission.progress = dailyMission.target;
      dailyMission.done = true;
      saveMission();
      return true;
    }
    saveMission();
    return false;
  } catch(_) { return false; }
}

function renderMissionCard(){
  try {
    const m = dailyMission;
    if(!m) return;
    const pct = Math.min(100, (m.progress / m.target) * 100);
    const descEl = document.getElementById('mission-desc');
    const rewardEl = document.getElementById('mission-reward-label');
    const barEl = document.getElementById('mission-bar');
    const progEl = document.getElementById('mission-progress-label');
    const doneEl = document.getElementById('mission-done-label');
    if(descEl) descEl.textContent = m.title || m.desc || '';
    if(rewardEl) rewardEl.textContent = '+'+(m.xp || m.xpReward || 0)+' XP';
    if(barEl) { barEl.style.width = pct+'%'; barEl.style.background = m.done ? '#00ff88' : ''; }
    if(progEl) progEl.style.display = m.done ? 'none' : 'block';
    if(progEl) progEl.textContent = m.progress+' / '+m.target;
    if(doneEl) doneEl.style.display = m.done ? 'block' : 'none';
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  CSS / AURA
// ═══════════════════════════════════════════════════
function applyAuraCSS(id){
  try {
    const aura = AURAS_DEF.find(function(a){ return a.id===id; }) || AURAS_DEF[0];
    document.documentElement.style.setProperty('--accent', aura.color);
    document.documentElement.style.setProperty('--glow', aura.glow);
  } catch(_) {}
}

// ═══════════════════════════════════════════════════
//  SCREEN / NAV
// ═══════════════════════════════════════════════════
let _prevScreen = 'home-screen';

function showScreen(id){
  try {
    document.querySelectorAll('.screen').forEach(function(s){ s.classList.remove('active'); });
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

    const setEl = function(id, val){ const el = document.getElementById(id); if(el) el.textContent = val; };
    setEl('home-player-name', localStorage.getItem('player_name') || 'Player');
    const rankEl = document.getElementById('home-rank');
    if(rankEl){ rankEl.textContent = rank; rankEl.style.color = aura.color; rankEl.style.textShadow = '0 0 20px '+aura.glow; }
    setEl('home-level', 'LEVEL '+PD.level);
    const needed = xpForLevel(PD.level);
    setEl('home-xp-label', 'XP '+PD.xp+' / '+needed);
    const xpBar = document.getElementById('home-xp-bar');
    if(xpBar){ xpBar.style.width = (PD.xp/needed*100)+'%'; xpBar.style.background = 'linear-gradient(90deg,'+aura.color+',#7c3aed)'; }
    setEl('home-aura-label', aura.name.toUpperCase());
    const orb = document.getElementById('home-aura-preview');
    if(orb){ orb.style.borderColor = aura.color; orb.style.color = aura.color; orb.style.boxShadow = '0 0 18px '+aura.glow; }
    setEl('home-best-score', PD.bestScore);
    const rrEl = document.getElementById('home-rank-right');
    if(rrEl){ rrEl.textContent = rank; rrEl.style.color = aura.color; }

    // Leaderboard — non-blocking
    lbRows.innerHTML = '<div class="lb-empty">Loading global scores...</div>';
    fetchGlobalLeaderboard().then(function(globalLB){
      const list    = (globalLB && globalLB.length) ? globalLB : getLocalLeaderboardFallback();
      const isLocal = !(globalLB && globalLB.length);
      if(!list.length){ lbRows.innerHTML = '<div class="lb-empty">No scores yet — be the first!</div>'; return; }
      const medals = ['gold','silver','bronze'];
      lbRows.innerHTML = (isLocal ? '<div class="lb-offline-note">Showing local scores</div>' : '')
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
      if(!list.length){ lbRows.innerHTML = '<div class="lb-empty">No scores yet — be the first!</div>'; return; }
      const medals = ['gold','silver','bronze'];
      lbRows.innerHTML = '<div class="lb-offline-note">Showing local scores</div>'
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
        + '<div class="aura-info"><div class="aura-name">'+a.name+'</div><div class="aura-req">Requires level '+a.req+'</div></div>'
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
  } catch(e) { console.warn('startGame error:', e); }
}

// ═══════════════════════════════════════════════════
//  GAME ENGINE
// ═══════════════════════════════════════════════════
class AuraGame {
  constructor(){
    this.canvas  = document.getElementById('game-canvas');
    this.ctx     = this.canvas.getContext('2d');
    this.raf     = null;
    this.running = false;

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
    this.stateInterval = rb(12000, 20000);
    this.burstClock    = 0;
    this.lastTime      = null;

    this.glitchX       = 0;
    this.glitchY       = 0;
    this.decoyArcStart = 180;

    this.burstSurvived = false;
    this.decoyScored   = false;

    this.particles = [];
    this.partTimer = 0;

    this.slowMoTimer  = 0;
    this.slowMoFactor = 1;

    this.startingBest = PD.bestScore;
    this.newBestFired = false;

    this.aura    = AURAS_DEF.find(function(a){ return a.id===PD.selectedAura; }) || AURAS_DEF[0];
    this.breathT = 0;
    this.held    = false;

    this._activePointerId = null;

    this._tint      = document.getElementById('state-tint');
    this._burstOvl  = document.getElementById('burst-overlay');
    this._indicator = document.getElementById('state-indicator');
    this._livesWrap = document.getElementById('lives-wrap');
    this._holdRing  = document.getElementById('hold-ring');
    this._multLabel = document.getElementById('hud-mult');

    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this.resize();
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
    window.removeEventListener('resize', this._resize);
    if(this._tint) this._tint.style.opacity = '0';
    if(this._burstOvl) this._burstOvl.classList.remove('active');
    const gs = document.getElementById('game-screen');
    if(gs) gs.classList.remove('awakened-mode');
  }

  bindInput(){
    this._pDown = e => {
      if(this._activePointerId !== null) return;
      this._activePointerId = e.pointerId;
      this.held = true;
      if(this._holdRing) this._holdRing.classList.add('visible');
      e.preventDefault();
    };
    this._pUp = e => {
      if(e.pointerId !== this._activePointerId) return;
      this._activePointerId = null;
      this.held = false;
      if(this._holdRing) this._holdRing.classList.remove('visible');
      this.checkHit();
    };
    this._pCancel = e => {
      if(e.pointerId !== this._activePointerId) return;
      this._activePointerId = null;
      this.held = false;
      if(this._holdRing) this._holdRing.classList.remove('visible');
    };
    window.addEventListener('pointerdown', this._pDown, {passive:false});
    window.addEventListener('pointerup',   this._pUp,   {passive:false});
    window.addEventListener('pointercancel', this._pCancel, {passive:false});
  }

  unbindInput(){
    if(this._pDown) window.removeEventListener('pointerdown', this._pDown);
    if(this._pUp)   window.removeEventListener('pointerup',   this._pUp);
    if(this._pCancel) window.removeEventListener('pointercancel', this._pCancel);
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

  newArc(){
    this.arcStart      = Math.random() * 360;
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
      const dEnd   = Math.min(Math.abs(a-e), 360-Math.abs(a-e));
      const dist   = Math.min(dStart, dEnd);
      this.onMiss(dist);
    }
  }

  onPerfect(){
    this.streak++;
    this.perfects++;
    if(this.streak > this.bestStreak) this.bestStreak = this.streak;

    const mult    = this.awakeMode ? 2 : 1;
    const streakB = Math.floor(this.streak/3);
    const pts     = (10 + streakB*5) * mult;
    const xpGain  = (2 + streakB) * mult;

    this.score     += pts;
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
      if(dailyMission && dailyMission.id === 'streak' && this.streak >= dailyMission.target && !dailyMission.done){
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
      const gs = document.getElementById('game-screen');
      if(gs) gs.classList.add('awakened-mode');
    }
  }

  onMiss(dist){
    this.missed++;
    this.streak    = 0;
    this.awakeMode = false;
    const gs = document.getElementById('game-screen');
    if(gs) gs.classList.remove('awakened-mode');

    const isClose = typeof dist === 'number' && dist <= 15;
    this.updateHUD();
    this.renderLives();

    if(isClose){
      this.showFeedback('CLOSE');
      const t = 1 - (dist / 15);
      this.slowMoTimer  = 0.2 + t * 0.1;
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
    if(this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.unbindInput();
    const gs = document.getElementById('game-screen');
    if(gs) gs.classList.remove('awakened-mode');
    if(this._tint) this._tint.style.opacity = '0';
    if(this._burstOvl) this._burstOvl.classList.remove('active');

    const isNewBest = this.score > 0 && this.score >= PD.bestScore;
    submitScore(this.score);
    submitGlobalScore(this.score);

    const setEl = function(id, val){ const el = document.getElementById(id); if(el) el.textContent = val; };
    setEl('go-score',    this.score.toLocaleString());
    setEl('go-streak',   this.bestStreak);
    setEl('go-perfects', this.perfects);
    setEl('go-level',    PD.level);
    setEl('go-xp',       '+'+this.sessionXp+' XP earned');
    setEl('go-best',     'Best: '+PD.bestScore.toLocaleString());

    const nb = document.getElementById('go-new-best');
    if(nb) nb.style.display = isNewBest ? 'inline-block' : 'none';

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
      if(this.slowMoTimer <= 0){ this.slowMoTimer = 0; this.slowMoFactor = 1; }
    }

    this.stateTimer += dt;
    if(this.stateTimer >= this.stateInterval){
      this.stateTimer    = 0;
      this.stateInterval = rb(10000, 18000);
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
      p.x    += p.vx * dtS;
      p.y    += p.vy * dtS;
      p.vy   += 50 * dtS;
      return p.life > 0;
    });
  }

  draw(){
    const {ctx, cx, cy, R, sz} = this;
    ctx.clearRect(0, 0, sz, sz);

    ctx.save();
    ctx.translate(cx + this.glitchX, cy + this.glitchY);

    // Breathing glow ring
    const breath = 0.5 + 0.5*Math.sin(this.breathT * 1.1);
    const glowR  = R + 4 + breath*9;
    const grad   = ctx.createRadialGradient(0,0, R-6, 0,0, glowR+22);
    grad.addColorStop(0, stateRgba(this.currentState, 0.35 + breath*0.1));
    grad.addColorStop(1, 'transparent');
    ctx.beginPath();
    ctx.arc(0,0, glowR+22, 0, Math.PI*2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Outer ring
    ctx.beginPath();
    ctx.arc(0,0, R, 0, Math.PI*2);
    ctx.strokeStyle = stateRgba(this.currentState, 0.28 + breath*0.14);
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner ring
    ctx.beginPath();
    ctx.arc(0,0, R-14, 0, Math.PI*2);
    ctx.strokeStyle = stateRgba(this.currentState, 0.08);
    ctx.lineWidth = 1;
    ctx.stroke();

    // Tick marks
    for(let t=0; t<12; t++){
      const tr    = (t*30 - 90) * Math.PI/180;
      const inner = R - 10;
      const outer = R + (t%3===0 ? 6 : 3);
      ctx.beginPath();
      ctx.moveTo(Math.cos(tr)*inner, Math.sin(tr)*inner);
      ctx.lineTo(Math.cos(tr)*outer, Math.sin(tr)*outer);
      ctx.strokeStyle = stateRgba(this.currentState, t%3===0 ? 0.25 : 0.1);
      ctx.lineWidth   = t%3===0 ? 1.5 : 1;
      ctx.stroke();
    }

    // Target arc
    this.drawArc(ctx, R);

    // Decoy arc
    if(this.currentState === 'DECOY'){
      const flicker = 0.18 + 0.12*Math.sin(Date.now()/140);
      ctx.globalAlpha = flicker;
      this.drawDecoyArc(ctx, R);
      ctx.globalAlpha = 1;
    }

    // Pointer
    this.drawPointer(ctx, R);

    // Centre dot
    ctx.beginPath();
    ctx.arc(0,0, 4, 0, Math.PI*2);
    ctx.fillStyle  = stateRgba(this.currentState, 0.45);
    ctx.shadowColor = stateRgba(this.currentState, 1);
    ctx.shadowBlur  = 8;
    ctx.fill();
    ctx.shadowBlur  = 0;

    ctx.restore();

    this.drawParticles(ctx);
  }

  drawArc(ctx, R){
    const s  = d2r(this.arcStart - 90);
    const e  = d2r(this.arcStart + this.arcSize - 90);
    const ac = this.aura.arc;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0,0, R, s, e);
    ctx.strokeStyle = ac;
    ctx.lineWidth   = 14;
    ctx.lineCap     = 'round';
    ctx.shadowColor = ac;
    ctx.shadowBlur  = 22;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0,0, R, s, e);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth   = 3;
    ctx.shadowBlur  = 6;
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

    // Trail
    for(let i=1; i<=7; i++){
      const ta = this.angle - this.direction*i*5.5;
      const tr = d2r(ta - 90);
      ctx.beginPath();
      ctx.arc(Math.cos(tr)*R, Math.sin(tr)*R, Math.max(0.5, 3.5-i*0.4), 0, Math.PI*2);
      ctx.fillStyle = stateRgba(this.currentState, 0.055*(8-i));
      ctx.fill();
    }

    // Outer ring
    ctx.beginPath();
    ctx.arc(px, py, 13, 0, Math.PI*2);
    ctx.strokeStyle = stateRgba(this.currentState, 0.2);
    ctx.lineWidth   = 2;
    ctx.stroke();

    // White dot
    ctx.beginPath();
    ctx.arc(px, py, 9, 0, Math.PI*2);
    ctx.fillStyle  = '#fff';
    ctx.shadowColor = stateRgba(this.currentState, 1);
    ctx.shadowBlur  = 20;
    ctx.fill();
    ctx.shadowBlur  = 0;

    // Colour core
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
      ctx.fillStyle   = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur  = 5;
      ctx.fill();
      ctx.restore();
    });
  }

  switchState(){
    const pool = this.getStatePool();
    const total = pool.reduce(function(s,e){ return s+e[1]; }, 0);
    let r = Math.random()*total;
    let next = 'NORMAL';
    for(const [st, wt] of pool){ r -= wt; if(r <= 0){ next = st; break; } }
    if(next === this.currentState){
      next = pool[0][0] === this.currentState ? (pool[1]||pool[0])[0] : pool[0][0];
    }

    const flash = document.getElementById('state-flash');
    if(flash){ flash.style.background = stateRgba(next, 1); flash.classList.remove('flash'); void flash.offsetWidth; flash.classList.add('flash'); }

    const popup = document.getElementById('state-name-popup');
    if(popup){ popup.textContent = next; popup.style.color = stateRgba(next, 1); popup.classList.remove('show'); void popup.offsetWidth; popup.classList.add('show'); }

    if(this._tint){
      if(next === 'REVERSE'){ this._tint.style.background = '#ff0044'; this._tint.style.opacity = '0.06'; }
      else { this._tint.style.opacity = '0'; }
    }

    if(this._burstOvl){
      if(next === 'BURST') this._burstOvl.classList.add('active');
      else this._burstOvl.classList.remove('active');
    }

    this.currentState = next;
    this.burstClock   = 0;
    if(next !== 'BURST') this.burstSurvived = false;

    if(this._indicator){
      this._indicator.textContent       = next;
      this._indicator.style.color       = stateRgba(next, 1);
      this._indicator.style.borderColor = stateRgba(next, 0.35);
    }

    if(next === 'SHRINK') this.arcSize = this.arcSizeTarget;
    if(next === 'DECOY')  this.decoyArcStart = (this.arcStart + 90 + Math.random()*80) % 360;
    if(next === 'BURST')  this.spawnShockwave();
    if(next === 'DECOY' && Math.random() < 0.55) this.triggerScanline();
  }

  triggerScanline(){
    const sl = document.getElementById('scanline');
    if(!sl) return;
    sl.classList.remove('scanning');
    void sl.offsetWidth;
    sl.classList.add('scanning');
  }

  showFeedback(type){
    const el = document.getElementById('feedback-text');
    if(!el) return;
    el.textContent = type === 'PERFECT' ? 'PERFECT!' : (type === 'CLOSE' ? 'CLOSE!' : 'MISS');
    el.className   = '';
    void el.offsetWidth;
    el.className   = type === 'PERFECT' ? 'show-perfect' : (type === 'CLOSE' ? 'show-close' : 'show-miss');
  }

  shakeScreen(){
    const gs = document.getElementById('game-screen');
    if(!gs) return;
    gs.classList.remove('screen-shake');
    void gs.offsetWidth;
    gs.classList.add('screen-shake');
    setTimeout(function(){ if(gs) gs.classList.remove('screen-shake'); }, 320);
  }

  showAwakened(){
    const el = document.getElementById('awakened-banner');
    if(!el) return;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  showLevelUp(){
    const el = document.getElementById('level-up-popup');
    if(!el) return;
    el.textContent = '⬆ LEVEL '+PD.level;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  showNewBest(){
    const el = document.getElementById('new-best-banner');
    if(!el) return;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  showMissionComplete(){
    try {
      const el  = document.getElementById('mission-popup');
      const mb  = document.getElementById('mp-body');
      const mxp = document.getElementById('mp-xp');
      if(!el) return;
      if(mb)  mb.textContent  = dailyMission ? (dailyMission.title || dailyMission.desc || '') : '';
      if(mxp) mxp.textContent = '+'+(dailyMission ? (dailyMission.xp || dailyMission.xpReward || 0) : 0)+' XP';
      el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
      const reward = dailyMission ? (dailyMission.xp || dailyMission.xpReward || 0) : 0;
      if(reward > 0){
        const leveled = addXP(reward);
        this.sessionXp += reward;
        if(leveled) setTimeout(() => this.showLevelUp(), 600);
      }
    } catch(_) {}
  }

  initBestChase(){
    const wrap = document.getElementById('hud-best-chase');
    const val  = document.getElementById('hud-best-chase-value');
    if(!wrap) return;
    if(PD.bestScore > 0){
      wrap.style.display = 'flex';
      if(val) val.textContent = PD.bestScore.toLocaleString();
    } else {
      wrap.style.display = 'none';
    }
  }

  updateHUD(){
    const setEl = function(id, v){ const el = document.getElementById(id); if(el) el.textContent = v; };
    setEl('hud-score',  this.score.toLocaleString());
    setEl('hud-streak', this.streak);
    if(this._multLabel){
      this._multLabel.textContent = this.awakeMode
        ? '×2 AWAKENED'
        : (this.streak >= 3 ? '×'+(1+Math.floor(this.streak/3)*0.5)+' MULTI' : '');
    }
  }

  renderLives(){
    const wrap = this._livesWrap;
    if(!wrap) return;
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
    const ctx = this.ctx;
    const cx  = this.cx;
    const cy  = this.cy;
    const maxR = this.R + 50;
    let radius = 0;
    const step = () => {
      radius += 9;
      if(radius > maxR) return;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.beginPath();
      ctx.arc(0,0, radius, 0, Math.PI*2);
      ctx.strokeStyle = 'rgba(255,165,0,'+(0.65*(1-radius/maxR))+')';
      ctx.lineWidth   = 3;
      ctx.stroke();
      ctx.restore();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// ═══════════════════════════════════════════════════
//  SHARE
// ═══════════════════════════════════════════════════
function shareScore(){
  try {
    const scoreEl = document.getElementById('go-score');
    const score   = scoreEl ? scoreEl.textContent : '0';
    const name    = localStorage.getItem('player_name') || 'Player';
    const text    = name+' scored '+score+' in Aura Control! Can you beat me? 🎯';
    if(navigator.share){
      navigator.share({ title:'Aura Control', text: text, url: location.href }).catch(function(){});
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

// ═══════════════════════════════════════════════════
//  UTILS
// ═══════════════════════════════════════════════════
function d2r(d){ return d*Math.PI/180; }
function norm360(a){ return ((a%360)+360)%360; }
function rb(a,b){ return a+Math.random()*(b-a); }

// ═══════════════════════════════════════════════════
//  INIT — after DOM ready
// ═══════════════════════════════════════════════════
function initApp(){
  try {
    document.body.classList.remove('game-active');
    applyAuraCSS(PD.selectedAura);

    const modal = document.getElementById('name-modal');
    if(modal && !PLAYER_NAME){
      modal.style.display = 'flex';
      setTimeout(function(){ const i = document.getElementById('name-input'); if(i) i.focus(); }, 50);
    } else if(PLAYER_NAME){
      registerPlayer(PLAYER_NAME);
    }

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
    navigator.serviceWorker.register('/service-worker.js').catch(function(){});
  });
}
