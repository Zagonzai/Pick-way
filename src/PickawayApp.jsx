import { useState, useEffect, useRef, useCallback } from "react";

// ─── DESIGN TOKENS (from mockups) ───────────────────────────────────────────
const T = {
  bg:     "#080d18",
  card:   "#0c1420",
  card2:  "#0a1220",
  line:   "#152030",
  teal:   "#00e5d0",
  orange: "#e05a3a",
  gold:   "#e3b341",
  white:  "#ffffff",
  muted:  "#3a5060",
  sub:    "#9fb3c8",
  dim:    "#5d7285",
  glow:   "0 0 14px #00e5d060",
};
const MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace";
const FONT = "'Inter','SF Pro Display',system-ui,sans-serif";

const TIMEFRAMES = [
  { id:"1m", label:"1 MIN", candleDuration:20, contextViews:["30s"], windows:[{seconds:10,label:"10s",difficulty:"Hard"},{seconds:15,label:"15s",difficulty:"Easy"}] },
  { id:"2m", label:"2 MIN", candleDuration:35, contextViews:["30s","1m"], windows:[{seconds:15,label:"15s",difficulty:"Hard"},{seconds:30,label:"30s",difficulty:"Easy"}] },
  { id:"3m", label:"3 MIN", candleDuration:50, contextViews:["30s","1m","2m"], windows:[{seconds:30,label:"30s",difficulty:"Hard"},{seconds:45,label:"45s",difficulty:"Easy"}] },
  { id:"5m", label:"5 MIN", candleDuration:65, contextViews:["30s","1m","2m","3m"], windows:[{seconds:35,label:"35s",difficulty:"Hard"},{seconds:60,label:"60s",difficulty:"Easy"}] },
];
const CANDLE_COUNTS = [3,5,7,9,15];
const RISK_OPTIONS  = [5,10,15,20,25,30];
const RR_OPTIONS    = [{label:"1:1",multiplier:1},{label:"1:2",multiplier:2},{label:"1:4",multiplier:4},{label:"1:6",multiplier:6}];

// ─── BATTLE MODES ───────────────────────────────────────────────────────────
// ghost   — vs. computer, pure practice. Nothing carries over between matches.
// reward  — vs. a matched opponent. Points earned persist into a lifetime
//           Reward Balance and count toward profile stats.
// cash    — real-money 1v1. Not live yet — shown as "Coming Soon" on Home.
const MODES = {
  ghost:  { id:"ghost",  label:"Ghost Battle",  sub:"Practice", short:"GHOST",  accent:"#7aa0c4", desc:"Practice against the computer. No stakes, no pressure — just reps." },
  reward: { id:"reward", label:"Reward Battle", sub:"Live",     short:"REWARD", accent:T.teal,    desc:"Play real matches, build your bankroll and points. Counts toward your profile." },
  cash:   { id:"cash",   label:"Cash Battle",   sub:"1 vs. 1",  short:"CASH",   accent:T.gold,    desc:"Real-money 1v1 matches. Launching soon." },
};

// ─── POINTS SYSTEM — TWO INDEPENDENT AXES ──────────────────────────────────
// Axis 1 (Commitment Order, max 1.0 pt): rewards being correct AND reacting
// before your opponent. Reacting first + correct = 1.0. Reacting second + correct
// = 0.5 (you had the passive advantage of your opponent already having committed,
// even though you can never see whether they did). Wrong = 0 regardless of order.
// Axis 2 (Speed Tier, max 1.0 pt): tiered by % of window used, ONLY awarded if
// you were correct. These two axes are fully independent and both apply whenever
// you answer correctly — max combined is 2.0 pts per round.
function calcSpeedPoints(secondsUsed, windowSecs) {
  const pctUsed = secondsUsed / windowSecs;
  if (pctUsed <= 0.20) return 1.0;
  if (pctUsed <= 0.40) return 0.75;
  if (pctUsed <= 0.60) return 0.5;
  if (pctUsed <= 0.80) return 0.25;
  return 0.1; // 80-100% of window used, still made it in before timeout
}
// reactedFirst: true if THIS player used fewer seconds than their opponent (reacted earlier in real time)
function calcOrderPoints(isCorrect, reactedFirst) {
  if (!isCorrect) return 0;
  return reactedFirst ? 1.0 : 0.5;
}
function calcRoundPoints(isCorrect, secondsUsed, windowSecs, missed, reactedFirst) {
  if (missed || !isCorrect) return 0;
  return calcOrderPoints(isCorrect, reactedFirst) + calcSpeedPoints(secondsUsed, windowSecs);
}
const INSTRUMENTS   = ["ES","NQ","YM","RTY"];
const BASE_PRICES   = {ES:5280,NQ:18420,YM:39800,RTY:2080};
const VOLATILITY    = {ES:8,NQ:25,YM:60,RTY:6};

// ─── PRICE ACTION PLAYBACK ──────────────────────────────────────────────────
// Between every reaction candle the market keeps breathing: CONTEXT_CANDLES_BETWEEN
// context candles animate open→close so the player reads real price action flowing
// into each decision point. The same block also plays as a lead-in before round 1.
//
// Playback pace is derived from candleDuration, so it always feels proportional to
// the timeframe the player chose in the lobby — a 1 MIN match moves quickly, a
// 5 MIN match is slow and deliberate. The final two candles of each block slow
// down as the reaction candle approaches, then a flat breath pause before it opens.
//
// This time is ADDITIVE: the lobby's Match Duration card still promises
// candleDuration × reaction candles, which remains the reaction time only.
const CONTEXT_CANDLES_BETWEEN = 5;
const BREATH_PAUSE_MS = 500; // flat, regardless of timeframe

// candlesUntilReaction counts the current candle itself: 1 = the last one before
// the reaction candle, 2 = second to last, 3+ = normal cruising speed.
function contextCandleMs(candleDurationSecs, candlesUntilReaction) {
  if (candlesUntilReaction <= 1) return candleDurationSecs * 0.75 * 1000; // approach, 1 out
  if (candlesUntilReaction === 2) return (candleDurationSecs / 2) * 1000;  // approach, 2 out
  return (candleDurationSecs / 4) * 1000;                                  // cruising
}

function formatDuration(s) {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s/60), r = Math.round(s%60);
  return r > 0 ? `${m}m ${r}s` : `${m}m`;
}
function formatDurationClock(s) {
  const m = Math.floor(s/60), r = Math.round(s%60);
  return `${m}m ${r}s`;
}
function difficultyColor(d) { return d === "Hard" ? T.orange : T.teal; }
function barsFor(tf) { return {"30s":1,"1m":2,"2m":4,"3m":6,"5m":10}[tf]||1; }

function genCandle(prev, inst) {
  const vol = VOLATILITY[inst]||10;
  const open = prev+(Math.random()-0.5)*vol*0.2;
  const move = (Math.random()-0.47)*vol*1.2;
  const close = open+move;
  return {open:+open.toFixed(2),high:+(Math.max(open,close)+Math.random()*vol*0.5).toFixed(2),low:+(Math.min(open,close)-Math.random()*vol*0.5).toFixed(2),close:+close.toFixed(2),green:close>=open};
}
function genSession30s(inst, n=500) {
  let p = BASE_PRICES[inst]||5000;
  return Array.from({length:n}, () => { const c=genCandle(p,inst); p=c.close; return c; });
}
function aggregate(bars30s, tf) {
  const size = barsFor(tf), out = [];
  for (let i=0; i<bars30s.length; i+=size) {
    const g = bars30s.slice(i,i+size);
    if (!g.length) continue;
    out.push({open:g[0].open,high:Math.max(...g.map(c=>c.high)),low:Math.min(...g.map(c=>c.low)),close:g[g.length-1].close,green:g[g.length-1].close>=g[0].open});
  }
  return out;
}
function aiReact(candles, windowSecs) {
  const bull = candles.slice(-3).filter(c=>c.green).length;
  const green = bull>=2 ? Math.random()<0.65 : Math.random()>0.65;
  return {direction:green?"green":"red",rrIdx:Math.floor(Math.random()*4),risk:RISK_OPTIONS[Math.floor(Math.random()*RISK_OPTIONS.length)],reactionSecs:+(1+Math.random()*windowSecs*0.8).toFixed(1)};
}

// ─── ICONS (inline SVG, stroke style from mockups) ──────────────────────────
function Icon({d, size=22, color=T.sub, sw=1.8, fill="none", children}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" style={{display:"block"}}>
      {d && <path d={d}/>}
      {children}
    </svg>
  );
}
const IconUser = ({color=T.teal, size=26}) => (
  <Icon size={size} color={color}><circle cx="12" cy="7.5" r="3.2"/><path d="M5.5 20c1.4-3.6 3.9-5.2 6.5-5.2s5.1 1.6 6.5 5.2"/></Icon>
);
const IconUserBack = ({color=T.teal, size=26}) => (
  <Icon size={size} color={color}><circle cx="13" cy="7.5" r="3"/><path d="M7.5 20c1.3-3.4 3.6-5 5.5-5s4.2 1.6 5.5 5"/><path d="M6 8.5 3.5 11 6 13.5"/></Icon>
);
const IconGear = ({color=T.sub, size=24}) => (
  <Icon size={size} color={color} sw={1.6}>
    <circle cx="12" cy="12" r="3"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
  </Icon>
);
const IconRanking = ({color=T.sub, size=24}) => (
  <Icon size={size} color={color} sw={0} fill={color}>
    <rect x="7" y="4" width="10" height="3.2" rx="1.6"/>
    <rect x="5" y="9.4" width="14" height="3.2" rx="1.6"/>
    <rect x="3" y="14.8" width="18" height="3.2" rx="1.6"/>
  </Icon>
);
const IconLogoMark = ({color=T.white, size=30}) => (
  <Icon size={size} color={color} sw={1.7}>
    <path d="M4.5 4.5C9 9.5 15 14.5 19.5 19.5"/>
    <path d="M19.5 4.5C15 9.5 9 14.5 4.5 19.5"/>
    <path d="M12 9.2l1.8 2.8L12 14.8l-1.8-2.8z" fill={color} strokeWidth="0"/>
  </Icon>
);
const IconLayers = ({color=T.sub, size=24}) => (
  <Icon size={size} color={color} sw={1.6}>
    <path d="M12 2 2 7l10 5 10-5-10-5z"/>
    <path d="M2 12l10 5 10-5"/>
    <path d="M2 17l10 5 10-5"/>
  </Icon>
);
const IconHome = ({color=T.white, size=22}) => (
  <Icon size={size} color={color} sw={1.8}>
    <path d="M3 10.5 12 3l9 7.5"/>
    <path d="M5.5 9.5V20h13V9.5"/>
  </Icon>
);
const IconRematch = ({color=T.white, size=22}) => (
  <Icon size={size} color={color} sw={1.8}>
    <polyline points="2 5 2 11 8 11"/>
    <path d="M4.2 15a8.5 8.5 0 1 0 1.9-8.9L2 10"/>
  </Icon>
);
const IconCash = ({color=T.teal, size=20}) => (
  <Icon size={size} color={color} sw={1.6}>
    <rect x="2.5" y="6.5" width="19" height="11" rx="2"/>
    <circle cx="12" cy="12" r="2.6"/>
  </Icon>
);
const IconPlus = ({color=T.teal, size=44}) => (
  <Icon size={size} color={color} sw={2}>
    <path d="M12 5v14M5 12h14"/>
  </Icon>
);

// ─── SHARED ATOMS ───────────────────────────────────────────────────────────
function SectionLabel({children, color=T.muted}) {
  return <div style={{fontSize:11,letterSpacing:3,color,fontWeight:700,marginBottom:10,textTransform:"uppercase"}}>{children}</div>;
}
function OptionBtn({active,onClick,children,accent=T.teal}) {
  return <button onClick={onClick} style={{flex:1,padding:"12px 4px",borderRadius:10,border:`1px solid ${active?accent:T.line}`,background:active?`${accent}14`:T.card,color:active?accent:T.muted,fontWeight:800,fontSize:12,boxShadow:active?T.glow:"none",cursor:"pointer",transition:"all 0.15s"}}>{children}</button>;
}

// Small pill used everywhere a match's mode needs labeling (lobby header, history rows, etc.)
function ModeBadge({mode, size="normal"}) {
  const m = MODES[mode] || MODES.reward;
  const pad = size==="small" ? "2px 9px" : "4px 14px";
  const fs = size==="small" ? 9 : 11;
  return (
    <span style={{fontSize:fs,fontWeight:800,letterSpacing:2,color:m.id==="ghost"?T.sub:m.accent,background:T.card,border:`1px solid ${m.id==="ghost"?T.line:m.accent+"50"}`,borderRadius:20,padding:pad,textTransform:"uppercase"}}>
      {m.short}
    </span>
  );
}

// Brand wordmark — the æ is always gold
function Wordmark({size=13, spacing=2}) {
  return (
    <span style={{fontSize:size,letterSpacing:spacing,color:T.white,fontWeight:800}}>
      PICK<span style={{color:T.gold}}>Æ</span>WAY
    </span>
  );
}

// ─── BOTTOM NAV ─────────────────────────────────────────────────────────────
function BottomNav({active, onNav}) {
  const items = [
    {id:"ranking", label:"Ranking", icon:IconRanking},
    {id:"rewards", label:"Rewards", icon:IconLogoMark, center:true},
    {id:"history", label:"Match History", icon:IconLayers},
  ];
  return (
    <div style={{position:"fixed",bottom:0,left:"50%",transform:"translateX(-50%)",width:"100%",maxWidth:520,background:"#0a1220f2",borderTop:`1px solid ${T.line}`,backdropFilter:"blur(12px)",display:"flex",zIndex:50}}>
      {items.map(it=>{
        const isAct = active===it.id;
        const color = isAct ? T.teal : T.sub;
        const IconC = it.icon;
        return (
          <button key={it.id} onClick={()=>onNav(it.id)} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:4,padding:it.center?"8px 4px 10px":"12px 4px 10px",background:"none",border:"none",cursor:"pointer"}}>
            <IconC color={color} size={it.center?30:24}/>
            <span style={{fontSize:12,color:isAct?T.teal:T.white,fontWeight:isAct?800:500}}>{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// subCandles: completed sub-candles inside current primary candle (context TF view)
// activeSubCandle: the currently forming sub-candle (context TF view)
// showReactMarker: true only when the forming candle is the one being scored. Context
// candles during playback form the same way but carry no REACT badge or pulsing box.
function BattleChart({historyCandles, activeCandle, animClose, subCandles, activeSubCandle, showReactMarker=true}) {
  const scrollRef = useRef(null);
  const [containerW, setContainerW] = useState(360);
  const H=250, PAD=8;
  const VISIBLE_CANDLES = 40; // 39 history + 1 active REACT candle
  const isSubView = subCandles && subCandles.length > 0;

  // Measure container width responsively
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      setContainerW(entries[0].contentRect.width || 360);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Slot width so exactly 40 candles fill the visible container
  const SLOT_W  = Math.max(containerW / VISIBLE_CANDLES, 6);
  const candleW = SLOT_W * 0.66;

  const candleForActive = isSubView ? activeSubCandle : activeCandle;
  const liveActive = candleForActive ? {
    ...candleForActive,
    close: animClose ?? candleForActive.open,
    green: (animClose ?? candleForActive.open) >= candleForActive.open,
    high: Math.max(candleForActive.high, animClose ?? candleForActive.open),
    low: Math.min(candleForActive.low, animClose ?? candleForActive.open),
  } : null;

  const histSlots = historyCandles;
  const completedSubs = isSubView ? subCandles : [];
  const ACTIVE_IDX = histSlots.length + completedSubs.length;

  // Reserve leading empty space so the active candle always lands near 82% of viewport width,
  // even when there are very few history candles yet (round 1, round 2, etc.)
  const targetActiveX = containerW * 0.82; // where we want the active candle to sit, in px
  const naturalActiveX = ACTIVE_IDX * SLOT_W; // where it would sit with no padding
  const leadingPad = Math.max(0, targetActiveX - naturalActiveX); // px of empty space to inject on the left
  const leadingSlots = leadingPad / SLOT_W;

  const totalSlots = leadingSlots + histSlots.length + completedSubs.length + 4; // +4 trailing breathing room
  const totalW = Math.max(totalSlots * SLOT_W, containerW);

  // Vertical zoom: compute price range from only the LAST ~40 candles (the visible window)
  const visibleSlice = [...histSlots, ...completedSubs].slice(-(VISIBLE_CANDLES - 1));
  const rangeCandles = [...visibleSlice, liveActive].filter(Boolean);
  const allP = rangeCandles.length ? rangeCandles.flatMap(c=>[c.high,c.low]) : [1,0];
  const minP = Math.min(...allP), maxP = Math.max(...allP);
  const pad = (maxP - minP) * 0.08 || 0.5;
  const rMin = minP - pad, rMax = maxP + pad, range = (rMax - rMin) || 1;
  const toY = p => PAD + ((rMax - p) / range) * (H - PAD*2);

  // Auto-scroll so the right edge of content (active candle + breathing room) is in view
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeXWithPad = (leadingSlots + ACTIVE_IDX) * SLOT_W;
    const viewW = el.offsetWidth || containerW || 360;
    const target = Math.max(0, activeXWithPad - viewW * 0.82);
    el.scrollLeft = target;
  }, [histSlots.length, completedSubs.length, ACTIVE_IDX, SLOT_W, leadingSlots, containerW]);

  // Early return AFTER all hooks have been called
  if (!rangeCandles.length) return <div style={{height:H,background:T.card2,borderRadius:8}}/>;

  const drawCandle = (c, slotIdx, isActive=false, isSub=false) => {
    // slotIdx is offset by leadingSlots so candles sit at the correct visual position
    const realIdx = slotIdx + leadingSlots;
    const x = realIdx*SLOT_W + SLOT_W/2;
    const color = c.green ? T.teal : T.orange;
    const opacity = isSub ? "99" : "";
    const bTop = toY(Math.max(c.open,c.close));
    const bH = Math.max(toY(Math.min(c.open,c.close))-bTop, 1.5);
    return (
      <g key={`c-${slotIdx}`}>
        {isActive && showReactMarker && <rect x={realIdx*SLOT_W} y={0} width={SLOT_W} height={H} fill={T.teal+"06"}/>}
        {isActive && showReactMarker && <rect x={realIdx*SLOT_W} y={0} width={SLOT_W} height={H} fill="none" stroke={T.teal+"20"} strokeWidth={1}/>}
        {isSub && <rect x={realIdx*SLOT_W} y={0} width={SLOT_W} height={H} fill={T.teal+"03"}/>}
        <line x1={x} x2={x} y1={toY(c.high)} y2={toY(c.low)} stroke={color+opacity} strokeWidth={1.5}/>
        <rect x={x-candleW/2} y={bTop} width={candleW} height={bH} fill={color+opacity} rx={1}/>
        {isActive && showReactMarker && (
          <rect x={x-candleW/2-2} y={bTop-2} width={candleW+4} height={bH+4}
            fill="none" stroke={T.teal} strokeWidth={1} strokeDasharray="3,2" rx={2}>
            <animate attributeName="stroke-opacity" values="0.8;0.1;0.8" dur="1.2s" repeatCount="indefinite"/>
          </rect>
        )}
        {isActive && showReactMarker && <text x={x} y={H-3} textAnchor="middle" fill={T.teal+"55"} fontSize={7} fontWeight={700}>REACT</text>}
      </g>
    );
  };

  return (
    <div ref={scrollRef}
      style={{overflowX:"auto",borderRadius:10,border:`1px solid ${T.line}`,
              WebkitOverflowScrolling:"touch",scrollbarWidth:"none"}}>
      <svg width={totalW} height={H} style={{display:"block",minWidth:"100%"}}>
        <rect width={totalW} height={H} fill={T.card2} rx={8}/>
        {[0.25,0.5,0.75].map((f,i)=>
          <line key={i} x1={0} x2={totalW} y1={PAD+f*(H-PAD*2)} y2={PAD+f*(H-PAD*2)} stroke={T.line} strokeWidth={1}/>
        )}
        {histSlots.map((c,i) => drawCandle(c, i))}
        {isSubView && completedSubs.map((c,i) => drawCandle(c, histSlots.length+i, false, true))}
        {liveActive && drawCandle(liveActive, ACTIVE_IDX, true)}
      </svg>
    </div>
  );
}

function RoundTable({log}) {
  const [isExpanded, setIsExpanded] = useState(false); // defaults collapsed — only the most recent round + totals show
  if (!log.length) return null;
  const totP = log.reduce((a,r)=>a+r.playerReactionSecs,0);
  const totA = log.reduce((a,r)=>a+r.aiReactionSecs,0);
  const totPPts = log.reduce((a,r)=>a+(r.playerPoints||0),0);
  const totAPts = log.reduce((a,r)=>a+(r.aiPoints||0),0);
  const visibleLog = isExpanded ? log : log.slice(-1); // collapsed = just the most recently played round
  return (
    <div style={{marginTop:14}}>
      <div
        onClick={()=>setIsExpanded(e=>!e)}
        style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:7,cursor:"pointer",userSelect:"none"}}>
        <div style={{fontSize:11,letterSpacing:3,color:T.muted,fontWeight:700,textTransform:"uppercase"}}>
          Round History {!isExpanded && log.length>1 && <span style={{color:T.teal+"70"}}>· last round</span>}
        </div>
        <div style={{display:"flex",alignItems:"center",gap:5,background:T.card,border:`1px solid ${T.line}`,borderRadius:8,padding:"5px 10px",flexShrink:0,whiteSpace:"nowrap"}}>
          <span style={{fontSize:10,color:T.teal,fontWeight:800,textTransform:"uppercase",letterSpacing:1}}>{isExpanded?"Collapse":`Show all ${log.length}`}</span>
          <span style={{fontSize:11,color:T.teal,display:"inline-block",transform:isExpanded?"rotate(180deg)":"rotate(0deg)",transition:"transform 0.2s ease"}}>▾</span>
        </div>
      </div>
      <div style={{background:T.card2,borderRadius:10,overflow:"hidden",border:`1px solid ${T.line}`}}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1.4fr 1fr",borderBottom:`1px solid ${T.line}`}}>
          {["YOU","RESULT","OPPONENT"].map((h,i)=><div key={i} style={{padding:"7px 4px",textAlign:"center",fontSize:10,letterSpacing:2,fontWeight:800,color:i===0?T.teal:i===2?T.orange:T.muted}}>{h}</div>)}
        </div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1.4fr 1fr",borderBottom:`1px solid ${T.line}`}}>
          {[["DIR","SPD","P&L"],["CANDLE","CLOSE","CANDLE"],["P&L","SPD","DIR"]].map((g,gi)=>(
            <div key={gi} style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",padding:"3px 2px"}}>
              {g.map(h=><div key={h} style={{textAlign:"center",fontSize:9,color:T.muted,fontWeight:600}}>{h}</div>)}
            </div>
          ))}
        </div>
        {visibleLog.map((row,i)=>{
          const pRR=RR_OPTIONS[row.playerRRIdx], aRR=RR_OPTIONS[row.aiRRIdx];
          const isMiss = row.playerDir === "missed";
          const pCh = isMiss ? 0 : (row.playerCorrect?+(row.playerRisk*pRR.multiplier):-(row.playerRisk));
          const aCh = row.aiCorrect?+(row.aiRisk*aRR.multiplier):-(row.aiRisk);
          const pL = isMiss ? "$0" : (pCh>0?`+$${pCh}`:`-$${Math.abs(pCh)}`);
          const aL = aCh>0?`+$${aCh}`:`-$${Math.abs(aCh)}`;
          const pC = isMiss ? T.dim : (row.playerCorrect?T.teal:T.orange);
          const aC=row.aiCorrect?T.teal:T.orange;
          const pFast=row.playerReactionSecs<row.aiReactionSecs;
          const pPts = row.playerPoints||0, aPts = row.aiPoints||0;
          return (
            <div key={i} style={{borderBottom:i<visibleLog.length-1?`1px solid ${T.line}80`:"none"}}>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1.4fr 1fr"}}>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",padding:"9px 2px",alignItems:"center"}}>
                  <div style={{textAlign:"center",fontSize:13}}>{row.playerDir==="green"?<span style={{color:T.teal}}>▲</span>:row.playerDir==="red"?<span style={{color:T.orange}}>▼</span>:<span style={{color:T.dim,fontSize:10}}>MISS</span>}</div>
                  <div style={{textAlign:"center",fontSize:10,fontFamily:MONO,color:pFast?T.teal:T.muted,fontWeight:pFast?700:400}}>{row.playerReactionSecs}s{pFast?" ⚡":""}</div>
                  <div style={{textAlign:"center",fontSize:11,fontFamily:MONO,color:pC,fontWeight:700}}>{pL}</div>
                </div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",padding:"9px 2px",alignItems:"center"}}>
                  <div style={{textAlign:"center",fontSize:10,color:pC,fontWeight:800}}>{isMiss?"MISS":(row.playerCorrect?"RIGHT":"WRONG")}</div>
                  <div style={{textAlign:"center",fontSize:13}}>{row.actualDir==="green"?<span style={{color:T.teal}}>▲</span>:<span style={{color:T.orange}}>▼</span>}</div>
                  <div style={{textAlign:"center",fontSize:10,color:aC,fontWeight:800}}>{row.aiCorrect?"RIGHT":"WRONG"}</div>
                </div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",padding:"9px 2px",alignItems:"center"}}>
                  <div style={{textAlign:"center",fontSize:11,fontFamily:MONO,color:aC,fontWeight:700}}>{aL}</div>
                  <div style={{textAlign:"center",fontSize:10,fontFamily:MONO,color:!pFast?T.teal:T.muted,fontWeight:!pFast?700:400}}>{row.aiReactionSecs}s{!pFast?" ⚡":""}</div>
                  <div style={{textAlign:"center",fontSize:13}}>{row.aiDir==="green"?<span style={{color:T.teal}}>▲</span>:<span style={{color:T.orange}}>▼</span>}</div>
                </div>
              </div>
              {/* Points sub-row */}
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"0 10px 7px",fontSize:9}}>
                <span style={{color:pPts>0?T.teal:T.muted,fontWeight:700,fontFamily:MONO}}>
                  +{pPts.toFixed(2)} pts{row.playerCorrect && <span style={{color:T.muted,fontWeight:400}}> · {row.playerReactedFirst?"1st":"2nd"}</span>}
                </span>
                <span style={{color:T.muted}}>round {row.round}</span>
                <span style={{color:aPts>0?T.teal:T.muted,fontWeight:700,fontFamily:MONO}}>
                  {row.aiCorrect && <span style={{color:T.muted,fontWeight:400}}>{row.aiReactedFirst?"1st":"2nd"} · </span>}+{aPts.toFixed(2)} pts
                </span>
              </div>
            </div>
          );
        })}
        {log.length>1 && (
          <div style={{display:"grid",gridTemplateColumns:"1fr 1.4fr 1fr",borderTop:`1px solid ${T.line}`,background:T.card}}>
            <div style={{padding:"7px 4px",textAlign:"center",fontSize:10,fontFamily:MONO,color:totP<totA?T.teal:T.muted,fontWeight:700}}>{totP.toFixed(1)}s{totP<totA?" ⚡":""}</div>
            <div style={{padding:"7px 4px",textAlign:"center",fontSize:9,color:T.muted,letterSpacing:1}}>TOTAL SPEED</div>
            <div style={{padding:"7px 4px",textAlign:"center",fontSize:10,fontFamily:MONO,color:totA<totP?T.teal:T.muted,fontWeight:700}}>{totA.toFixed(1)}s{totA<totP?" ⚡":""}</div>
          </div>
        )}
        {log.length>1 && (
          <div style={{display:"grid",gridTemplateColumns:"1fr 1.4fr 1fr",background:T.card}}>
            <div style={{padding:"7px 4px",textAlign:"center",fontSize:11,fontFamily:MONO,color:totPPts>=totAPts?T.teal:T.muted,fontWeight:800}}>{totPPts.toFixed(2)}</div>
            <div style={{padding:"7px 4px",textAlign:"center",fontSize:9,color:T.muted,letterSpacing:1}}>TOTAL POINTS</div>
            <div style={{padding:"7px 4px",textAlign:"center",fontSize:11,fontFamily:MONO,color:totAPts>=totPPts?T.teal:T.muted,fontWeight:800}}>{totAPts.toFixed(2)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── REVIEW CHART ──────────────────────────────────────────────────────────
// Shows the full match session with reaction box, indicators, TF switching
// Full trading day: 9:30 AM – 4:00 PM EST
// 1m=390 candles, 2m=195, 3m=130, 5m=78
// 40 candles visible at once. User swipes to see all.
// Reaction candles highlighted individually. Opens scrolled to match candles.

const REVIEW_TFS = ["1m","2m","3m","5m"];
const REVIEW_TF_BARS = {"1m":1,"2m":2,"3m":3,"5m":5}; // bars per candle relative to 1m base
const REVIEW_CANDLE_COUNTS = {"1m":390,"2m":195,"3m":130,"5m":78};

// Generate a full 1m trading day (390 bars = 9:30–4:00 PM)
function genTradingDay(inst) {
  let p = BASE_PRICES[inst] || 5000;
  const vol = VOLATILITY[inst] || 10;
  // Opening range tends to be more volatile, afternoon settles
  return Array.from({length: 390}, (_, i) => {
    const volMult = i < 30 ? 1.4 : i > 350 ? 1.2 : 0.8 + Math.random() * 0.4;
    const open = p + (Math.random() - 0.5) * vol * 0.15;
    const move = (Math.random() - 0.48) * vol * volMult;
    const close = open + move;
    const high = Math.max(open, close) + Math.random() * vol * 0.4 * volMult;
    const low  = Math.min(open, close) - Math.random() * vol * 0.4 * volMult;
    p = close;
    return {open:+open.toFixed(2), high:+high.toFixed(2), low:+low.toFixed(2), close:+close.toFixed(2), green:close>=open};
  });
}

// Aggregate 1m bars into higher TF
function aggregateReview(bars1m, tf) {
  const size = REVIEW_TF_BARS[tf] || 1;
  const out = [];
  for (let i = 0; i < bars1m.length; i += size) {
    const g = bars1m.slice(i, i + size);
    if (!g.length) continue;
    out.push({
      open: g[0].open,
      high: Math.max(...g.map(c => c.high)),
      low:  Math.min(...g.map(c => c.low)),
      close: g[g.length-1].close,
      green: g[g.length-1].close >= g[0].open,
    });
  }
  return out;
}

const ZOOM_LEVELS = [40, 30, 20, 10]; // candles visible — snap points only

function ReviewChart({snapshot, viewTF, onPopup, activePopup}) {
  const containerRef = useRef(null);
  const canvasRef    = useRef(null);
  const [containerW, setContainerW] = useState(360);
  const [tradingDay, setTradingDay] = useState([]);
  const [zoomIdx, setZoomIdx] = useState(0); // index into ZOOM_LEVELS — 0 = 40 candles (default)

  // Vertical scroll-wheel drag state (one-finger drag, mirrors the bottom scrollbar)
  const vDragRef = useRef({ active:false, startY:0, startZoomIdx:0, centerSlot:0 });
  const lastTapRef = useRef(0);

  // All hooks MUST come before any conditional returns
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      setContainerW(entries[0].contentRect.width || 360);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const instKey = snapshot ? snapshot.inst : null;
  useEffect(() => {
    if (!instKey) return;
    setTradingDay(genTradingDay(instKey));
  }, [instKey]);

  // Derive everything — safe with empty arrays
  const vtf     = (viewTF && REVIEW_TFS.includes(viewTF)) ? viewTF : "1m";
  const vtfSize = REVIEW_TF_BARS[vtf] || 1;
  const allCandles = tradingDay.length > 0 ? aggregateReview(tradingDay, vtf) : [];

  const primBars1m       = snapshot ? (Math.ceil(barsFor(snapshot.tfObj.id) / 2) || 1) : 1;
  const matchStart1mIdx  = snapshot ? Math.min(40, snapshot.startOffset % 390) : 40;
  const matchEnd1mIdx    = matchStart1mIdx + primBars1m * (snapshot ? snapshot.totalRounds : 0);
  const matchStartCIdx   = Math.floor(matchStart1mIdx / vtfSize);
  const matchEndCIdx     = Math.max(Math.floor((matchEnd1mIdx - 1) / vtfSize), matchStartCIdx);
  const roundCandleIdxs  = snapshot ? snapshot.log.map((_, ri) =>
    Math.floor((matchStart1mIdx + ri * primBars1m) / vtfSize)
  ) : [];

  const VISIBLE_NOW = ZOOM_LEVELS[zoomIdx] || 40;
  const SLOT_W   = Math.max(containerW / VISIBLE_NOW, 8);
  const CANDLE_W = SLOT_W * 0.62;
  const H        = 220;
  const PAD      = 12;
  const IND_H    = 24;
  const DRAW_H   = H - PAD * 2 - IND_H;
  const totalW   = Math.max(allCandles.length * SLOT_W + 40, containerW);

  const allP    = allCandles.length ? allCandles.flatMap(c => [c.high, c.low]) : [100, 99];
  const maxP    = Math.max(...allP);
  const priceRng = (Math.max(...allP) - Math.min(...allP)) || 1;
  const toY     = (p) => PAD + ((maxP - p) / priceRng) * DRAW_H;

  const timeLabels = [
    {min:0,label:"9:30"},{min:30,label:"10:00"},{min:90,label:"11:00"},
    {min:150,label:"12:00"},{min:210,label:"1:00"},{min:270,label:"2:00"},
    {min:330,label:"3:00"},{min:389,label:"4:00"},
  ];

  // Draw effect
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !allCandles.length || !snapshot) return;
    canvas.width  = totalW;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, totalW, H);
    ctx.fillStyle = "#0a1220";
    ctx.fillRect(0, 0, totalW, H);

    ctx.strokeStyle = "#152030";
    ctx.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach(f => {
      const y = PAD + f * DRAW_H;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(totalW, y); ctx.stroke();
    });

    timeLabels.forEach(({min, label}) => {
      const cIdx = Math.floor(min / vtfSize);
      const x = cIdx * SLOT_W + SLOT_W / 2 + 10;
      ctx.strokeStyle = "#1c2a3a"; ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(x, PAD); ctx.lineTo(x, PAD + DRAW_H); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#3a5060"; ctx.font = "9px Inter,system-ui";
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      ctx.fillText(label, x, PAD + DRAW_H + 2);
    });

    allCandles.forEach((c, i) => {
      const x = i * SLOT_W + SLOT_W / 2 + 10;
      const ri = roundCandleIdxs.indexOf(i);
      const isReacted = ri >= 0;
      const color = c.green ? "#00e5d0" : "#e05a3a";

      if (isReacted) {
        ctx.fillStyle = activePopup === ri ? "#00e5d020" : "#00e5d00c";
        ctx.fillRect(i * SLOT_W + 10, 0, SLOT_W, H - IND_H);
        ctx.strokeStyle = "#00e5d040"; ctx.lineWidth = 1.5;
        ctx.strokeRect(i * SLOT_W + 10.5, 0.5, SLOT_W - 1, H - IND_H - 1);
        ctx.lineWidth = 1;
      }

      const bTop = toY(Math.max(c.open, c.close));
      const bH   = Math.max(toY(Math.min(c.open, c.close)) - bTop, 1.5);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, toY(c.high)); ctx.lineTo(x, toY(c.low)); ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillRect(x - CANDLE_W / 2, bTop, CANDLE_W, bH);

      if (isReacted) {
        const row = snapshot.log[ri];
        const dir = row.playerDir;
        const dc  = dir === "missed" ? "#5d7285" : dir === "green" ? "#00e5d0" : "#e05a3a";
        ctx.fillStyle = dc;
        ctx.font = `bold ${Math.max(SLOT_W * 0.55, 8)}px Inter,system-ui`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(dir === "missed" ? "?" : dir === "green" ? "▲" : "▼", x, H - IND_H / 2);
      }
    });
  });

  // Scroll to reaction candles — only on initial load / TF change, NOT on zoom
  // (zoom uses its own centering logic to preserve what the user was looking at)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !allCandles.length || !containerW) return;
    const midIdx   = Math.floor((matchStartCIdx + matchEndCIdx) / 2);
    const scrollTo = Math.max(0, midIdx * SLOT_W + 10 - containerW / 2);
    setTimeout(() => { el.scrollLeft = scrollTo; }, 150);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradingDay.length, vtf, containerW]);

  // ─── VERTICAL SCROLL WHEEL (ZOOM) ───────────────────────────────────────
  // Mirrors the bottom horizontal scrollbar but on the vertical axis.
  // Drag UP -> step zoom IN (40→30→20→10, fewer candles, bigger). Drag DOWN -> step zoom OUT (10→20→30→40).
  const ZOOM_STEP_PX = 36; // pixels of drag needed to move one zoom level

  const captureCenterSlot = () => {
    const el = containerRef.current;
    if (!el) return 0;
    const viewCenterX = el.scrollLeft + containerW / 2 - 10;
    return viewCenterX / SLOT_W;
  };

  const applyZoomChange = (newZoomIdx, centerSlot) => {
    if (newZoomIdx === zoomIdx) return;
    const clamped = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, newZoomIdx));
    const newSlotW = Math.max(containerW / ZOOM_LEVELS[clamped], 8);
    setZoomIdx(clamped);
    requestAnimationFrame(() => {
      const el = containerRef.current;
      if (!el) return;
      const newCenterX = centerSlot * newSlotW + 10;
      el.scrollLeft = Math.max(0, newCenterX - containerW / 2);
    });
  };

  const handleVScrollStart = (clientY) => {
    vDragRef.current = { active:true, startY: clientY, startZoomIdx: zoomIdx, centerSlot: captureCenterSlot() };
  };
  const handleVScrollMove = (clientY) => {
    const d = vDragRef.current;
    if (!d.active) return;
    const deltaY = clientY - d.startY; // negative = dragged up, positive = dragged down
    const steps = Math.round(-deltaY / ZOOM_STEP_PX); // up => positive steps => zoom IN (fewer candles)
    const newZoomIdx = d.startZoomIdx + steps;
    applyZoomChange(newZoomIdx, d.centerSlot);
  };
  const handleVScrollEnd = () => { vDragRef.current.active = false; };

  const onVTouchStart = (e) => { e.stopPropagation(); handleVScrollStart(e.touches[0].clientY); };
  const onVTouchMove  = (e) => { e.preventDefault(); e.stopPropagation(); handleVScrollMove(e.touches[0].clientY); };
  const onVTouchEnd   = (e) => { e.stopPropagation(); handleVScrollEnd(); };
  const onVMouseDown  = (e) => { e.stopPropagation(); handleVScrollStart(e.clientY);
    const move = (ev) => handleVScrollMove(ev.clientY);
    const up   = () => { handleVScrollEnd(); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  // Double-tap to reset to default zoom (40 candles)
  const handleTap = (e) => {
    const now = Date.now();
    const isDoubleTap = now - lastTapRef.current < 320;
    lastTapRef.current = now;

    if (isDoubleTap) {
      const el = containerRef.current;
      const rect = canvasRef.current && canvasRef.current.getBoundingClientRect();
      let centerSlot = 0;
      if (el && rect) {
        const midClientX = e.clientX;
        const centerXInContent = midClientX - rect.left + el.scrollLeft - 10;
        centerSlot = centerXInContent / SLOT_W;
      }
      applyZoomChange(0, centerSlot);
      return;
    }

    const rect = canvasRef.current && canvasRef.current.getBoundingClientRect();
    if (!rect || !allCandles.length) return;
    const scaleX  = totalW / rect.width;
    const tapX    = (e.clientX - rect.left) * scaleX - 10;
    const slotIdx = Math.floor(tapX / SLOT_W);
    const ri      = roundCandleIdxs.indexOf(slotIdx);
    onPopup(ri >= 0 ? (activePopup === ri ? null : ri) : null);
  };

  if (!snapshot) return null;

  // Vertical scroll-wheel thumb position: maps zoomIdx (0=40candles...3=10candles)
  // to a vertical position. Top of track = max zoom (10 candles), bottom = default (40 candles) —
  // matches "scroll up to zoom in, scroll down to zoom out" feel of a real scrollbar.
  const trackH = 220; // matches chart height
  const thumbH = 40;
  const travel = trackH - thumbH;
  const thumbTop = (zoomIdx / (ZOOM_LEVELS.length - 1)) * travel;

  return (
    <div style={{display:"flex",gap:6,position:"relative"}}>
      <div ref={containerRef}
        style={{flex:1,overflowX:"auto",borderRadius:10,border:`1px solid ${T.line}`,background:T.card2,
                WebkitOverflowScrolling:"touch",scrollbarWidth:"thin",scrollbarColor:"#152030 #0a1220",
                position:"relative"}}>
        {!allCandles.length
          ? <div style={{height:220,display:"flex",alignItems:"center",justifyContent:"center",color:T.muted,fontSize:12}}>Loading chart...</div>
          : <canvas ref={canvasRef} height={H} style={{display:"block",height:H,cursor:"pointer",minWidth:"100%"}} onClick={handleTap}/>
        }
      </div>
      {/* Vertical scroll wheel — controls zoom level, mirrors the horizontal scrollbar */}
      <div
        onTouchStart={onVTouchStart} onTouchMove={onVTouchMove} onTouchEnd={onVTouchEnd}
        onMouseDown={onVMouseDown}
        style={{width:10,height:trackH,background:T.line,borderRadius:5,position:"relative",flexShrink:0,cursor:"grab",touchAction:"none"}}>
        <div style={{position:"absolute",left:0,top:thumbTop,width:10,height:thumbH,background:"#2a3d52",borderRadius:5,transition:vDragRef.current.active?"none":"top 0.2s ease"}}/>
      </div>
    </div>
  );
}

// ─── PROFILE / STATS HELPERS ────────────────────────────────────────────────
function computeProfileStats(history, mode) {
  const list = mode === "all" ? history : history.filter(h => h.mode === mode);
  const n = list.length;
  if (!n) return { n:0, wins:0, losses:0, ties:0, winRate:0, totalPoints:0, avgAccuracy:0, avgSpeed:0, streak:0, streakType:null };
  const wins   = list.filter(h => h.result === "player").length;
  const losses = list.filter(h => h.result === "opponent").length;
  const ties   = list.filter(h => h.result === "tie").length;
  const totalPoints = list.reduce((a,h)=>a+h.playerPoints,0);
  const avgAccuracy = Math.round(list.reduce((a,h)=>a+h.accuracy,0)/n);
  const avgSpeed = +(list.reduce((a,h)=>a+h.avgSpeed,0)/n).toFixed(1);
  // current streak — walk backward from most recent match
  let streak = 0, streakType = null;
  for (let i = list.length-1; i>=0; i--) {
    const r = list[i].result;
    if (streakType === null) { streakType = r; streak = 1; }
    else if (r === streakType) { streak++; }
    else break;
  }
  return { n, wins, losses, ties, winRate: Math.round((wins/n)*100), totalPoints, avgAccuracy, avgSpeed, streak, streakType };
}

function StatCard({label, value, sub, valueColor=T.white, border=T.line, big=false, glow=false}) {
  return (
    <div style={{background:T.card,border:`1px solid ${border}`,borderRadius:12,padding:big?"14px 10px":"11px 8px",textAlign:"center",boxShadow:glow?T.glow:"none"}}>
      <div style={{fontSize:9,color:T.muted,letterSpacing:2,textTransform:"uppercase",marginBottom:5,fontWeight:700}}>{label}</div>
      <div style={{fontSize:big?22:15,fontWeight:800,color:valueColor,fontFamily:MONO}}>{value}</div>
      {sub && <div style={{fontSize:9,color:T.muted,marginTop:3}}>{sub}</div>}
    </div>
  );
}

// ─── HOME SCREEN (mockup 1) ─────────────────────────────────────────────────
function HomeScreen({profile, rewardWallet, history, selectedMode, onPickMode, onFindMatch, onShowCashInfo, onOpenSettings, onOpenProfile, onNav}) {
  const [filter, setFilter] = useState("all");
  const stats = computeProfileStats(history, filter);
  const overall = computeProfileStats(history, "all");
  const streakLabel = overall.streak>0
    ? `${overall.streak}${overall.streakType==="player"?"W":overall.streakType==="opponent"?"L":"T"}`
    : "—";

  return (
    <div style={{minHeight:"100vh",background:T.bg,color:T.white,fontFamily:FONT,maxWidth:520,margin:"0 auto",paddingBottom:96}}>
      {/* Top bar: profile icon · name pill · settings */}
      <div style={{padding:"22px 22px 8px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <button onClick={onOpenProfile} style={{background:"none",border:"none",cursor:"pointer",padding:4}} aria-label="Profile">
          <IconUser/>
        </button>
        <div style={{display:"flex",alignItems:"center",gap:8,background:T.card,border:`1px solid ${T.line}`,borderRadius:22,padding:"9px 18px"}}>
          <span style={{width:9,height:9,borderRadius:"50%",background:T.teal,boxShadow:`0 0 8px ${T.teal}`}}/>
          <span style={{fontSize:13,color:T.white,fontWeight:700}}>{profile.name}</span>
        </div>
        <button onClick={onOpenSettings} style={{background:"none",border:"none",cursor:"pointer",padding:4}} aria-label="Settings">
          <IconGear/>
        </button>
      </div>

      <div style={{padding:"10px 18px 0"}}>
        {/* Two-column: stats block (left) · plus + rank (right) */}
        <div style={{display:"flex",gap:12,marginBottom:14}}>
          <div style={{flex:1,minWidth:0}}>
            {/* Reward Balance hero card */}
            <div style={{background:`linear-gradient(135deg,${T.teal}0a,${T.teal}04)`,border:`1px solid ${T.teal}35`,borderRadius:14,padding:"16px 14px",textAlign:"center",marginBottom:10}}>
              <div style={{fontSize:10,color:T.muted,letterSpacing:3,textTransform:"uppercase",marginBottom:6,fontWeight:700}}>Reward Balance</div>
              <div style={{fontSize:34,fontWeight:800,color:T.teal,fontFamily:MONO,lineHeight:1}}>{rewardWallet.toFixed(2)}</div>
              <div style={{fontSize:10,color:T.muted,marginTop:6}}>lifetime points earned in Reward Battle</div>
            </div>
            {/* Filter tabs */}
            <div style={{display:"flex",gap:6,marginBottom:10}}>
              {[{id:"all",label:"All"},{id:"ghost",label:"Ghost"},{id:"reward",label:"Reward"}].map(f=>(
                <button key={f.id} onClick={()=>setFilter(f.id)} style={{flex:1,padding:"8px 4px",borderRadius:9,border:`1px solid ${filter===f.id?T.teal:T.line}`,background:filter===f.id?`${T.teal}14`:T.card,color:filter===f.id?T.teal:T.muted,fontWeight:700,fontSize:12,cursor:"pointer"}}>{f.label}</button>
              ))}
            </div>
            {/* Record / win rate */}
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              <StatCard label="Record" value={`${stats.wins}-${stats.losses}-${stats.ties}`} big/>
              <StatCard label="Win Rate" value={`${stats.winRate}%`} valueColor={T.teal} big/>
            </div>
          </div>

          {/* Right column: + button and rank card */}
          <div style={{width:124,display:"flex",flexDirection:"column",gap:12,flexShrink:0}}>
            <button onClick={onFindMatch} aria-label="Quick match"
              style={{width:118,height:118,borderRadius:"50%",border:`1px solid ${T.line}`,background:T.card,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",alignSelf:"center"}}>
              <IconPlus/>
            </button>
            <div style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:14,padding:"14px 10px",textAlign:"center"}}>
              <div style={{fontSize:15,fontWeight:800,color:T.teal,letterSpacing:1}}>RANK</div>
              <div style={{fontSize:16,fontWeight:800,color:T.white,fontFamily:MONO,marginBottom:8}}>#0</div>
              <div style={{fontSize:14,fontWeight:800,color:T.teal}}>Followers</div>
              <div style={{fontSize:14,fontWeight:700,color:T.white,fontFamily:MONO,marginBottom:6}}>0</div>
              <div style={{fontSize:14,fontWeight:800,color:T.teal}}>Following</div>
              <div style={{fontSize:14,fontWeight:700,color:T.white,fontFamily:MONO}}>0</div>
            </div>
          </div>
        </div>

        {/* Secondary stat grid — full width so the labels breathe on 375px screens */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:6,marginBottom:14}}>
          <StatCard label="Matches" value={stats.n}/>
          <StatCard label="Total Pts" value={stats.totalPoints.toFixed(1)}/>
          <StatCard label="Avg Accuracy" value={`${stats.avgAccuracy}%`}/>
          <StatCard label="Avg Speed" value={`${stats.avgSpeed}s`}/>
        </div>

        {/* Second stat strip */}
        <div style={{borderTop:`1px solid ${T.line}`,paddingTop:14,marginBottom:18}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            <StatCard label="Record" value={`${overall.wins}-${overall.losses}-${overall.ties}`}/>
            <StatCard label="Reward Balance" value={rewardWallet.toFixed(2)} valueColor={T.teal} border={`${T.teal}30`}/>
            <StatCard label="Streak" value={streakLabel} valueColor={overall.streakType==="player"?T.teal:overall.streakType==="opponent"?T.orange:T.white}/>
          </div>
        </div>

        {/* Choose your battle — circular selectors */}
        <SectionLabel>Choose Your Battle</SectionLabel>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:6,marginBottom:26,marginTop:16}}>
          {Object.values(MODES).map(m=>{
            const locked = m.id === "cash";
            const active = selectedMode === m.id && !locked;
            const dia = active ? 128 : 108;
            return (
              <div key={m.id} style={{position:"relative",display:"flex",flexDirection:"column",alignItems:"center",flex:1}}>
                {locked && (
                  <span style={{position:"absolute",top:-8,zIndex:2,fontSize:9,fontWeight:800,color:"#080d18",background:T.gold,borderRadius:20,padding:"3px 10px",letterSpacing:1,textTransform:"uppercase"}}>Coming Soon</span>
                )}
                <button
                  onClick={()=> locked ? onShowCashInfo() : onPickMode(m.id)}
                  style={{
                    width:dia,height:dia,borderRadius:"50%",cursor:"pointer",
                    border: active ? `4px solid ${T.teal}` : `1px solid ${T.line}`,
                    background:T.card,
                    boxShadow: active ? `0 0 22px ${T.teal}50` : "none",
                    display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:4,
                    transition:"all 0.2s ease",
                  }}>
                  <span style={{fontSize:dia>110?15:13.5,fontWeight:800,color:active?T.teal:locked?T.dim:T.sub,lineHeight:1.15,textAlign:"center"}}>
                    {m.label.split(" ")[0]}<br/>{m.label.split(" ")[1]}
                  </span>
                  <span style={{fontSize:11,color:active?T.white:T.dim,fontWeight:500}}>{m.sub}</span>
                </button>
              </div>
            );
          })}
        </div>

        {/* Find match CTA */}
        <button onClick={onFindMatch}
          style={{display:"block",width:"70%",margin:"0 auto",padding:"15px",borderRadius:10,border:`1.5px solid ${T.teal}`,background:"transparent",color:T.white,fontWeight:800,fontSize:14,letterSpacing:2,cursor:"pointer",boxShadow:`0 0 14px ${T.teal}30`}}>
          FIND MATCH
        </button>
      </div>

      <BottomNav active="rewards" onNav={onNav}/>
    </div>
  );
}

// ─── SETTINGS SHEET (gear icon) ─────────────────────────────────────────────
function SettingsSheet({profile, demoMode, onSignOut, onClose}) {
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"#000000a0",backdropFilter:"blur(4px)",zIndex:200,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,background:"#0c1420",borderTop:`1px solid ${T.line}`,borderRadius:"20px 20px 0 0",padding:"22px 22px 30px",animation:"slideUpSheet 0.25s ease"}}>
        <div style={{width:36,height:4,background:T.line,borderRadius:3,margin:"0 auto 18px"}}/>
        <div style={{fontSize:11,letterSpacing:3,color:T.muted,fontWeight:700,textTransform:"uppercase",marginBottom:14}}>Settings</div>
        <div style={{background:T.card2,border:`1px solid ${T.line}`,borderRadius:12,padding:"14px 16px",marginBottom:12}}>
          <div style={{fontSize:10,color:T.muted,letterSpacing:1,textTransform:"uppercase",marginBottom:4}}>Signed in as</div>
          <div style={{fontSize:15,fontWeight:800,color:T.white,marginBottom:2}}>{profile.name}</div>
          <div style={{fontSize:12,color:T.dim}}>{profile.email}</div>
        </div>
        {demoMode && (
          <div style={{fontSize:11,color:T.dim,lineHeight:1.6,marginBottom:12}}>
            <span style={{color:T.gold,fontWeight:700}}>DEMO MODE</span> — Firebase keys aren't configured, so your account and match history live only in this browser.
          </div>
        )}
        <button onClick={onSignOut} style={{width:"100%",padding:"13px",borderRadius:10,border:`1px solid ${T.orange}60`,background:`${T.orange}10`,color:T.orange,fontWeight:800,fontSize:13,cursor:"pointer",letterSpacing:1,marginBottom:8}}>
          SIGN OUT
        </button>
        <button onClick={onClose} style={{width:"100%",padding:"13px",borderRadius:10,border:`1px solid ${T.line}`,background:"transparent",color:T.sub,fontWeight:700,fontSize:13,cursor:"pointer"}}>
          Close
        </button>
      </div>
    </div>
  );
}

// ─── CASH BATTLE "COMING SOON" SHEET ────────────────────────────────────────
function CashComingSoonSheet({onClose}) {
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"#000000a0",backdropFilter:"blur(4px)",zIndex:200,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,background:"#0c1420",borderTop:`1px solid ${T.line}`,borderRadius:"20px 20px 0 0",padding:"22px 22px 30px",animation:"slideUpSheet 0.25s ease"}}>
        <div style={{width:36,height:4,background:T.line,borderRadius:3,margin:"0 auto 18px"}}/>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}>
          <span style={{fontSize:20}}>🔒</span>
          <span style={{fontSize:17,fontWeight:800,color:T.gold}}>Cash Battle — Coming Soon</span>
        </div>
        <p style={{fontSize:13,color:T.sub,lineHeight:1.6,marginBottom:16}}>
          Real-money 1v1 matches are on the roadmap. We're finishing the legal and payment groundwork to make sure it's done right before it goes live — there's always æway, no rush.
        </p>
        <button onClick={onClose} style={{width:"100%",padding:"13px",borderRadius:10,border:`1px solid ${T.line}`,background:"transparent",color:T.sub,fontWeight:700,fontSize:13,cursor:"pointer"}}>
          Got it
        </button>
      </div>
    </div>
  );
}

// ─── PROFILE / MATCH HISTORY SCREEN ──────────────────────────────────────────
function ProfileScreen({history, rewardWallet, onBack, onOpenMatch, onNav}) {
  const [filter, setFilter] = useState("all"); // all | ghost | reward
  const stats = computeProfileStats(history, filter);
  const filteredHistory = (filter === "all" ? history : history.filter(h=>h.mode===filter)).slice().reverse();

  return (
    <div style={{minHeight:"100vh",background:T.bg,color:T.white,fontFamily:FONT,maxWidth:520,margin:"0 auto",paddingBottom:96}}>
      <div style={{padding:"12px 16px",display:"flex",justifyContent:"space-between",alignItems:"center",borderBottom:`1px solid ${T.line}`,position:"sticky",top:0,background:"#080d18ee",backdropFilter:"blur(12px)",zIndex:10}}>
        <button onClick={onBack} style={{background:"none",border:"none",color:T.sub,fontSize:20,padding:"4px 8px",cursor:"pointer"}}>←</button>
        <div style={{fontSize:11,letterSpacing:3,color:T.teal,fontWeight:800}}>PROFILE &amp; STATS</div>
        <div style={{width:32}}/>
      </div>

      <div style={{padding:"16px 16px 40px"}}>
        {/* Reward balance hero */}
        <div style={{background:`linear-gradient(135deg,${T.teal}10,${T.teal}05)`,border:`1px solid ${T.teal}35`,borderRadius:16,padding:"20px",textAlign:"center",marginBottom:16}}>
          <div style={{fontSize:10,color:T.muted,letterSpacing:2,textTransform:"uppercase",marginBottom:6}}>Reward Balance</div>
          <div style={{fontSize:34,fontWeight:800,color:T.teal,fontFamily:MONO}}>{rewardWallet.toFixed(2)}</div>
          <div style={{fontSize:11,color:T.muted,marginTop:4}}>lifetime points earned in Reward Battle</div>
        </div>

        {/* Filter tabs */}
        <div style={{display:"flex",gap:6,marginBottom:14}}>
          {[{id:"all",label:"All"},{id:"ghost",label:"Ghost"},{id:"reward",label:"Reward"}].map(f=>(
            <button key={f.id} onClick={()=>setFilter(f.id)} style={{flex:1,padding:"8px 4px",borderRadius:8,border:`1px solid ${filter===f.id?T.teal:T.line}`,background:filter===f.id?`${T.teal}14`:T.card,color:filter===f.id?T.teal:T.muted,fontWeight:700,fontSize:12,cursor:"pointer"}}>{f.label}</button>
          ))}
        </div>

        {/* Record + win rate */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
          <StatCard label="Record" value={`${stats.wins}-${stats.losses}-${stats.ties}`} big/>
          <StatCard label="Win Rate" value={`${stats.winRate}%`} valueColor={T.teal} big/>
        </div>

        {/* Secondary stat grid */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:6,marginBottom:18}}>
          <StatCard label="Matches" value={stats.n}/>
          <StatCard label="Total Pts" value={stats.totalPoints.toFixed(1)}/>
          <StatCard label="Avg Accuracy" value={`${stats.avgAccuracy}%`}/>
          <StatCard label="Avg Speed" value={`${stats.avgSpeed}s`}/>
        </div>

        <SectionLabel>Match History</SectionLabel>
        {filteredHistory.length === 0 && (
          <div style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:12,padding:"26px",textAlign:"center"}}>
            <div style={{fontSize:24,marginBottom:8,opacity:0.3}}>📈</div>
            <div style={{fontSize:12,color:T.muted}}>No matches yet in this filter. Go play one!</div>
          </div>
        )}
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {filteredHistory.map(h => {
            const won = h.result === "player", tie = h.result === "tie";
            const resColor = won ? T.teal : tie ? T.sub : T.orange;
            const resLabel = won ? "WIN" : tie ? "TIE" : "LOSS";
            return (
              <button key={h.id} onClick={()=>onOpenMatch(h)} style={{display:"flex",justifyContent:"space-between",alignItems:"center",width:"100%",textAlign:"left",background:T.card,border:`1px solid ${T.line}`,borderRadius:12,padding:"12px 14px",cursor:"pointer"}}>
                <div style={{display:"flex",alignItems:"center",gap:10}}>
                  <div style={{width:38,height:38,borderRadius:9,background:`${resColor}14`,border:`1px solid ${resColor}40`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:900,color:resColor}}>{resLabel}</div>
                  <div>
                    <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:2}}>
                      <span style={{fontSize:12,fontWeight:700,color:T.white}}>{h.instrument} · {h.tfLabel}</span>
                      <ModeBadge mode={h.mode} size="small"/>
                    </div>
                    <div style={{fontSize:10,color:T.muted}}>{h.dateLabel} · {h.totalRounds} rounds · {h.accuracy}% acc</div>
                  </div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{fontSize:13,fontWeight:800,color:T.teal,fontFamily:MONO}}>{h.playerPoints.toFixed(2)}</div>
                  <div style={{fontSize:9,color:T.muted}}>pts</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
      <BottomNav active="history" onNav={onNav}/>
    </div>
  );
}

export default function PickawayApp({profile, initialWallet=0, initialHistory=[], demoMode=false, onSignOut, onMatchSaved}) {
  const [screen, setScreen] = useState("home"); // home | lobby | countdown | battle | result | review | profile
  const [mode, setMode] = useState("reward"); // ghost | reward | cash
  const [showCashInfo, setShowCashInfo] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [rewardWallet, setRewardWallet] = useState(initialWallet); // lifetime Reward Battle points balance
  const [matchHistory, setMatchHistory] = useState(initialHistory); // completed matches, all modes
  const [reviewBackTo, setReviewBackTo] = useState("result"); // where the review screen's back arrow returns to

  const [selTFIdx, setSelTFIdx] = useState(0);
  const [selWinIdx, setSelWinIdx] = useState(0);
  const [selCount, setSelCount] = useState(3);
  const [selInst, setSelInst] = useState("ES");
  const tfObj = TIMEFRAMES[selTFIdx];
  const winObj = tfObj.windows[selWinIdx];

  // Battle state
  const [activeTFObj, setActiveTFObj] = useState(null);
  const [activeWinObj, setActiveWinObj] = useState(null);
  const [activeInst, setActiveInst] = useState("NQ");
  const [totalRounds, setTotalRounds] = useState(5);
  const [reactionSecs, setReactionSecs] = useState(15);
  const [candleDurationSecs, setCandleDurationSecs] = useState(20); // full real-time length of one round (reaction window + remaining close-out wait)
  const [sess30s, setSess30s] = useState([]);
  const [primOffset, setPrimOffset] = useState(0);
  const [histCandles, setHistCandles] = useState([]);
  const [activeCandle, setActiveCandle] = useState(null);
  const [subCandles, setSubCandles] = useState([]); // completed sub-candles in context TF
  const [activeSubCandle, setActiveSubCandle] = useState(null); // forming sub-candle
  const [viewTF, setViewTF] = useState(null);

  // Post-match chart review state
  const [matchSnapshot, setMatchSnapshot] = useState(null); // {sess30s, startOffset, primBars, log, tfObj, inst}
  const [reviewViewTF, setReviewViewTF] = useState(null);
  const [reviewPopup, setReviewPopup] = useState(null); // {roundIdx} for tapped indicator
  const [animClose, setAnimClose] = useState(null);
  const [playerBank, setPlayerBank] = useState(100);
  const [aiBank, setAiBank] = useState(100);
  const [playerPoints, setPlayerPoints] = useState(0);
  const [aiPoints, setAiPoints] = useState(0);
  const [roundIndex, setRoundIndex] = useState(0);
  const [roundLog, setRoundLog] = useState([]);
  const [phase, setPhase] = useState("reacting");
  const [timer, setTimer] = useState(15);
  const [closeTimer, setCloseTimer] = useState(0); // counts down the remaining "candle still closing" time after reaction window ends
  const [selectedDir, setSelectedDir] = useState(null);
  const [selectedRisk, setSelectedRisk] = useState(10);
  const [selectedRR, setSelectedRR] = useState(1);
  const [submitted, setSubmitted] = useState(false);
  const [flashMsg, setFlashMsg] = useState(null);
  const [countdownVal, setCountdownVal] = useState(3);

  // ─── PLAYBACK STATE ──────────────────────────────────────────────────────
  const [activeIsReaction, setActiveIsReaction] = useState(false); // is the forming candle the scored one?
  const [breathing, setBreathing] = useState(false); // brief still moment right before a reaction candle opens
  const [contextDurMs, setContextDurMs] = useState(5000); // animation budget for the current context candle
  const [contextRemaining, setContextRemaining] = useState(0); // context candles left before the reaction candle

  const timerRef = useRef(null);
  const closeIntervalRef = useRef(null); // separate interval for the "closing" phase countdown — must not share timerRef
  const animRef = useRef(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const timerAtSubmit = useRef(reactionSecs);
  const initPrimOffset = useRef(0); // tracks where the match session started
  const submittedRef = useRef(false); // mirrors submitted state for use inside useCallback
  const timerStartedRef = useRef(false); // guards against resolving on a stale timer===0 from the previous round
  const closeTimerStartedRef = useRef(false); // same guard, but for the "closing" phase countdown
  const closingGuardTimeoutRef = useRef(null);
  const contextTimeoutRef = useRef(null); // drives the context-candle playback chain
  const contextRemainingRef = useRef(0);  // context candles left in the current block, including the one forming
  const contextRunningRef = useRef(false); // guards against double-starting the playback chain

  // ─── STATE MIRROR REFS ───────────────────────────────────────────────────
  // resolveRound previously read these values directly from the closure of a
  // useCallback, which could be stale by the time it actually fired (especially
  // right at round transitions). Mirroring every value into a ref and reading
  // ONLY from refs inside resolveRound guarantees it always sees the current,
  // correct values no matter when the timer/interval calls it.
  const activeCandleRef = useRef(null); activeCandleRef.current = activeCandle;
  const selectedDirRef  = useRef(null); selectedDirRef.current  = selectedDir;
  const selectedRiskRef = useRef(10);   selectedRiskRef.current = selectedRisk;
  const selectedRRRef   = useRef(1);    selectedRRRef.current   = selectedRR;
  const histCandlesRef  = useRef([]);   histCandlesRef.current  = histCandles;
  const reactionSecsRef = useRef(15);   reactionSecsRef.current = reactionSecs;
  const candleDurationRef = useRef(20); candleDurationRef.current = candleDurationSecs;
  const playerBankRef   = useRef(100);  playerBankRef.current   = playerBank;
  const aiBankRef       = useRef(100);  aiBankRef.current       = aiBank;
  const playerPointsRef = useRef(0);    playerPointsRef.current = playerPoints;
  const aiPointsRef     = useRef(0);    aiPointsRef.current     = aiPoints;
  const roundIndexRef   = useRef(0);    roundIndexRef.current   = roundIndex;
  const totalRoundsRef  = useRef(5);    totalRoundsRef.current  = totalRounds;
  const roundLogRef     = useRef([]);   roundLogRef.current     = roundLog;
  const primOffsetRef   = useRef(0);    primOffsetRef.current   = primOffset;
  const activeTFObjRef  = useRef(null); activeTFObjRef.current  = activeTFObj;
  const activeInstRef   = useRef("NQ"); activeInstRef.current   = activeInst;
  const sess30sRef      = useRef([]);   sess30sRef.current      = sess30s;
  const modeRef         = useRef("ghost"); modeRef.current      = mode;
  const screenRef       = useRef("home"); screenRef.current      = screen;
  const rewardWalletRef = useRef(initialWallet); rewardWalletRef.current = rewardWallet;
  const onMatchSavedRef = useRef(onMatchSaved);  onMatchSavedRef.current = onMatchSaved;

  const buildDisplay = useCallback((sess, offset, primTF, vtf) => {
    const primBars = barsFor(primTF.id);
    if (!vtf || vtf === primTF.id) {
      const hist = aggregate(sess.slice(0,offset), primTF.id).slice(-39);
      const active = aggregate(sess.slice(offset, offset+primBars), primTF.id)[0] || null;
      return {hist, active, subCandles:[], activeSubCandle:null};
    }
    const viewBars = barsFor(vtf);
    if (viewBars < primBars) {
      // Zoom in: context TF history + completed sub-candles + active sub-candle
      const ctxHist = aggregate(sess.slice(0,offset), vtf).slice(-35);
      const allSubs = aggregate(sess.slice(offset, offset+primBars), vtf);
      // All but the last are "completed" sub-candles; the last is forming
      const completedSubs = allSubs.slice(0, -1);
      const formingSub = allSubs[allSubs.length-1] || null;
      return {hist: ctxHist, active: null, subCandles: completedSubs, activeSubCandle: formingSub};
    }
    return {hist: aggregate(sess.slice(0, offset+primBars), vtf).slice(-39), active:null, subCandles:[], activeSubCandle:null};
  }, []);

  // hideActive: during the breath pause the just-closed context candle is already in
  // history, but the reaction candle has not opened yet — the chart sits still.
  const applyDisplay = useCallback((sess, offset, primTF, vtf, hideActive=false) => {
    const {hist, active, subCandles: sc, activeSubCandle: asc} = buildDisplay(sess, offset, primTF, vtf);
    setHistCandles(hist);
    setActiveCandle(hideActive ? null : active);
    setSubCandles(sc);
    setActiveSubCandle(hideActive ? null : asc);
  }, [buildDisplay]);

  useEffect(() => {
    if (!sess30s.length || !activeTFObj) return;
    applyDisplay(sess30s, primOffset, activeTFObj, viewTF, breathing);
  }, [viewTF, sess30s, primOffset, activeTFObj, breathing, applyDisplay]);

  // FIX: smooth animation — gentle sine wave, continues after submission
  // Stops only when activeCandle is set to null (after result)
  useEffect(() => {
    clearInterval(animRef.current);
    if (!activeCandle || screen !== "battle") {
      setAnimClose(null);
      return;
    }
    const open = activeCandle.open;
    const range = Math.abs(activeCandle.high - activeCandle.low) || 1;
    const targetDelta = activeCandle.close - open;
    const startTime = Date.now();
    // A reaction candle drifts on a long 28s ramp and never fully arrives — its real
    // close is only revealed when the round resolves. A context candle has to complete
    // inside its allotted playback budget, so it ramps to 100% and its wobble damps out
    // as it goes, landing exactly on the true close right as the next candle opens.
    const rampSecs    = activeIsReaction ? 28 : Math.max(contextDurMs / 1000, 0.2);
    const maxProgress = activeIsReaction ? 0.93 : 1;
    setAnimClose(open);
    animRef.current = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000;
      const progress = Math.min(elapsed / rampSecs, maxProgress);
      const base = open + targetDelta * progress;
      const settle = activeIsReaction ? 1 : Math.max(0, 1 - progress);
      const osc = range * 0.055 * Math.sin(elapsed * 1.1) * settle;
      const noise = (Math.random() - 0.5) * range * 0.018 * settle;
      setAnimClose(+(base + osc + noise).toFixed(2));
    }, 120);
    return () => clearInterval(animRef.current);
  }, [activeCandle, screen, activeIsReaction, contextDurMs]);

  const startBattle = useCallback(() => {
    const primBars = barsFor(tfObj.id);
    // The session has to cover the whole playback sequence, not just the reaction
    // candles: 39 candles of pre-match history, a lead-in block, every reaction
    // candle, and a context block between each pair of them.
    const seqCandles = 39 + CONTEXT_CANDLES_BETWEEN + selCount + (selCount - 1) * CONTEXT_CANDLES_BETWEEN;
    const sess = genSession30s(selInst, primBars * (seqCandles + 10) + 20);
    const initOff = primBars * 39; // 39 candles of history exist before the match starts
    setSess30s(sess);
    setPrimOffset(initOff);
    initPrimOffset.current = initOff;
    setActiveTFObj(tfObj);
    setActiveWinObj(winObj);
    setActiveInst(selInst);
    setTotalRounds(selCount);
    setReactionSecs(winObj.seconds);
    setCandleDurationSecs(tfObj.candleDuration); // full real-time round length, matches lobby's Match Duration card
    setViewTF(null);
    applyDisplay(sess, initOff, tfObj, null);
    setPlayerBank(100); setAiBank(100);
    setPlayerPoints(0); setAiPoints(0);
    setRoundIndex(0); setRoundLog([]);
    // The match opens on a lead-in block of context candles rather than dropping the
    // player straight onto a decision — same block that plays between every round.
    setPhase("context"); setTimer(winObj.seconds); setCloseTimer(0);
    contextRemainingRef.current = CONTEXT_CANDLES_BETWEEN;
    contextRunningRef.current = false;
    clearTimeout(contextTimeoutRef.current);
    setActiveIsReaction(false);
    setBreathing(false);
    setContextRemaining(CONTEXT_CANDLES_BETWEEN);
    setContextDurMs(contextCandleMs(tfObj.candleDuration, CONTEXT_CANDLES_BETWEEN));
    timerAtSubmit.current = winObj.seconds;
    setSelectedDir(null); setSelectedRisk(10); setSelectedRR(1);
    setSubmitted(false); setAnimClose(null);
    submittedRef.current = false;
    setScreen("countdown");
  }, [tfObj, winObj, selCount, selInst, applyDisplay]);

  useEffect(() => {
    if (screen !== "countdown") return;
    setCountdownVal(3); let c = 3;
    const t = setInterval(() => { c--; setCountdownVal(c); if (c<=0){clearInterval(t);setScreen("battle");} }, 1000);
    return () => clearInterval(t);
  }, [screen]);

  // ─── PRICE ACTION PLAYBACK DRIVER ────────────────────────────────────────
  // Walks the chart through one block of context candles, then hands control to the
  // reaction phase. Each candle animates for its own budget, the last two slowing as
  // the decision point approaches, then a flat breath pause before the reaction
  // candle opens. Nothing here touches scoring, bankroll or the round timers — it
  // only advances primOffset, which is what the chart already renders from.
  useEffect(() => {
    if (screen !== "battle" || phase !== "context") return;
    if (contextRunningRef.current) return; // chain already walking this block
    contextRunningRef.current = true;

    const step = () => {
      if (screenRef.current !== "battle") return;
      const remaining = contextRemainingRef.current;

      if (remaining <= 0) {
        // Block finished. Hold the chart still for a beat — the last context candle is
        // already in history — then open the reaction candle and start the round.
        setBreathing(true);
        setActiveIsReaction(true);
        contextTimeoutRef.current = setTimeout(() => {
          if (screenRef.current !== "battle") return;
          contextRunningRef.current = false;
          setBreathing(false);
          setPhase("reacting");
        }, BREATH_PAUSE_MS);
        return;
      }

      const durMs = contextCandleMs(candleDurationRef.current, remaining);
      setContextDurMs(durMs);
      setContextRemaining(remaining);
      contextTimeoutRef.current = setTimeout(() => {
        if (screenRef.current !== "battle") return;
        // This candle just closed: it rolls into history and the next one opens.
        contextRemainingRef.current = remaining - 1;
        setPrimOffset(o => o + barsFor(activeTFObjRef.current.id));
        step();
      }, durMs);
    };

    step();
    return () => {
      clearTimeout(contextTimeoutRef.current);
      contextRunningRef.current = false;
    };
  }, [phase, screen]);

  // Leaving the battle screen mid-playback must not leave a timeout chain running.
  useEffect(() => () => {
    clearTimeout(contextTimeoutRef.current);
    clearTimeout(closingGuardTimeoutRef.current);
    clearInterval(timerRef.current);
    clearInterval(closeIntervalRef.current);
    clearInterval(animRef.current);
  }, []);

  useEffect(() => {
    if (screen !== "battle" || phase !== "reacting") return;
    // Mark that a fresh timer has now started for this round — the resolve-trigger
    // effect below uses this guard to ignore any leftover timer===0 reading from
    // the PREVIOUS round that might still be visible for one render cycle.
    timerStartedRef.current = false;
    setTimer(reactionSecs);
    timerAtSubmit.current = reactionSecs;
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      timerStartedRef.current = true; // confirms at least one real tick has happened
      setTimer(t => { if (t<=1){clearInterval(timerRef.current);return 0;} return t-1; });
    }, 1000);
    // Also flag as started on the very next tick of the event loop so a round with
    // reactionSecs already at risk of hitting 0 via stale state doesn't loop forever —
    // this just guards the FIRST render right after phase flips to "reacting".
    const guardTimeout = setTimeout(() => { timerStartedRef.current = true; }, 50);
    return () => { clearInterval(timerRef.current); clearTimeout(guardTimeout); };
  }, [phase, screen, roundIndex, reactionSecs]);

  // When the reaction window ends (timer hits 0), the round does NOT resolve yet.
  // It transitions to a "closing" phase that runs out the REMAINDER of the full
  // candle duration in real time — this is what makes a 5-minute match actually
  // take 5 minutes, matching the lobby's Match Duration promise, regardless of how
  // short the reaction window itself is.
  useEffect(() => {
    if (timer===0 && phase==="reacting" && screen==="battle" && timerStartedRef.current) {
      const remainder = Math.max(0, candleDurationSecs - reactionSecs);
      if (remainder <= 0) {
        // Edge case: candleDuration equals reactionSecs exactly — resolve immediately
        resolveRound();
        return;
      }
      // IMPORTANT: use a SEPARATE interval ref (closeIntervalRef) for this phase.
      // Using the shared timerRef here caused a freeze — when phase flips away from
      // "reacting", the reacting-phase effect's cleanup fires and clears timerRef,
      // which would destroy this brand-new interval moments after creating it,
      // permanently freezing the closing countdown.
      setPhase("closing");
      setCloseTimer(remainder);
      closeTimerStartedRef.current = false;
      clearInterval(closeIntervalRef.current);
      closeIntervalRef.current = setInterval(() => {
        closeTimerStartedRef.current = true;
        setCloseTimer(t => { if (t<=1){clearInterval(closeIntervalRef.current);return 0;} return t-1; });
      }, 1000);
      const guardTimeout = setTimeout(() => { closeTimerStartedRef.current = true; }, 50);
      closingGuardTimeoutRef.current = guardTimeout;
    }
  }, [timer, phase, screen, candleDurationSecs, reactionSecs]);

  // Once the "closing" countdown finishes, NOW the round actually resolves.
  useEffect(() => {
    if (closeTimer===0 && phase==="closing" && screen==="battle" && closeTimerStartedRef.current) {
      clearTimeout(closingGuardTimeoutRef.current);
      clearInterval(closeIntervalRef.current);
      resolveRound();
    }
  }, [closeTimer, phase, screen]);

  const computeWinner = (pPts, aPts, pB, aB, log) => {
    const pC=log.filter(r=>r.playerCorrect).length, aC=log.filter(r=>r.aiCorrect).length;
    const pS=log.reduce((a,r)=>a+r.playerReactionSecs,0), aS=log.reduce((a,r)=>a+r.aiReactionSecs,0);
    // PRIMARY: total points (correctness + speed tier per round)
    if (pPts>aPts) return {winner:"player",reason:"points"};
    if (aPts>pPts) return {winner:"opponent",reason:"points"};
    // Tiebreaker 1: bankroll
    if (pB>aB) return {winner:"player",reason:"bankroll"};
    if (aB>pB) return {winner:"opponent",reason:"bankroll"};
    // Tiebreaker 2: accuracy
    if (pC>aC) return {winner:"player",reason:"accuracy"};
    if (aC>pC) return {winner:"opponent",reason:"accuracy"};
    // Tiebreaker 3: cumulative speed
    if (pS<aS) return {winner:"player",reason:"speed"};
    if (aS<pS) return {winner:"opponent",reason:"speed"};
    return {winner:"tie",reason:"tie"};
  };

  const resolveRound = useCallback(() => {
    if (phaseRef.current !== "reacting" && phaseRef.current !== "closing") return;
    clearInterval(timerRef.current);
    clearInterval(closeIntervalRef.current);
    setPhase("resolving");
    // Animation keeps running — do NOT clear animRef here.
    // This phase is brief now: it's just the moment the candle visually snaps to its
    // real close right as the timer hits 0 — there is no artificial delay anymore.

    // Read EVERYTHING from refs, not from closure variables — refs are always current,
    // even if this callback instance is "stale" relative to the latest render.
    const resolved       = activeCandleRef.current;
    if (!resolved) { setPhase("reacting"); return; } // safety: nothing to resolve, bail cleanly
    const curSelectedDir = selectedDirRef.current;
    const curSubmitted   = submittedRef.current;
    const curRisk        = selectedRiskRef.current;
    const curRRIdx       = selectedRRRef.current;
    const curHist        = histCandlesRef.current;
    const curReactSecs   = reactionSecsRef.current;
    const curPlayerBank  = playerBankRef.current;
    const curAiBank      = aiBankRef.current;
    const curPlayerPts   = playerPointsRef.current;
    const curAiPts       = aiPointsRef.current;
    const curRoundIndex  = roundIndexRef.current;
    const curTotalRounds = totalRoundsRef.current;
    const curRoundLog    = roundLogRef.current;
    const curPrimOffset  = primOffsetRef.current;
    const curTFObj       = activeTFObjRef.current;
    const curInst        = activeInstRef.current;
    const curSess30s     = sess30sRef.current;
    const curMode        = modeRef.current;

    const actualDir = resolved.green ? "green" : "red";
    const playerMissed = !curSelectedDir && !curSubmitted;
    const pDir = curSelectedDir || "missed";
    const pRR = RR_OPTIONS[curRRIdx];
    const ai = aiReact(curHist, curReactSecs);
    const aiRR = RR_OPTIONS[ai.rrIdx];
    const pRiskRaw = Math.min(curRisk, curPlayerBank);
    const pRisk = playerMissed ? 0 : pRiskRaw; // no risk was ever placed on a missed round
    const aRisk = Math.min(ai.risk, curAiBank);
    const pCorrect = !playerMissed && pDir === actualDir;
    const aiCorrect = ai.direction === actualDir;

    // Speed: seconds USED = windowSecs - timerAtSubmit (captured the moment Lock In was pressed)
    // Missed = used the full window as the penalty value
    const pReactionSecs = curSubmitted
      ? +(curReactSecs - timerAtSubmit.current).toFixed(1)
      : +curReactSecs.toFixed(1);
    const aiReactionSecs = +ai.reactionSecs.toFixed(1);

    // Commitment order: whoever used FEWER seconds reacted earlier in real time.
    // A missed round never counts as "reacting first" — you can't claim the first-mover
    // advantage by never reacting at all. On an exact tie (rare), neither player gets
    // the first-mover bonus — both are treated as second to avoid an arbitrary coin flip.
    const playerReactedFirst = !playerMissed && pReactionSecs < aiReactionSecs;
    const aiReactedFirst     = aiReactionSecs < pReactionSecs;

    // Points: Axis 1 (commitment order, max 1.0) + Axis 2 (speed tier, max 1.0) = max 2.0/round.
    // Wrong or missed = 0 on both axes.
    const pPts = calcRoundPoints(pCorrect, pReactionSecs, curReactSecs, playerMissed, playerReactedFirst);
    const aPts = calcRoundPoints(aiCorrect, aiReactionSecs, curReactSecs, false, aiReactedFirst);

    // Stop animation and reveal actual close immediately — no artificial delay
    clearInterval(animRef.current);
    setActiveCandle(null);

    // Bankroll change: missing a round costs NOTHING — like not taking a trade,
    // the money simply stays in your pocket. Only an actual WRONG guess costs the
    // risked amount. A correct guess still pays out normally.
    const pCh = playerMissed ? 0 : (pCorrect ? +(pRisk*pRR.multiplier) : -(pRisk));
    const aCh = aiCorrect ? +(aRisk*aiRR.multiplier) : -(aRisk);
    const newP = Math.max(0, curPlayerBank+pCh);
    const newA = Math.max(0, curAiBank+aCh);
    const newPPts = curPlayerPts + pPts;
    const newAPts = curAiPts + aPts;
    setPlayerBank(newP); setAiBank(newA);
    setPlayerPoints(newPPts); setAiPoints(newAPts);
    setFlashMsg({text:playerMissed?"MISSED — $0":pCorrect?`CORRECT ▲ +${pPts.toFixed(2)}pt`:"WRONG ▼", color:playerMissed?T.dim:pCorrect?T.teal:T.orange});

    const entry = {round:curRoundIndex+1, playerDir:pDir, playerRisk:pRisk, playerRRIdx:curRRIdx, playerCorrect:pCorrect, playerReactionSecs:pReactionSecs, playerPoints:pPts, playerReactedFirst, aiDir:ai.direction, aiRisk:aRisk, aiRRIdx:ai.rrIdx, aiCorrect, aiReactionSecs, aiPoints:aPts, aiReactedFirst, actualDir};
    const newRoundLog = [...curRoundLog, entry];
    setRoundLog(newRoundLog);

    setTimeout(() => {
      setFlashMsg(null);
      const next = curRoundIndex + 1;
      if (next >= curTotalRounds || newP<=0 || newA<=0) {
        const snapshot = {
          sess30s: curSess30s,
          startOffset: initPrimOffset.current,
          primBars: barsFor(curTFObj.id),
          totalRounds: newRoundLog.length,
          tfObj: curTFObj,
          inst: curInst,
          log: newRoundLog,
        };
        setMatchSnapshot(snapshot);

        // ─── RECORD MATCH TO HISTORY + REWARD WALLET ───────────────────────
        const { winner } = computeWinner(newPPts, newAPts, newP, newA, newRoundLog);
        const pCorrectCount = newRoundLog.filter(r=>r.playerCorrect).length;
        const accuracy = newRoundLog.length ? Math.round((pCorrectCount/newRoundLog.length)*100) : 0;
        const avgSpeed = newRoundLog.length ? +(newRoundLog.reduce((a,r)=>a+r.playerReactionSecs,0)/newRoundLog.length).toFixed(1) : 0;
        const now = new Date();
        const historyEntry = {
          id: `${Date.now()}`,
          ts: now.getTime(),
          dateLabel: now.toLocaleDateString('default',{month:'short',day:'numeric'}),
          mode: curMode,
          instrument: curInst,
          tfLabel: curTFObj.label,
          totalRounds: newRoundLog.length,
          result: winner, // "player" | "opponent" | "tie"
          playerPoints: newPPts,
          aiPoints: newAPts,
          playerBank: newP,
          aiBank: newA,
          accuracy,
          avgSpeed,
          snapshot,
        };
        setMatchHistory(h => [...h, historyEntry]);
        const newWallet = curMode === "reward"
          ? +(rewardWalletRef.current + newPPts).toFixed(2)
          : rewardWalletRef.current;
        if (curMode === "reward") {
          setRewardWallet(newWallet);
        }
        // Persist to Firestore / localStorage (fire-and-forget, handled by parent)
        if (onMatchSavedRef.current) onMatchSavedRef.current(historyEntry, newWallet);

        setScreen("result");
        return;
      }
      const primBars = barsFor(curTFObj.id);
      const newOff = curPrimOffset + primBars;
      setPrimOffset(newOff);
      setViewTF(null);
      setSubCandles([]);
      setActiveSubCandle(null);
      applyDisplay(curSess30s, newOff, curTFObj, null);
      setRoundIndex(next);
      setSelectedDir(null); setSelectedRisk(10); setSelectedRR(1);
      setSubmitted(false);
      submittedRef.current = false;
      timerAtSubmit.current = curReactSecs;
      setCloseTimer(0);
      // Rather than dropping straight onto the next decision, let the market breathe:
      // play a fresh block of context candles up to the next reaction candle.
      contextRemainingRef.current = CONTEXT_CANDLES_BETWEEN;
      contextRunningRef.current = false;
      setActiveIsReaction(false);
      setBreathing(false);
      setContextRemaining(CONTEXT_CANDLES_BETWEEN);
      setContextDurMs(contextCandleMs(curTFObj.candleDuration, CONTEXT_CANDLES_BETWEEN));
      setPhase("context");
    }, 1800);
  }, [applyDisplay]);

  // Locking in a reaction NO LONGER triggers resolution immediately.
  // It only records the chosen direction and the timer value at this moment.
  // The round still plays out for the FULL window duration in real time —
  // this preserves the timeout's true length regardless of how fast the player reacts.
  const handleSubmit = () => {
    if (submittedRef.current || !selectedDir) return;
    if (phaseRef.current !== "reacting") return; // no locking in during context playback
    timerAtSubmit.current = timer;
    submittedRef.current = true;
    setSubmitted(true);
    // Timer keeps running — do NOT clear timerRef or call resolveRound here
  };

  const timerPct = (timer/reactionSecs)*100;
  const timerColor = timer<=3?T.orange:timer<=Math.floor(reactionSecs*0.35)?"#f0a030":T.teal;
  const isClosing = phase==="closing"; // candle's reaction window ended, waiting out the rest of its real-time duration
  const isResolving = phase==="resolving" || isClosing; // hides reaction controls during both phases
  const isContext = phase==="context"; // context candles playing — controls visible but inert
  const closeTimerPct = candleDurationSecs>reactionSecs ? (closeTimer/(candleDurationSecs-reactionSecs))*100 : 0;
  const allViewTabs = activeTFObj ? [activeTFObj.id, ...activeTFObj.contextViews] : [];

  const css = `
    @keyframes fadeIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}}
    @keyframes slideUp{from{opacity:0;transform:translate(-50%,-42%)}to{opacity:1;transform:translate(-50%,-50%)}}
    @keyframes slideUpSheet{from{opacity:0;transform:translateY(30px)}to{opacity:1;transform:translateY(0)}}
    *{box-sizing:border-box;margin:0;padding:0;}
    body{background:${T.bg};}
    button{cursor:pointer;transition:all 0.15s ease;font-family:inherit;}
    button:hover:not(:disabled){filter:brightness(1.18);}
    button:active:not(:disabled){transform:translateY(1px);}
    ::-webkit-scrollbar{width:3px;height:3px;}
    ::-webkit-scrollbar-thumb{background:${T.line};border-radius:2px;}
  `;

  const handleNav = (id) => {
    if (id === "rewards") setScreen("home");
    else setScreen("profile"); // ranking + match history both live on the profile screen for now
  };

  // ─── HOME ─────────────────────────────────────────────────────────────────
  if (screen === "home") {
    return (
      <>
        <style>{css}</style>
        <HomeScreen
          profile={profile}
          rewardWallet={rewardWallet}
          history={matchHistory}
          selectedMode={mode}
          onPickMode={(m)=>setMode(m)}
          onFindMatch={()=>{ setScreen("lobby"); }}
          onShowCashInfo={()=>setShowCashInfo(true)}
          onOpenSettings={()=>setShowSettings(true)}
          onOpenProfile={()=>setScreen("profile")}
          onNav={handleNav}
        />
        {showCashInfo && <CashComingSoonSheet onClose={()=>setShowCashInfo(false)}/>}
        {showSettings && <SettingsSheet profile={profile} demoMode={demoMode} onSignOut={onSignOut} onClose={()=>setShowSettings(false)}/>}
      </>
    );
  }

  // ─── PROFILE ──────────────────────────────────────────────────────────────
  if (screen === "profile") {
    return (
      <>
        <style>{css}</style>
        <ProfileScreen
          history={matchHistory}
          rewardWallet={rewardWallet}
          onBack={()=>setScreen("home")}
          onNav={handleNav}
          onOpenMatch={(h)=>{
            if (!h.snapshot) return; // old entry whose snapshot was pruned to save space
            setMatchSnapshot(h.snapshot);
            setReviewViewTF(h.snapshot.tfObj.id);
            setReviewPopup(null);
            setReviewBackTo("profile");
            setScreen("review");
          }}
        />
      </>
    );
  }

  if (screen==="countdown") return (
    <div style={{minHeight:"100vh",background:T.bg,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",fontFamily:FONT}}>
      <style>{css}</style>
      <div style={{textAlign:"center"}}>
        <ModeBadge mode={mode}/>
        <div style={{fontSize:11,letterSpacing:5,color:T.teal,margin:"16px 0 24px",textTransform:"uppercase",opacity:0.7}}>Battle Starting</div>
        <div style={{fontSize:110,fontWeight:800,color:T.teal,lineHeight:1,animation:"pulse 1s ease infinite",fontFamily:MONO}}>{countdownVal}</div>
        <div style={{color:T.muted,marginTop:14,fontSize:13}}>{activeInst} · {activeTFObj?.label} · {totalRounds} candles</div>
        <div style={{color:T.muted,fontSize:12,marginTop:4}}>React in {activeWinObj?.seconds}s · {activeWinObj?.difficulty}</div>
      </div>
    </div>
  );

  if (screen==="battle") {
    const playerPct = playerBank+aiBank>0?(playerBank/(playerBank+aiBank))*100:50;
    return (
      <div style={{minHeight:"100vh",background:T.bg,color:T.white,fontFamily:FONT,display:"flex",flexDirection:"column",maxWidth:520,margin:"0 auto"}}>
        <style>{css}</style>
        {flashMsg && (
          <div style={{position:"fixed",top:"44%",left:"50%",transform:"translate(-50%,-50%)",background:"#080d18ee",border:`2px solid ${flashMsg.color}`,borderRadius:14,padding:"16px 44px",zIndex:100,backdropFilter:"blur(16px)",animation:"slideUp 0.2s ease"}}>
            <div style={{fontSize:24,fontWeight:900,color:flashMsg.color,letterSpacing:2,textAlign:"center"}}>{flashMsg.text}</div>
          </div>
        )}
        <div style={{padding:"12px 14px",flex:1,overflowY:"auto"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
            <button onClick={()=>setScreen("lobby")} style={{background:"none",border:"none",color:T.muted,fontSize:20,padding:"4px 8px"}}>←</button>
            <div style={{display:"flex",alignItems:"center",gap:6}}>
              <Wordmark size={12}/>
              <ModeBadge mode={mode} size="small"/>
              <span style={{fontSize:10,color:T.dim,background:T.card,border:`1px solid ${T.line}`,borderRadius:6,padding:"2px 7px",fontWeight:700}}>{activeInst}</span>
              <span style={{fontSize:10,color:T.dim,background:T.card,border:`1px solid ${T.line}`,borderRadius:6,padding:"2px 7px",fontWeight:700}}>{activeTFObj?.label}</span>
            </div>
            <div style={{fontSize:11,color:T.dim,background:T.card,border:`1px solid ${T.line}`,borderRadius:8,padding:"4px 10px",fontFamily:MONO}}>{roundIndex+1}/{totalRounds}</div>
          </div>

          <div style={{marginBottom:8}}>
            <div style={{display:"flex",justifyContent:"space-between",marginBottom:5,fontSize:13}}>
              <span style={{color:T.teal,fontWeight:800,fontFamily:MONO}}>YOU: ${playerBank.toFixed(0)}</span>
              <span style={{color:T.orange,fontWeight:800,fontFamily:MONO}}>OPP: ${aiBank.toFixed(0)}</span>
            </div>
            <div style={{height:5,background:T.line,borderRadius:3,overflow:"hidden"}}>
              <div style={{height:"100%",width:`${playerPct}%`,background:T.teal,borderRadius:3,transition:"width 0.5s ease"}}/>
            </div>
          </div>

          {/* Live points — primary scoring metric, updates each round */}
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8,background:T.card,border:`1px solid ${T.line}`,borderRadius:8,padding:"7px 10px"}}>
            <div style={{display:"flex",alignItems:"center",gap:5}}>
              <span style={{fontSize:9,color:T.muted,letterSpacing:1,textTransform:"uppercase"}}>Points</span>
              <span style={{fontSize:14,fontWeight:800,color:T.teal,fontFamily:MONO}}>{playerPoints.toFixed(2)}</span>
            </div>
            <div style={{fontSize:9,color:T.muted,flex:1,textAlign:"center",padding:"0 8px"}}>1st+right=1pt · 2nd+right=0.5pt · +speed bonus</div>
            <div style={{display:"flex",alignItems:"center",gap:5}}>
              <span style={{fontSize:14,fontWeight:800,color:T.orange,fontFamily:MONO}}>{aiPoints.toFixed(2)}</span>
              <span style={{fontSize:9,color:T.muted,letterSpacing:1,textTransform:"uppercase"}}>Opp</span>
            </div>
          </div>

          <div style={{display:"flex",gap:5,marginBottom:8}}>
            {Array.from({length:totalRounds}).map((_,i)=>{
              const l=roundLog[i];
              const bg=!l?(i===roundIndex?`${T.teal}40`:T.line):l.playerCorrect?T.teal:T.orange;
              return <div key={i} style={{flex:1,height:3,borderRadius:2,background:bg,transition:"background 0.3s"}}/>;
            })}
          </div>

          <div style={{display:"flex",gap:4,marginBottom:6,overflowX:"auto",paddingBottom:2}}>
            {allViewTabs.map(tf=>{
              const isPrim = tf===activeTFObj?.id;
              const isAct = (!viewTF&&isPrim)||viewTF===tf;
              return <button key={tf} onClick={()=>setViewTF(isPrim?null:tf)} style={{padding:"6px 12px",borderRadius:8,flexShrink:0,border:`1px solid ${isAct?T.teal:isPrim?`${T.teal}40`:T.line}`,background:isAct?`${T.teal}18`:isPrim?`${T.teal}08`:T.card,color:isAct?T.teal:isPrim?`${T.teal}80`:T.muted,fontWeight:700,fontSize:11}}>{tf}{isPrim?" ★":""}</button>;
            })}
          </div>

          {viewTF && viewTF!==activeTFObj?.id && (
            <div style={{fontSize:10,color:T.dim,marginBottom:5,textAlign:"center"}}>
              Viewing <span style={{color:T.teal}}>{viewTF}</span> sub-candles inside current <span style={{color:T.teal}}>{activeTFObj?.id} ★</span>
            </div>
          )}

          <div style={{marginBottom:7}}>
            <BattleChart historyCandles={histCandles} activeCandle={activeCandle} animClose={animClose} subCandles={subCandles} activeSubCandle={activeSubCandle} showReactMarker={activeIsReaction}/>
          </div>

          {(() => {
            // Full match timer: total real-time duration of the match minus time elapsed so far.
            // Each round always consumes its full candleDurationSecs in real time — the reaction
            // window is just the first portion of it, followed by the "closing" wait — so total
            // match seconds = candleDurationSecs * totalRounds. This matches exactly what the
            // lobby's Match Duration card promised before the match started.
            // Context playback is additive bonus time, so the match clock holds steady
            // through it — it only ever counts reaction-candle time, exactly what the
            // lobby's Match Duration card promised.
            const totalMatchSecs = candleDurationSecs * totalRounds;
            const elapsedInCurrentRound = isContext
              ? 0
              : isClosing
              ? reactionSecs + (Math.max(0, candleDurationSecs-reactionSecs) - closeTimer)
              : (reactionSecs - timer);
            const elapsedSecs = (roundIndex * candleDurationSecs) + elapsedInCurrentRound;
            const remainingSecs = Math.max(0, totalMatchSecs - elapsedSecs);
            const mm = Math.floor(remainingSecs / 60);
            const ss = Math.round(remainingSecs % 60);
            const matchTimeLabel = mm > 0 ? `${mm}m ${ss}s` : `${ss}s`;
            return (
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
                <div style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:8,padding:"4px 12px"}}>
                  <span style={{fontSize:17,fontWeight:800,color:T.white,fontFamily:MONO}}>{matchTimeLabel}</span>
                </div>
                {isContext && <div style={{fontSize:22,fontWeight:800,color:T.muted,fontFamily:MONO}}>—</div>}
                {!isResolving && !isContext && <div style={{fontSize:22,fontWeight:800,color:timerColor,fontFamily:MONO}}>{timer}s</div>}
                {isClosing && <div style={{fontSize:22,fontWeight:800,color:T.dim,fontFamily:MONO}}>{closeTimer}s</div>}
              </div>
            );
          })()}

          <div style={{height:3,background:T.line,borderRadius:2,overflow:"hidden",marginBottom:10}}>
            {isContext
              ? <div style={{height:"100%",width:"100%",background:T.line,borderRadius:2}}/>
              : !isResolving
              ? <div style={{height:"100%",width:`${timerPct}%`,background:timerColor,borderRadius:2,transition:"width 1s linear,background 0.3s"}}/>
              : isClosing
                ? <div style={{height:"100%",width:`${closeTimerPct}%`,background:T.dim,borderRadius:2,transition:"width 1s linear"}}/>
                : <div style={{height:"100%",width:"100%",background:T.orange,borderRadius:2,animation:"pulse 0.6s ease infinite"}}/>
            }
          </div>

          {isContext && (
            <div style={{fontSize:11,color:T.muted,marginBottom:10,textAlign:"center"}}>
              Watching price action…
              <span style={{display:"block",fontSize:10,color:T.muted,marginTop:2,opacity:0.75}}>
                Your candle opens in {Math.max(contextRemaining, 1)} {contextRemaining === 1 ? "candle" : "candles"}
              </span>
            </div>
          )}

          {!isResolving && !isContext && !submitted && (
            <div style={{fontSize:11,color:T.dim,marginBottom:10,textAlign:"center"}}>
              Candle open — <span style={{color:timerColor,fontWeight:700}}>{timer}s</span> to react — <strong style={{color:T.sub}}>Green or Red?</strong>
              <span style={{display:"block",fontSize:10,color:T.muted,marginTop:2}}>React faster to earn more speed points ⚡</span>
            </div>
          )}

          {isClosing && !submitted && (
            <div style={{fontSize:11,color:T.dim,marginBottom:10,textAlign:"center"}}>
              Reaction window closed — candle still forming for <span style={{fontWeight:700}}>{closeTimer}s</span> more
            </div>
          )}

          {phase==="resolving" && (
            <div style={{background:T.card,border:`1px solid ${T.orange}28`,borderRadius:10,padding:14,textAlign:"center",marginBottom:12}}>
              <div style={{color:T.orange,fontWeight:800,marginBottom:4,fontSize:13,animation:"pulse 1s ease infinite"}}>Candle closed</div>
              <div style={{fontSize:11,color:T.muted}}>
                {selectedDir
                  ? <>Reaction: <span style={{color:selectedDir==="green"?T.teal:T.orange,fontWeight:700}}>{selectedDir==="green"?"▲ GREEN":"▼ RED"}</span>
                    {submitted && <span style={{color:T.teal,marginLeft:8}}>⚡ {(reactionSecs-timerAtSubmit.current).toFixed(0)}s used</span>}</>
                  : <span style={{color:T.dim,fontWeight:700}}>⏱ Time expired — round missed</span>
                }
              </div>
            </div>
          )}

          {!isResolving && !submitted && (
            // During context playback the controls stay in place so the layout never
            // jumps, but they are dimmed and inert until the reaction candle opens.
            <div style={{animation:"fadeIn 0.3s ease",opacity:isContext?0.3:1,pointerEvents:isContext?"none":"auto",transition:"opacity 0.3s ease"}} aria-hidden={isContext}>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:10}}>
                <button onClick={()=>setSelectedDir("green")} disabled={isContext} style={{padding:"16px",borderRadius:10,border:`2px solid ${selectedDir==="green"?T.teal:T.line}`,background:selectedDir==="green"?`${T.teal}12`:T.card,color:selectedDir==="green"?T.teal:T.muted,fontWeight:900,fontSize:15,boxShadow:selectedDir==="green"?T.glow:"none"}}>▲ GREEN</button>
                <button onClick={()=>setSelectedDir("red")} disabled={isContext} style={{padding:"16px",borderRadius:10,border:`2px solid ${selectedDir==="red"?T.orange:T.line}`,background:selectedDir==="red"?`${T.orange}12`:T.card,color:selectedDir==="red"?T.orange:T.muted,fontWeight:900,fontSize:15,boxShadow:selectedDir==="red"?`0 0 14px ${T.orange}40`:"none"}}>▼ RED</button>
              </div>
              <div style={{marginBottom:10}}>
                <SectionLabel>Risk Amount</SectionLabel>
                <div style={{display:"flex",gap:5}}>
                  {RISK_OPTIONS.map(r=><button key={r} onClick={()=>setSelectedRisk(r)} disabled={isContext} style={{flex:1,padding:"9px 2px",borderRadius:8,border:`1px solid ${selectedRisk===r?T.teal:T.line}`,background:selectedRisk===r?`${T.teal}14`:T.card,color:selectedRisk===r?T.teal:T.muted,fontWeight:700,fontSize:11,fontFamily:MONO}}>${r}</button>)}
                </div>
              </div>
              <div style={{marginBottom:12}}>
                <SectionLabel>Risk : Reward</SectionLabel>
                <div style={{display:"flex",gap:5}}>
                  {RR_OPTIONS.map((rr,i)=><button key={i} onClick={()=>setSelectedRR(i)} disabled={isContext} style={{flex:1,padding:"9px 4px",borderRadius:8,border:`1px solid ${selectedRR===i?T.teal:T.line}`,background:selectedRR===i?`${T.teal}14`:T.card,color:selectedRR===i?T.teal:T.muted,fontWeight:700,fontSize:11,textAlign:"center"}}><div style={{fontFamily:MONO}}>{rr.label}</div><div style={{fontSize:9,marginTop:2,fontFamily:MONO,color:selectedRR===i?`${T.teal}60`:T.line}}>+${selectedRisk*rr.multiplier}</div></button>)}
                </div>
              </div>
              <button onClick={handleSubmit} disabled={!selectedDir || isContext} style={{width:"100%",padding:"15px",borderRadius:10,border:selectedDir&&!isContext?`1.5px solid ${T.teal}`:`1px solid ${T.line}`,background:selectedDir&&!isContext?`${T.teal}0c`:T.card,color:selectedDir&&!isContext?T.white:T.muted,fontWeight:800,fontSize:14,letterSpacing:2,boxShadow:selectedDir&&!isContext?T.glow:"none"}}>
                LOCK IN REACTION
              </button>
            </div>
          )}

          {phase!=="resolving" && submitted && (
            <div style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:10,padding:14,textAlign:"center"}}>
              <div style={{color:T.teal,fontWeight:800,marginBottom:6,fontSize:14}}>Reaction Locked ✓</div>
              <div style={{display:"flex",justifyContent:"center",gap:10,fontSize:12,color:T.dim,flexWrap:"wrap"}}>
                <span style={{color:selectedDir==="green"?T.teal:T.orange,fontWeight:700}}>{selectedDir==="green"?"▲ GREEN":"▼ RED"}</span>
                <span>·</span><span>Risk ${selectedRisk}</span>
                <span>·</span><span>{RR_OPTIONS[selectedRR].label}</span>
                <span>·</span><span style={{color:T.teal}}>Win +${selectedRisk*RR_OPTIONS[selectedRR].multiplier}</span>
                <span>·</span><span style={{color:T.teal}}>⚡ {(reactionSecs-timerAtSubmit.current).toFixed(0)}s used</span>
              </div>
              <div style={{color:T.muted,fontSize:11,marginTop:8}}>
                Waiting for candle to close — <span style={{color:isClosing?T.dim:timerColor,fontWeight:700}}>{isClosing?closeTimer:timer}s</span> remaining
              </div>
            </div>
          )}

          <RoundTable log={roundLog}/>
        </div>
      </div>
    );
  }

  if (screen==="result") {
    const {winner,reason} = computeWinner(playerPoints,aiPoints,playerBank,aiBank,roundLog);
    const pw=winner==="player", isTie=winner==="tie";
    const pC=roundLog.filter(r=>r.playerCorrect).length, aC=roundLog.filter(r=>r.aiCorrect).length;
    const pS=roundLog.reduce((a,r)=>a+r.playerReactionSecs,0), aS=roundLog.reduce((a,r)=>a+r.aiReactionSecs,0);
    const acc=roundLog.length>0?Math.round((pC/roundLog.length)*100):0;
    const net=playerBank-100;
    const rt={points:"Won by Points",bankroll:"Won by Bankroll",accuracy:"Won by Accuracy",speed:"Won by Speed ⚡",tie:"Perfect Tie"}[reason];
    const rx={
      points:pw?`You scored ${playerPoints.toFixed(2)} pts vs opponent's ${aiPoints.toFixed(2)} pts.`:`Opponent scored ${aiPoints.toFixed(2)} pts vs your ${playerPoints.toFixed(2)} pts.`,
      bankroll:pw?`Points tied. You finished $${playerBank.toFixed(0)} vs $${aiBank.toFixed(0)}.`:`Points tied. Opponent finished $${aiBank.toFixed(0)} vs your $${playerBank.toFixed(0)}.`,
      accuracy:pw?`Points and bankroll tied. You had ${pC} correct vs ${aC}.`:`Points and bankroll tied. Opponent had ${aC} correct vs your ${pC}.`,
      speed:pw?`Everything tied. You reacted in ${pS.toFixed(1)}s vs opponent's ${aS.toFixed(1)}s.`:`Everything tied. Opponent reacted in ${aS.toFixed(1)}s vs your ${pS.toFixed(1)}s.`,
      tie:"All tiebreakers tied. True draw.",
    }[reason];
    const titleColor = pw?T.teal:isTie?T.white:T.orange;
    const titleText = pw?"You Win":isTie?"Tie Game":"You Lose";

    return (
      <div style={{minHeight:"100vh",background:T.bg,color:T.white,fontFamily:FONT,maxWidth:520,margin:"0 auto",paddingBottom:96}}>
        <style>{css}</style>
        <div style={{animation:"fadeIn 0.5s ease",padding:"14px 16px 0"}}>
          {/* Header: rematch icon · result title · home icon */}
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:18}}>
            <button onClick={startBattle} aria-label="Rematch"
              style={{width:52,height:52,borderRadius:"50%",border:`2px solid ${T.white}`,background:"transparent",display:"flex",alignItems:"center",justifyContent:"center"}}>
              <IconRematch/>
            </button>
            <div style={{textAlign:"center"}}>
              <div style={{fontSize:32,fontWeight:900,color:titleColor,letterSpacing:1,textShadow:pw?`0 0 20px ${T.teal}50`:"none"}}>{titleText}</div>
              <div style={{marginTop:4,display:"inline-block",background:pw?`${T.teal}10`:`${T.orange}10`,border:`1px solid ${pw?T.teal:T.orange}30`,borderRadius:20,padding:"2px 12px",fontSize:10,color:pw?T.teal:T.orange,fontWeight:700,letterSpacing:1,textTransform:"uppercase"}}>{rt}</div>
            </div>
            <button onClick={()=>setScreen("home")} aria-label="Home"
              style={{width:52,height:52,borderRadius:"50%",border:`2px solid ${T.white}`,background:"transparent",display:"flex",alignItems:"center",justifyContent:"center"}}>
              <IconHome/>
            </button>
          </div>

          <div style={{textAlign:"center",marginBottom:14}}>
            <ModeBadge mode={mode} size="small"/>
            <span style={{color:T.muted,fontSize:11,marginLeft:8}}>{activeInst} · {activeTFObj?.label} · {totalRounds} candles · {activeWinObj?.seconds}s window</span>
            {mode==="reward" && (
              <div style={{color:T.teal,fontSize:11,marginTop:6,fontWeight:700}}>+{playerPoints.toFixed(2)} added to your Reward Balance</div>
            )}
          </div>

          {/* Points — primary scoreline */}
          <div style={{display:"flex",gap:8,marginBottom:10}}>
            {[{l:"Your Points",v:playerPoints.toFixed(2),h:pw,c:T.teal},{l:"Opp Points",v:aiPoints.toFixed(2),h:!pw&&!isTie,c:T.white}].map((s,i)=>(
              <div key={i} style={{flex:1,background:T.card,border:`1px solid ${s.h?`${T.teal}50`:T.line}`,borderRadius:12,padding:"16px 10px",textAlign:"center",boxShadow:s.h?T.glow:"none"}}>
                <div style={{fontSize:10,color:T.muted,marginBottom:4,letterSpacing:2,textTransform:"uppercase"}}>{s.l}</div>
                <div style={{fontSize:28,fontWeight:800,color:i===0?T.teal:T.sub,fontFamily:MONO}}>{s.v}</div>
                <div style={{fontSize:10,color:T.muted,marginTop:2}}>max {(roundLog.length*2).toFixed(0)} pts</div>
              </div>
            ))}
          </div>

          {/* Bankroll — still tracked and shown */}
          <div style={{display:"flex",gap:8,marginBottom:10}}>
            {[{l:"Your Bank",v:`$${playerBank.toFixed(0)}`,s:`${net>=0?"+":""}$${net.toFixed(0)}`,sc:net>=0?T.teal:T.orange},{l:"Opp Bank",v:`$${aiBank.toFixed(0)}`,s:`${(aiBank-100)>=0?"+":""}$${(aiBank-100).toFixed(0)}`,sc:(aiBank-100)>=0?T.teal:T.orange}].map((s,i)=>(
              <div key={i} style={{flex:1,background:T.card,border:`1px solid ${T.line}`,borderRadius:12,padding:"12px 10px",textAlign:"center"}}>
                <div style={{fontSize:9,color:T.muted,marginBottom:3,letterSpacing:2,textTransform:"uppercase"}}>{s.l}</div>
                <div style={{fontSize:18,fontWeight:800,color:T.white,fontFamily:MONO}}>{s.v}</div>
                <div style={{fontSize:10,color:s.sc,marginTop:1,fontWeight:700,fontFamily:MONO}}>{s.s}</div>
              </div>
            ))}
          </div>

          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:6,marginBottom:10}}>
            {[
              {l:"Your Speed", v:`${pS.toFixed(1)}s`, s:`of ${(activeWinObj?.seconds||reactionSecs)*roundLog.length}s`, c:pS<aS?T.teal:T.white},
              {l:"Your Acc",   v:`${acc}%`,          s:`${pC}/${roundLog.length}`,                                    c:T.white},
              {l:"Opp Acc",    v:`${roundLog.length>0?Math.round((aC/roundLog.length)*100):0}%`, s:`${aC}/${roundLog.length}`, c:T.white},
              {l:"Opp Speed",  v:`${aS.toFixed(1)}s`, s:`of ${(activeWinObj?.seconds||reactionSecs)*roundLog.length}s`, c:aS<pS?T.teal:T.white},
            ].map((s,i)=>(
              <div key={i} style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:10,padding:"10px 6px",textAlign:"center"}}>
                <div style={{fontSize:8,color:T.muted,marginBottom:4,letterSpacing:1,textTransform:"uppercase"}}>{s.l}</div>
                <div style={{fontSize:16,fontWeight:800,color:s.c,fontFamily:MONO}}>{s.v}</div>
                <div style={{fontSize:9,color:T.muted,marginTop:2}}>{s.s}</div>
              </div>
            ))}
          </div>

          <div style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:10,padding:"12px 14px",marginBottom:12}}>
            <div style={{fontSize:10,color:T.muted,fontWeight:700,letterSpacing:2,textTransform:"uppercase",marginBottom:5}}>How the winner was decided</div>
            <div style={{fontSize:12,color:T.dim,lineHeight:1.6}}><span style={{color:T.sub,fontWeight:700}}>{rt}</span> — {rx}</div>
          </div>

          <RoundTable log={roundLog}/>

          <button onClick={()=>{setReviewViewTF("1m");setReviewPopup(null);setReviewBackTo("result");setScreen("review");}}
            style={{width:"100%",marginTop:16,padding:"15px",borderRadius:12,border:`1.5px solid ${T.teal}`,background:"transparent",color:T.teal,fontWeight:800,fontSize:14,cursor:"pointer",letterSpacing:0.5,boxShadow:`0 0 14px ${T.teal}25`}}>
            View Chart Review
          </button>
        </div>
        <BottomNav active="history" onNav={handleNav}/>
      </div>
    );
  }

  // ─── REVIEW SCREEN ──────────────────────────────────────────────────────
  if (screen==="review") {
    const snap = matchSnapshot;

    return (
      <div style={{minHeight:"100vh",background:T.bg,color:T.white,fontFamily:FONT,display:"flex",flexDirection:"column",maxWidth:520,margin:"0 auto",paddingBottom:96}}>
        <style>{css}</style>

        {/* Header: rematch icon · title · home icon */}
        <div style={{padding:"14px 16px 10px",display:"flex",justifyContent:"space-between",alignItems:"center",borderBottom:`1px solid ${T.line}`,position:"sticky",top:0,background:"#080d18ee",backdropFilter:"blur(12px)",zIndex:10}}>
          <button onClick={()=>setScreen(reviewBackTo)} aria-label="Back"
            style={{width:46,height:46,borderRadius:"50%",border:`2px solid ${T.white}`,background:"transparent",display:"flex",alignItems:"center",justifyContent:"center"}}>
            <IconRematch size={20}/>
          </button>
          <div style={{textAlign:"center"}}>
            <div style={{fontSize:14,letterSpacing:2,color:T.teal,fontWeight:800}}>MATCH CHART REVIEW</div>
            <div style={{fontSize:10,color:T.muted}}>{snap?.inst} · {snap?.tfObj?.label} · {snap?.totalRounds} rounds</div>
          </div>
          <button onClick={()=>setScreen("home")} aria-label="Home"
            style={{width:46,height:46,borderRadius:"50%",border:`2px solid ${T.white}`,background:"transparent",display:"flex",alignItems:"center",justifyContent:"center"}}>
            <IconHome size={20}/>
          </button>
        </div>

        <div style={{padding:"14px 14px 40px",overflowY:"auto"}}>
          {/* Session timestamp */}
          {(() => {
            const now = new Date();
            const day = Math.floor(Math.random()*20)+1;
            const hour = Math.floor(Math.random()*6)+9; // 9am-3pm
            const min = Math.floor(Math.random()*4)*15; // :00 :15 :30 :45
            const sessionDate = `${now.toLocaleString('default',{month:'long'})} ${day}, ${now.getFullYear()}`;
            const sessionTime = `${hour}:${min===0?"00":min} ${hour<12?"AM":"PM"} EST`;
            return (
              <div style={{background:T.card,border:`1px solid ${T.line}`,borderRadius:10,padding:"10px 14px",marginBottom:12,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div>
                  <div style={{fontSize:10,color:T.muted,letterSpacing:2,textTransform:"uppercase",marginBottom:2}}>Session</div>
                  <div style={{fontSize:13,fontWeight:700,color:T.white}}>{sessionDate}</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{fontSize:10,color:T.muted,letterSpacing:2,textTransform:"uppercase",marginBottom:2}}>Time</div>
                  <div style={{fontSize:13,fontWeight:700,color:T.teal,fontFamily:MONO}}>{sessionTime}</div>
                </div>
              </div>
            );
          })()}

          {/* Legend */}
          <div style={{display:"flex",gap:16,marginBottom:10,alignItems:"center",flexWrap:"wrap"}}>
            <div style={{display:"flex",alignItems:"center",gap:5}}>
              <div style={{width:12,height:12,border:`1.5px solid ${T.teal}`,borderRadius:2,background:`${T.teal}0a`}}/>
              <span style={{fontSize:10,color:T.muted}}>Reacted candle</span>
            </div>
            <div style={{display:"flex",alignItems:"center",gap:5}}>
              <span style={{fontSize:11,color:T.teal}}>▲</span>
              <span style={{fontSize:10,color:T.muted}}>/ <span style={{color:T.orange}}>▼</span> Your direction · Tap to see details</span>
            </div>
          </div>

          {/* TF switcher — 1m/2m/3m/5m only for chart review */}
          <div style={{display:"flex",gap:6,marginBottom:8}}>
            {REVIEW_TFS.map(tf=>{
              const isAct = (reviewViewTF||"1m")===tf;
              const count = REVIEW_CANDLE_COUNTS[tf];
              return (
                <button key={tf} onClick={()=>setReviewViewTF(tf)}
                  style={{flex:1,padding:"8px 4px",borderRadius:8,border:`1px solid ${isAct?T.teal:T.line}`,background:isAct?`${T.teal}14`:T.card,color:isAct?T.teal:T.muted,fontWeight:700,fontSize:11,cursor:"pointer",textAlign:"center"}}>
                  <div>{tf}</div>
                  <div style={{fontSize:9,marginTop:2,color:isAct?`${T.teal}70`:T.line}}>{count}c</div>
                </button>
              );
            })}
          </div>
          <div style={{fontSize:10,color:T.muted,marginBottom:8,textAlign:"center"}}>
            {REVIEW_CANDLE_COUNTS[reviewViewTF||"1m"]} candles · 9:30 AM – 4:00 PM EST · swipe to explore
          </div>

          {/* Chart */}
          <div style={{marginBottom:10}}>
            <ReviewChart snapshot={snap} viewTF={reviewViewTF||"1m"} onPopup={setReviewPopup} activePopup={reviewPopup}/>
          </div>

          {/* Popup detail card */}
          {reviewPopup!==null && snap?.log[reviewPopup] && (()=>{
            const row = snap.log[reviewPopup];
            const pRR = RR_OPTIONS[row.playerRRIdx];
            const isMiss = row.playerDir === "missed";
            const pCh = isMiss ? 0 : (row.playerCorrect ? +(row.playerRisk*pRR.multiplier) : -(row.playerRisk));
            const pL = isMiss ? "$0" : (pCh>0?`+$${pCh}`:`-$${Math.abs(pCh)}`);
            return (
              <div style={{background:T.card,border:`1px solid ${isMiss?`${T.dim}30`:row.playerCorrect?`${T.teal}30`:`${T.orange}30`}`,borderRadius:12,padding:"14px 16px",marginBottom:12,position:"relative"}}>
                <button onClick={()=>setReviewPopup(null)} style={{position:"absolute",top:8,right:12,background:"none",border:"none",color:T.muted,fontSize:16,cursor:"pointer"}}>✕</button>
                <div style={{fontSize:10,color:T.muted,letterSpacing:2,textTransform:"uppercase",marginBottom:8}}>Round {reviewPopup+1} Detail</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"8px 16px"}}>
                  {[
                    {l:"Your Reaction", v: isMiss?"⏱ MISSED":row.playerDir==="green"?"▲ GREEN":"▼ RED", c: isMiss?T.dim:row.playerDir==="green"?T.teal:T.orange},
                    {l:"Result", v: isMiss?"NO TRADE TAKEN":(row.playerCorrect?"✓ CORRECT":"✗ WRONG"), c: isMiss?T.dim:(row.playerCorrect?T.teal:T.orange)},
                    {l:"Candle Closed", v: row.actualDir==="green"?"▲ GREEN":"▼ RED", c: row.actualDir==="green"?T.teal:T.orange},
                    {l:"Risk", v: isMiss?"$0 (no risk placed)":`$${row.playerRisk} · ${pRR.label}`, c:T.white},
                    {l:"P&L", v:pL, c:isMiss?T.dim:(pCh>=0?T.teal:T.orange)},
                    {l:"React Speed", v:isMiss?"—":`${row.playerReactionSecs}s used`, c:T.teal},
                    {l:"Points Earned", v:isMiss?"0.00 pts":`${(row.playerPoints||0).toFixed(2)} pts (${row.playerReactedFirst?"1st":"2nd"} to react)`, c:isMiss?T.dim:T.teal},
                  ].map((s,i)=>(
                    <div key={i}>
                      <div style={{fontSize:9,color:T.muted,letterSpacing:1,textTransform:"uppercase",marginBottom:2}}>{s.l}</div>
                      <div style={{fontSize:13,fontWeight:700,color:s.c}}>{s.v}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Round history table */}
          <RoundTable log={snap?.log||[]}/>
        </div>
        <BottomNav active="history" onNav={handleNav}/>
      </div>
    );
  }

  // ─── LOBBY (mode-specific match setup, mockup 2) ─────────────────────────
  const totalMatchSecs = tfObj.candleDuration * (selCount || 3);
  return (
    <div style={{minHeight:"100vh",background:T.bg,color:T.white,fontFamily:FONT,maxWidth:520,margin:"0 auto",paddingBottom:96}}>
      <style>{css}</style>

      {/* Header: back/profile icon · MATCH DURATION card · BANK ROLL card */}
      <div style={{padding:"20px 18px 4px",display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10}}>
        <button onClick={()=>setScreen("home")} style={{background:"none",border:"none",cursor:"pointer",padding:"6px 2px"}} aria-label="Back to home">
          <IconUserBack/>
        </button>
        <div style={{flex:1,maxWidth:180,background:T.card,border:`1.5px solid ${T.orange}70`,borderRadius:12,padding:"9px 14px",textAlign:"center"}}>
          <div style={{fontSize:10,color:T.orange,letterSpacing:2,fontWeight:800,textTransform:"uppercase",marginBottom:3}}>Match Duration</div>
          <div style={{fontSize:22,fontWeight:800,color:T.white,fontFamily:MONO,lineHeight:1}}>{formatDurationClock(totalMatchSecs)}</div>
        </div>
        <div style={{background:T.card,border:`1.5px solid ${T.teal}70`,borderRadius:12,padding:"9px 14px",textAlign:"center"}}>
          <div style={{fontSize:10,color:T.teal,letterSpacing:1,fontWeight:800,marginBottom:3}}>Bank Roll</div>
          <div style={{display:"flex",alignItems:"center",gap:7,justifyContent:"center"}}>
            <span style={{fontSize:17,fontWeight:800,color:T.white,fontFamily:MONO,lineHeight:1}}>$100.00</span>
            <IconCash/>
          </div>
        </div>
      </div>

      {/* Mode badge */}
      <div style={{textAlign:"center",margin:"10px 0 4px"}}>
        <ModeBadge mode={mode}/>
      </div>

      <div style={{padding:"8px 18px 20px"}}>
        {/* Instrument — big circles */}
        <div style={{marginBottom:20}}>
          <SectionLabel>Instrument</SectionLabel>
          <div style={{display:"flex",justifyContent:"space-between",gap:8}}>
            {INSTRUMENTS.map(ins=>{
              const active = selInst===ins;
              return (
                <button key={ins} onClick={()=>setSelInst(ins)}
                  style={{
                    width:78,height:78,borderRadius:"50%",cursor:"pointer",flexShrink:0,
                    border: active ? `4px solid ${T.teal}` : `1px solid ${T.line}`,
                    background:T.card,
                    boxShadow: active ? `0 0 18px ${T.teal}50` : "none",
                    color: active ? T.teal : `${T.teal}70`,
                    fontWeight:800,fontSize:17,fontFamily:MONO,letterSpacing:1,
                    display:"flex",alignItems:"center",justifyContent:"center",
                    transition:"all 0.2s ease",
                  }}>
                  {ins}
                </button>
              );
            })}
          </div>
        </div>

        {/* Timeframe */}
        <div style={{marginBottom:20}}>
          <SectionLabel>Timeframe</SectionLabel>
          <div style={{display:"flex",gap:6}}>{TIMEFRAMES.map((tf,i)=><OptionBtn key={tf.id} active={selTFIdx===i} onClick={()=>{setSelTFIdx(i);setSelWinIdx(0);}}>{tf.label}</OptionBtn>)}</div>
        </div>

        {/* Candles */}
        <div style={{marginBottom:22}}>
          <SectionLabel>Candles</SectionLabel>
          <div style={{display:"flex",gap:6}}>
            {CANDLE_COUNTS.map(n=>(
              <button key={n} onClick={()=>setSelCount(n)} style={{flex:1,padding:"13px 4px",borderRadius:10,cursor:"pointer",border:`1px solid ${selCount===n?T.teal:T.line}`,background:selCount===n?`${T.teal}10`:T.card,color:selCount===n?T.teal:T.muted,fontWeight:800,fontSize:14,fontFamily:MONO,boxShadow:selCount===n?T.glow:"none",transition:"all 0.15s"}}>{n}</button>
            ))}
          </div>
        </div>

        {/* Reaction window: HARD · TO REACT · EASY */}
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:24}}>
          {tfObj.windows.map((w,i)=>{
            const active = selWinIdx===i;
            const col = difficultyColor(w.difficulty);
            const isHard = w.difficulty==="Hard";
            return (
              <div key={i} style={{display:"contents"}}>
                <button onClick={()=>setSelWinIdx(i)}
                  style={{flex:1,display:"flex",alignItems:"center",justifyContent:"space-between",padding:"13px 16px",borderRadius:12,cursor:"pointer",
                          border:`1.5px solid ${active?col:T.line}`,background:active?`${col}0e`:T.card,
                          boxShadow:active?`0 0 14px ${col}40`:"none",transition:"all 0.15s"}}>
                  {isHard ? (
                    <>
                      <span style={{fontSize:14,fontWeight:900,color:active?col:T.muted,letterSpacing:1}}>HARD</span>
                      <span style={{fontSize:14,fontWeight:800,color:active?col:T.muted,fontFamily:MONO}}>{w.label}</span>
                    </>
                  ) : (
                    <>
                      <span style={{fontSize:14,fontWeight:800,color:active?col:T.muted,fontFamily:MONO}}>{w.label}</span>
                      <span style={{fontSize:14,fontWeight:900,color:active?col:T.muted,letterSpacing:1}}>EASY</span>
                    </>
                  )}
                </button>
                {i===0 && <span style={{fontSize:10,color:T.muted,letterSpacing:1,fontWeight:700,flexShrink:0}}>TO REACT</span>}
              </div>
            );
          })}
        </div>

        {/* Match Overview — six filled circles */}
        <div style={{borderTop:`1px solid ${T.line}`,paddingTop:14,marginBottom:24}}>
          <div style={{fontSize:11,color:T.muted,marginBottom:12}}>Match Overview</div>
          <div style={{display:"flex",justifyContent:"space-between",gap:4}}>
            {[
              {v:selInst, l:"Instrument"},
              {v:tfObj.id, l:"Time Frame"},
              {v:String(selCount||3), l:"Candles"},
              {v:winObj.label, l:"Reaction Window"},
              {v:winObj.difficulty.toUpperCase(), l:"Difficulty"},
              {v:`${tfObj.candleDuration}s`, l:"Per Candle"},
            ].map((o,i)=>(
              <div key={i} style={{display:"flex",flexDirection:"column",alignItems:"center",gap:7,flex:1,minWidth:0}}>
                <div style={{width:46,height:46,borderRadius:"50%",background:T.teal,color:"#06281f",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:900,fontSize:o.v.length>3?9.5:12,fontFamily:MONO,flexShrink:0,textAlign:"center",lineHeight:1}}>{o.v}</div>
                <div style={{fontSize:9.5,color:T.white,textAlign:"center",lineHeight:1.2}}>{o.l}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Find match CTA */}
        <button onClick={startBattle}
          style={{display:"block",width:"70%",margin:"0 auto 14px",padding:"15px",borderRadius:10,border:`1.5px solid ${T.teal}`,background:"transparent",color:T.white,fontWeight:800,fontSize:14,letterSpacing:2,cursor:"pointer",boxShadow:`0 0 14px ${T.teal}30`}}>
          FIND MATCH
        </button>

        <div style={{fontSize:11,color:T.muted,textAlign:"center"}}>
          {mode==="ghost"
            ? "Practice match — vs. computer, nothing carries over"
            : "Matched only against players with the exact same settings"}
        </div>
      </div>
      <BottomNav active="rewards" onNav={handleNav}/>
    </div>
  );
}
