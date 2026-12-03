'use client';

import Image from 'next/image';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  activeTally,
  canSpin,
  drawingLine,
  fallbackColor,
  formatShare,
  initials,
  landingRotation,
  layoutEqualSlices,
  memberWord,
  pointWord,
  withRanks,
} from '../lib/wins-format';
import { saveShareImage } from '../lib/wins-share';

const ADMIN_STORAGE = 'tssc-wins-admin-key';

const MONTH_NOTE = {
  '2026-12': 'Set yourself apart in 2027 by using AI as a sales pro: call recording reviews, data interpretation, follow ups, and more.',
};

const TIER_NOTES = {
  'Life Changer': 'A significant change in your life because of this community. A dream vacation, a new home, a new city, more time with your kids, a dream car, or a meaningful gift. Big milestones only.',
  'Record Breaker': '6 pts for any personal or team record. Your biggest day, month, deal, hour, or year.',
  'Offer Accepted': 'Congrats on the new offer. Share the details and game it for newer members.',
  'Commission Earned': 'Share the commission, the deal size, and how long it took.',
  'Community Assist': 'You helped another member achieve something wins-worthy.',
  'Interview Win': 'Crushing interviews, landing one with a dream offer, or making it to second or third rounds.',
  'Other': 'Any other win.',
};

const PRIZE_PHOTOS = {
  '2026-09': { src: '/images/wins-prizes/2026-09.webp', width: 680, height: 860, alt: 'Blue TSSC Ray-Ban Wayfarer sunglasses and case' },
  '2026-10': { src: '/images/wins-prizes/2026-10.webp', width: 730, height: 617, alt: '15.6 inch portable monitor extender' },
  '2026-11': { src: '/images/wins-prizes/2026-11.webp', width: 620, height: 945, alt: '72 by 40 rolling whiteboard and a Best Buy gift card' },
};

// Artist's color wheel, largest share first: primaries, secondaries, tertiaries,
// then further hues spaced into the gaps. Hexes stay vivid on the dark page.
const WHEEL_NAMED = [
  '#E5484D', // red
  '#F5C400', // yellow
  '#2563EB', // blue
  '#F59E0B', // orange
  '#17803F', // green
  '#7C3AED', // violet
  '#E4570E', // red-orange
  '#F6B429', // yellow-orange
  '#84B318', // yellow-green
  '#0F8F86', // blue-green
  '#4F46E5', // blue-violet
  '#DB2777', // red-violet
];

function restRotation(slices) {
  if (!slices.length) return 0;
  const two = Math.PI * 2;
  return ((-slices[0].sweep / 2) % two + two) % two;
}

function cryptoRandom() {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 150;
}

// After the 12 named hues, these fill the gaps around the spectrum.
const WHEEL_COLORS = [
  ...WHEEL_NAMED,
  '#37E6E3',
  '#37E652',
  '#D61CE3',
  '#1515AC',
  '#992929',
  '#6E2999',
  '#B8E637',
  '#4ED09A',
  '#A3721F',
  '#19C819',
  '#B12FAD',
  '#4EA7D0',
  '#295499',
  '#D08D4E',
  '#99296A',
  '#73D04E',
  '#E31C1F',
  '#54E31C',
  '#19C8B6',
  '#1C29E3',
  '#19C87C',
  '#BCB024',
  '#2482BC',
  '#5619C8',
  '#E31CAB',
  '#8A19C8',
  '#C8194A',
  '#AB43DB',
];

function shareSlices(month) {
  const tally = [...(month?.tally || [])]
    .filter((member) => member.points > 0)
    .sort((a, b) => b.points - a.points || String(a.name).localeCompare(String(b.name)));
  const colors = new Map();
  tally.forEach((member, index) => {
    colors.set(member.memberId, WHEEL_COLORS[index] || WHEEL_COLORS[WHEEL_COLORS.length - 1]);
  });
  const members = [];
  tally.forEach((member) => {
    const points = Math.max(0, Math.round(Number(member.points) || 0));
    for (let i = 0; i < points; i += 1) members.push(member);
  });
  return layoutEqualSlices(members).map((slice) => ({
    start: slice.start,
    end: slice.end,
    color: colors.get(slice.member.memberId),
  }));
}

function shareFilename(name, label) {
  const slug = (value) => String(value || '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  return `TSSC-Wins-${slug(name)}-${slug(label)}.png`;
}

function shareDetail(month, person, locked) {
  const tally = month?.tally || [];
  const member = tally.find((item) => item.name === person.name);
  const totalPoints = tally.reduce((sum, item) => sum + (Number(item.points) || 0), 0);
  return {
    name: person.name,
    avatarUrl: person.avatarUrl,
    monthLabel: month?.label || '',
    points: member?.points ?? person.points ?? 0,
    total: totalPoints,
    chips: (member?.breakdown || person.breakdown || []).map((item) => ({
      topic: item.topic,
      count: item.count,
    })),
    prize: month?.prize || '',
    locked,
    slices: shareSlices(month),
    filename: shareFilename(person.name, month?.label),
  };
}

function drawWheel(canvas, slices, colorById) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = canvas.clientWidth;
  if (!size) return;
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const radius = size / 2 - 3;

  if (!slices.length) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#141414';
    ctx.fill();
    ctx.strokeStyle = 'rgba(182,205,222,0.28)';
    ctx.lineWidth = 2;
    ctx.stroke();
    return;
  }

  const colorFor = (member) => colorById?.get(member.memberId) || WHEEL_NAMED[0];

  slices.forEach((slice) => {
    ctx.beginPath();
    if (slice.sweep >= Math.PI * 1.999) {
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    } else {
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, slice.start, slice.end);
      ctx.closePath();
    }
    ctx.fillStyle = colorFor(slice.member);
    ctx.fill();
  });

  if (slices.length > 1) {
    ctx.strokeStyle = 'rgba(8, 16, 24, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    slices.forEach((slice) => {
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(slice.start) * radius, cy + Math.sin(slice.start) * radius);
    });
    ctx.stroke();
  }

  const runs = [];
  slices.forEach((slice, index) => {
    const prev = runs[runs.length - 1];
    if (prev && prev.memberId === slice.member.memberId) {
      prev.to = index;
      prev.sweep += slice.sweep;
      return;
    }
    runs.push({
      memberId: slice.member.memberId,
      name: slice.member.name,
      from: index,
      to: index,
      sweep: slice.sweep,
    });
  });

  runs.forEach((run) => {
    const arc = run.sweep * radius * 0.68;
    if (arc < 36) return;
    const first = slices[run.from];
    const mid = first.start + run.sweep / 2;
    const color = colorFor(first.member);
    ctx.fillStyle = isLight(color) ? '#10202c' : '#f7f7f5';
    ctx.textBaseline = 'middle';
    if (run.sweep > Math.PI * 1.8) {
      ctx.font = '700 16px Montserrat, "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(run.name, cx, cy - radius * 0.55);
      return;
    }
    const fontPx = Math.max(11, Math.min(15, Math.round(arc * 0.16)));
    ctx.font = `700 ${fontPx}px Montserrat, "DM Sans", sans-serif`;
    const norm = ((mid % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const onLeft = norm > Math.PI / 2 && norm < (Math.PI * 3) / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(onLeft ? mid + Math.PI : mid);
    ctx.textAlign = onLeft ? 'left' : 'right';
    const place = radius * 0.73;
    const maxWidth = Math.max(28, arc * 0.9);
    let label = run.name;
    while (label.length > 1 && ctx.measureText(`${label}…`).width > maxWidth) {
      label = label.slice(0, -1);
    }
    if (label !== run.name) label = `${label}…`;
    if (ctx.measureText(label).width <= maxWidth) {
      ctx.fillText(label, onLeft ? -place : place, 0);
    }
    ctx.restore();
  });

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(182,205,222,0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();
}

function Avatar({ name, url, size = 44 }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  const letters = initials(name);
  const fontSize = Math.max(11, Math.round(size * 0.34));
  const showPhoto = Boolean(url) && !failed;

  return (
    <span className="wc-avatar-slot" style={{ width: size, height: size }}>
      <span
        className="wc-avatar wc-avatar--fallback"
        style={{ background: fallbackColor(name), fontSize }}
        aria-hidden={showPhoto}
      >
        {letters}
      </span>
      {showPhoto && (
        <img
          src={url}
          alt=""
          className="wc-avatar wc-avatar--photo"
          onError={() => setFailed(true)}
          decoding="async"
        />
      )}
    </span>
  );
}

function Chips({ items }) {
  if (!items?.length) return null;
  return (
    <ul className="wc-chips">
      {items.map((item) => {
        const label = item.topic;
        return (
          <li className="wc-chip" key={item.topic} title={`${item.topic} × ${item.count}`}>
            <span>{label}</span>
            <span className="wc-chip__pts">×{item.count}</span>
          </li>
        );
      })}
    </ul>
  );
}

function PrizePhoto({ month, className }) {
  const photo = PRIZE_PHOTOS[month];
  if (!photo) return null;
  return (
    <Image
      className={className}
      src={photo.src}
      alt={photo.alt}
      width={photo.width}
      height={photo.height}
    />
  );
}

function TallyList({ tally, total, absentIds }) {
  const rows = withRanks(tally);
  if (!rows.length) {
    return <p className="wc-empty">No wins posted for this month yet.</p>;
  }
  return (
    <ol className="wc-board">
      {rows.map((member) => {
        const out = absentIds?.has(member.memberId);
        return (
        <li
          className={`wc-row${member.rank === 1 ? ' wc-row--lead' : ''}${out ? ' wc-row--out' : ''}`}
          key={`${member.memberId}-${member.name}`}
        >
          <span className="wc-rank">{member.rank}</span>
          <Avatar name={member.name} url={member.avatarUrl} size={44} />
          <div className="wc-row__main">
            <div className="wc-row__name">
              {member.name}
              {out && <span className="wc-absent-tag">Not present</span>}
            </div>
            <Chips items={member.breakdown} />
          </div>
          <div className="wc-points">
            <span className="wc-points__num">{member.points}</span>
            <span className="wc-points__label">{pointWord(member.points)}</span>
            {total > 0 && (
              <span className="wc-points__share">{formatShare(member.points, total)}</span>
            )}
          </div>
        </li>
        );
      })}
    </ol>
  );
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function MoneyRain() {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const greens = ['#146b45', '#0e5a3a', '#1c7a50', '#0c4a32'];
    const bills = Array.from({ length: 54 }, (_, index) => {
      const burst = index < 20;
      const w = 26 + Math.random() * 16;
      return {
        x: burst ? width * (0.15 + Math.random() * 0.7) : Math.random() * width,
        y: burst ? height * (0.28 + Math.random() * 0.35) : Math.random() * height * 0.3 - 30,
        vx: burst ? (Math.random() - 0.5) * 14 : (Math.random() - 0.5) * 1.6,
        vy: burst ? -(2 + Math.random() * 8) : 1.4 + Math.random() * 2.4,
        g: burst ? 0.18 + Math.random() * 0.08 : 0.03 + Math.random() * 0.03,
        w,
        h: w * 0.46,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.16,
        color: greens[index % greens.length],
      };
    });

    const start = performance.now();
    let raf = 0;
    const tick = (now) => {
      const t = (now - start) / 1000;
      ctx.clearRect(0, 0, width, height);
      let alive = false;
      const fade = t < 0.15 ? t / 0.15 : Math.max(0, 1 - (t - 2.5) / 0.9);
      for (const bill of bills) {
        bill.vy += bill.g;
        bill.x += bill.vx;
        bill.y += bill.vy;
        bill.vx *= 0.992;
        bill.rot += bill.vr;
        if (fade <= 0 || bill.y > height + 60) continue;
        alive = true;
        ctx.save();
        ctx.translate(bill.x, bill.y);
        ctx.rotate(bill.rot);
        ctx.globalAlpha = fade;
        ctx.fillStyle = bill.color;
        roundRect(ctx, -bill.w / 2, -bill.h / 2, bill.w, bill.h, 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 246, 236, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#f4fbf6';
        ctx.font = `700 ${Math.max(10, Math.round(bill.h * 0.62))}px Montserrat, "DM Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', 0, 1);
        ctx.restore();
      }
      if (alive && t < 3.5) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="wc-bills" aria-hidden="true" />;
}

function Confetti() {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#b6cdde', '#7fa8c0', '#f7f7f5', '#ffffff', '#d5e5ef'];
    const bits = Array.from({ length: 70 }, () => ({
      x: width * (0.15 + Math.random() * 0.7),
      y: height * 0.42,
      vx: (Math.random() - 0.5) * 9,
      vy: -(3 + Math.random() * 7),
      g: 0.12 + Math.random() * 0.06,
      w: 6 + Math.random() * 6,
      h: 3 + Math.random() * 4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const start = performance.now();
    let raf = 0;
    const tick = (now) => {
      const t = (now - start) / 1000;
      ctx.clearRect(0, 0, width, height);
      const fade = t < 0.12 ? t / 0.12 : Math.max(0, 1 - (t - 1.8) / 0.7);
      let alive = false;
      for (const bit of bits) {
        bit.vy += bit.g;
        bit.x += bit.vx;
        bit.y += bit.vy;
        bit.rot += bit.vr;
        if (fade <= 0 || bit.y > height + 20) continue;
        alive = true;
        ctx.save();
        ctx.translate(bit.x, bit.y);
        ctx.rotate(bit.rot);
        ctx.globalAlpha = fade;
        ctx.fillStyle = bit.color;
        ctx.fillRect(-bit.w / 2, -bit.h / 2, bit.w, bit.h);
        ctx.restore();
      }
      if (alive && t < 2.8) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="wc-bills" aria-hidden="true" />;
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

export default function WinsChallenge({ data }) {
  const selectId = useId();
  const [months, setMonths] = useState(data.months);
  const spinMonths = useMemo(
    () => months.filter((month) => canSpin(month)),
    [months],
  );
  const initialMonth = spinMonths.some((month) => month.month === data.nowMonth)
    ? data.nowMonth
    : (spinMonths[0]?.month || data.nowMonth);

  const [monthKey, setMonthKey] = useState(initialMonth);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState(null);
  const [announce, setAnnounce] = useState('');
  const [billsOn, setBillsOn] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [adminReady, setAdminReady] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState('');
  const [tallyOpen, setTallyOpen] = useState(false);
  const [guestNotice, setGuestNotice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [respin, setRespin] = useState(false);
  const [shuffled, setShuffled] = useState(null);
  const [spins, setSpins] = useState([]);
  const [reveal, setReveal] = useState(null);
  const [editor, setEditor] = useState(null);
  const [editorError, setEditorError] = useState('');

  const spinningRef = useRef(false);
  const rotRef = useRef(0);
  const tokenRef = useRef(0);
  const rotorRef = useRef(null);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const dialogRef = useRef(null);
  const loginRef = useRef(null);
  const spinBtnRef = useRef(null);
  const adminRef = useRef(false);
  const spinRef = useRef(() => {});
  adminRef.current = admin;

  const selected = months.find((month) => month.month === monthKey) || null;
  const current = months.find((month) => month.month === data.nowMonth) || null;
  const pool = useMemo(() => activeTally(selected), [selected]);
  const segments = useMemo(() => {
    const list = [];
    for (const member of pool) {
      const points = Math.max(0, Math.round(Number(member.points) || 0));
      for (let i = 0; i < points; i += 1) list.push(member);
    }
    return list;
  }, [pool]);
  const ordered = shuffled && shuffled.length === segments.length ? shuffled : segments;
  const slices = useMemo(() => layoutEqualSlices(ordered), [ordered]);
  const colorById = useMemo(() => {
    const ranked = [...pool].sort((a, b) => {
      const byPoints = (Number(b.points) || 0) - (Number(a.points) || 0);
      if (byPoints) return byPoints;
      return String(a.name).localeCompare(String(b.name));
    });
    const map = new Map();
    ranked.forEach((member, index) => {
      map.set(member.memberId, WHEEL_COLORS[index] || WHEEL_COLORS[WHEEL_COLORS.length - 1]);
    });
    return map;
  }, [pool]);
  const total = pool.reduce((sum, member) => sum + member.points, 0);
  const selectedTotal = (selected?.tally || []).reduce((sum, member) => sum + member.points, 0);
  const currentTotal = (current?.tally || []).reduce((sum, member) => sum + member.points, 0);
  const history = useMemo(() => [...months].reverse(), [months]);
  const directory = useMemo(() => {
    const map = new Map();
    for (const month of data.months || []) {
      for (const member of month.tally || []) {
        const memberId = String(member.memberId || '');
        if (!memberId || map.has(memberId)) continue;
        map.set(memberId, {
          memberId,
          name: member.name,
          avatarUrl: member.avatarUrl,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [data.months]);
  const absentIds = useMemo(
    () => new Set((selected?.absent || []).map((person) => person.memberId)),
    [selected],
  );
  const currentAbsentIds = useMemo(
    () => new Set((current?.absent || []).map((person) => person.memberId)),
    [current],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return undefined;
    const draw = () => drawWheel(canvas, slices, colorById);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(stage);
    let cancel = false;
    document.fonts?.ready?.then(() => {
      if (!cancel) draw();
    });
    return () => {
      cancel = true;
      observer.disconnect();
    };
  }, [slices, colorById]);

  useLayoutEffect(() => {
    const rest = restRotation(slices);
    rotRef.current = rest;
    const el = rotorRef.current;
    if (!el) return;
    el.style.transition = 'none';
    el.style.transform = `rotate(${rest}rad)`;
  }, [monthKey, slices]);

  useEffect(() => {
    let cancel = false;
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('admin');
    const stored = window.localStorage.getItem(ADMIN_STORAGE);
    const key = fromQuery || stored;
    const stripKey = () => {
      const current = new URLSearchParams(window.location.search);
      if (!current.has('admin')) return;
      current.delete('admin');
      const next = current.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    };
    if (!key) {
      setAdmin(false);
      setAdminReady(true);
      return undefined;
    }
    fetch('/api/wins-challenge/admin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }).then((res) => {
      if (cancel) return;
      stripKey();
      if (res.ok) {
        window.localStorage.setItem(ADMIN_STORAGE, key);
        setAdmin(true);
        setAdminError('');
      } else {
        window.localStorage.removeItem(ADMIN_STORAGE);
        setAdmin(false);
        if (fromQuery) setAdminError('That key did not work.');
      }
      setAdminReady(true);
    }).catch(() => {
      if (cancel) return;
      stripKey();
      setAdmin(false);
      setAdminReady(true);
    });
    return () => { cancel = true; };
  }, []);

  useEffect(() => {
    if (!respin) return undefined;
    setRespin(false);
    spinRef.current();
    return undefined;
  }, [respin]);

  useEffect(() => {
    if (spinningRef.current || winner) return undefined;
    if (spinMonths.some((month) => month.month === monthKey)) return undefined;
    if (spinMonths[0]) setMonthKey(spinMonths[0].month);
    return undefined;
  }, [spinMonths, monthKey, winner]);

  useEffect(() => {
    if (!loginOpen) return undefined;
    const root = loginRef.current;
    root?.querySelector('input')?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setLoginOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !root) return;
      const nodes = [...root.querySelectorAll('button, input')];
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [loginOpen]);

  useEffect(() => {
    if (!guestNotice) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setGuestNotice(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [guestNotice]);

  useEffect(() => {
    if (!winner) {
      setBillsOn(false);
      return undefined;
    }
    setBillsOn(!prefersReducedMotion());
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const root = dialogRef.current;
    root?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        return;
      }
      if (event.key !== 'Tab' || !root) return;
      const nodes = [...root.querySelectorAll('button, a[href]')];
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
      spinBtnRef.current?.focus();
    };
  }, [winner]);

  async function downloadShare(detail) {
    if (sharing) return;
    setSharing(true);
    setShareError('');
    try {
      await saveShareImage(detail);
    } catch {
      setShareError('Could not save that image.');
    }
    setSharing(false);
  }

  function openReveal(month) {
    if (!month?.winner) return;
    setReveal({
      name: month.winner.name,
      avatarUrl: month.winner.avatarUrl,
      month: month.month,
      label: month.label,
      prize: month.prize || '',
    });
  }

  function openEditor(month) {
    const match = directory.find((member) => member.name === month.winner?.name);
    setEditorError('');
    setEditor({
      month: month.month,
      label: month.label,
      prize: month.prize || '',
      memberId: match?.memberId || '',
      hadWinner: Boolean(month.winner),
      currentName: month.winner?.name || '',
      query: '',
    });
  }

  async function saveAssignment({ monthKey, label, member, prize, hadWinner, currentName }) {
    if (saving || !data.storageReady) return;
    if (hadWinner && member && member.name !== currentName) {
      const ok = window.confirm(`Replace ${currentName} as the ${label} winner with ${member.name}?`);
      if (!ok) return;
    }
    setSaving(true);
    setEditorError('');
    setSaveError('');
    try {
      const res = await fetch('/api/wins-challenge/draw', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-wins-admin-key': window.localStorage.getItem(ADMIN_STORAGE) || '',
        },
        body: JSON.stringify({
          month: monthKey,
          action: 'assign',
          memberId: member?.memberId || '',
          prize,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = payload.error || 'Could not save that.';
        setEditorError(message);
        setSaveError(message);
        setSaving(false);
        return;
      }
      const drawing = payload.drawing || {};
      const savedPrize = typeof drawing.prize === 'string' && drawing.prize
        ? drawing.prize
        : prize;
      const savedWinner = drawing.assignedWinner || drawing.finalWinner;
      setMonths((prev) => prev.map((month) => {
        if (month.month !== monthKey) return month;
        const next = { ...month, prize: savedPrize || month.prize };
        if (savedWinner) {
          next.winner = {
            name: savedWinner.name,
            avatarUrl: savedWinner.avatarUrl,
            sourceUrl: null,
          };
          next.winnerSource = 'drawing';
        }
        return next;
      }));
      setSaving(false);
      setEditor(null);
      setWinner(null);
      if (savedWinner) {
        setReveal({
          name: savedWinner.name,
          avatarUrl: savedWinner.avatarUrl,
          month: monthKey,
          label,
          prize: savedPrize || '',
        });
      }
    } catch {
      setEditorError('Could not save that.');
      setSaving(false);
    }
  }

  async function signIn(event) {
    event.preventDefault();
    if (signingIn) return;
    setSigningIn(true);
    setAdminError('');
    try {
      const res = await fetch('/api/wins-challenge/admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: loginPassword }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.token) {
        setAdmin(false);
        setAdminError(payload.error || 'That login did not work.');
        setSigningIn(false);
        return;
      }
      window.localStorage.setItem(ADMIN_STORAGE, payload.token);
      setLoginPassword('');
      setAdmin(true);
      setAdminError('');
      setLoginOpen(false);
    } catch {
      setAdminError('That login did not work.');
    }
    setSigningIn(false);
  }

  function selectMonth(key) {
    if (spinningRef.current) return;
    setWinner(null);
    setShuffled(null);
    setMonthKey(key);
  }

  function shuffleWheel() {
    if (spinningRef.current || segments.length < 2) return;
    const next = segments.slice();
    for (let i = next.length - 1; i > 0; i -= 1) {
      const j = Math.floor(cryptoRandom() * (i + 1));
      const hold = next[i];
      next[i] = next[j];
      next[j] = hold;
    }
    setShuffled(next);
  }

  function groupWheel() {
    if (spinningRef.current) return;
    setShuffled(null);
  }

  function spin() {
    if (!adminRef.current) {
      if (!spinningRef.current) setGuestNotice(true);
      return;
    }
    if (spinningRef.current || !slices.length || !selected || selected.winner) return;
    const random = cryptoRandom;
    const slice = slices[Math.floor(random() * slices.length)];
    const member = slice.member;
    const reduced = prefersReducedMotion();
    const duration = reduced ? 0 : 5600 + Math.floor(random() * 1400);
    const { next } = landingRotation({
      currentRotation: rotRef.current,
      slice,
      random,
      minTurns: reduced ? 0 : 6,
      maxExtraTurns: reduced ? 0 : 2,
    });
    rotRef.current = next;
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    spinningRef.current = true;
    setSpinning(true);
    setWinner(null);

    const finish = () => {
      if (tokenRef.current !== token) return;
      spinningRef.current = false;
      setSpinning(false);
      setWinner(member);
      setSaveError('');
      setSpins((prev) => [...prev, {
        n: prev.length + 1,
        month: selected.month,
        label: selected.label,
        memberId: member.memberId,
        name: member.name,
        avatarUrl: member.avatarUrl,
      }]);
      setAnnounce(`${member.name}, ${selected.label}. ${member.points} ${pointWord(member.points)}.`);
    };

    const el = rotorRef.current;
    if (!el || duration === 0) {
      if (el) {
        el.style.transition = 'none';
        el.style.transform = `rotate(${next}rad)`;
      }
      finish();
      return;
    }

    const onEnd = (event) => {
      if (event.propertyName !== 'transform') return;
      el.removeEventListener('transitionend', onEnd);
      finish();
    };
    el.addEventListener('transitionend', onEnd);
    el.style.transition = `transform ${duration}ms cubic-bezier(0.12, 0.68, 0.04, 1)`;
    // Restart the transition if the rotor was previously un-transitioned.
    void el.offsetWidth;
    el.style.transform = `rotate(${next}rad)`;
  }
  spinRef.current = spin;

  async function record(action) {
    if (!winner || saving || !selected) return;
    setSaving(true);
    setSaveError('');
    try {
      const res = await fetch('/api/wins-challenge/draw', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-wins-admin-key': window.localStorage.getItem(ADMIN_STORAGE) || '',
        },
        body: JSON.stringify({
          month: selected.month,
          action,
          memberId: winner.memberId,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(payload.error || 'Could not save that.');
        setSaving(false);
        return;
      }
      const drawing = payload.drawing || { absent: [], finalWinner: null };
      const locked = drawing.finalWinner;
      setMonths((prev) => prev.map((month) => {
        if (month.month !== selected.month) return month;
        const next = { ...month, absent: drawing.absent || [] };
        if (locked) {
          next.winner = {
            name: locked.name,
            avatarUrl: locked.avatarUrl,
            sourceUrl: null,
          };
          next.winnerSource = 'drawing';
        }
        return next;
      }));
      setSaving(false);
      setWinner(null);
      if (locked) {
        setReveal({
          name: locked.name,
          avatarUrl: locked.avatarUrl,
          month: selected.month,
          label: selected.label,
          prize: (months.find((month) => month.month === selected.month)?.prize) || '',
        });
      }
      if (action === 'absent') setRespin(true);
    } catch {
      setSaveError('Could not save that.');
      setSaving(false);
    }
  }

  const wheelLabel = selected
    ? `Prize wheel for ${selected.label}, ${slices.length} slices, one per point`
    : 'Prize wheel';
  const showPastBoard = selected && current && selected.month !== current.month;
  let historyYear = '';

  return (
    <>
      <header className="wc-nav">
        <a href="/" aria-label="The Serial Sales Community, home">
          <img src="/images/logo-white-bg.png" alt="" className="wc-nav__logo" />
        </a>
        <p className="wc-nav__title">Wins Challenge</p>
        {adminReady && !admin && (
          <button type="button" className="wc-nav__signin" onClick={() => { setAdminError(''); setLoginOpen(true); }}>
            Admin Sign In
          </button>
        )}
      </header>

      <main className="wc-wrap">
        <p className="wc-sr" aria-live="polite">{announce}</p>

        <section className="wc-top" id="wheel">
            <div
              className="wc-stage"
              ref={stageRef}
              onClick={spin}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  spin();
                }
              }}
              role="button"
              tabIndex={0}
              aria-label={admin ? 'Spin the wheel' : 'The wheel. Sign in as an admin to spin.'}
            >
              <svg className="wc-pointer" viewBox="0 0 36 32" aria-hidden="true">
                <path d="M18 30 L2.5 6.5 Q18 0 33.5 6.5 Z" fill="#f7f7f5" stroke="#0c2230" strokeWidth="2.4" />
              </svg>
              <div className="wc-rotor" ref={rotorRef}>
                <canvas ref={canvasRef} role="img" aria-label={wheelLabel} />
              </div>
              <div className="wc-hub" aria-hidden="true">
                <span className="wc-hub__frame">
                  <img className="wc-hub__logo" src="/wins/tssc-logo.png" alt="" />
                </span>
              </div>
            </div>

            <p className="wc-wheel__meta">
              {pool.length} {memberWord(pool.length)} · {slices.length} {slices.length === 1 ? 'slice' : 'slices'}
            </p>
            <div className="wc-wheel__tools">
              <button
                type="button"
                className="wc-tool"
                onClick={shuffleWheel}
                disabled={spinning || segments.length < 2}
              >
                Shuffle
              </button>
              <button
                type="button"
                className="wc-tool"
                onClick={groupWheel}
                disabled={spinning || !shuffled}
              >
                Group
              </button>
            </div>
            <label className="wc-select-label" htmlFor={selectId}>Month</label>
            <select
              id={selectId}
              className="wc-select"
              value={spinMonths.some((month) => month.month === selected?.month) ? selected.month : ''}
              disabled={spinning || spinMonths.length === 0}
              onChange={(event) => selectMonth(event.target.value)}
            >
              {spinMonths.length === 0 && <option value="">No open month</option>}
              {spinMonths.map((month) => (
                <option key={month.month} value={month.month}>{month.label}</option>
              ))}
            </select>
            {!!selected?.absent?.length && (
              <p className="wc-offwheel">Off this spin: {selected.absent.map((person) => person.name).join(', ')}</p>
            )}

            {admin && (
              <button
                type="button"
                className="btn-brand wc-spin"
                onClick={spin}
                disabled={!adminReady || spinning || slices.length === 0 || !data.storageReady}
                ref={spinBtnRef}
              >
                {spinning ? 'Spinning' : slices.length && selected ? `Spin ${selected.label}` : 'Nothing to spin'}
              </button>
            )}
            {admin && !data.storageReady && (
              <p className="wc-save-error">Drawing storage is not configured.</p>
            )}
            {admin && spins.length > 0 && (
              <ol className="wc-spins" aria-label="Spins this session">
                {spins.map((spin) => (
                  <li className="wc-spins__item" key={`${spin.month}-${spin.n}`}>
                    <span className="wc-spins__n">{ordinal(spin.n)} spin</span>
                    <span className="wc-spins__who">
                      <Avatar name={spin.name} url={spin.avatarUrl} size={32} />
                      <span>{spin.name}</span>
                    </span>
                    <button
                      type="button"
                      className="wc-tool"
                      disabled={saving || !data.storageReady}
                      onClick={() => {
                        const month = months.find((item) => item.month === spin.month);
                        saveAssignment({
                          monthKey: spin.month,
                          label: spin.label,
                          member: spin,
                          prize: month?.prize || '',
                          hadWinner: Boolean(month?.winner),
                          currentName: month?.winner?.name || '',
                        });
                      }}
                    >
                      Assign as {spin.label} winner
                    </button>
                  </li>
                ))}
              </ol>
            )}
        </section>

        {showPastBoard && (
          <section className="wc-block" aria-label={`${selected.label} field`}>
            <h3 className="wc-h3">{selected.label} field</h3>
            <p className="wc-sub">
              No recorded winner. This is the board the wheel is using.
            </p>
            <TallyList tally={selected.tally} total={selectedTotal} absentIds={absentIds} />
          </section>
        )}

        {current?.prize && (
          <section className="wc-block wc-monthprize" id="prize">
            <span className="wc-eyebrow">{current.label}</span>
            <h2 className="wc-h2">This month&apos;s prize</h2>
            <p className="wc-monthprize__name">{current.prize}</p>
            {MONTH_NOTE[current.month] && (
              <p className="wc-sub">{MONTH_NOTE[current.month]}</p>
            )}
            <h3 className="wc-h3">How to enter</h3>
            <p className="wc-sub">Every win you post in the Wins Channel is an entry in the drawing at the end of the month.</p>
            <p className="wc-sub">Landing interviews, getting hired, quitting your old job, commission milestones. Anything to do with remote sales and this community counts.</p>
          </section>
        )}

        <section className="wc-block" id="tally">
          <button
            type="button"
            className="wc-tally__toggle"
            aria-expanded={tallyOpen}
            aria-controls="wc-tally-panel"
            onClick={() => setTallyOpen((open) => !open)}
          >
            <span className="wc-tally__label">
              <span className="wc-tally__title">Running tally</span>
              <span className="wc-tally__count">
                {(current?.tally || []).length} {(current?.tally || []).length === 1 ? 'entrant' : 'entrants'}
              </span>
            </span>
            <svg className={`wc-tally__chevron${tallyOpen ? ' is-open' : ''}`} viewBox="0 0 12 8" aria-hidden="true">
              <path d="M1 1.5 L6 6.5 L11 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
          <div id="wc-tally-panel" className={`wc-tally__panel${tallyOpen ? ' is-open' : ''}`}>
            <div>
              {data.updatedLabel && (
                <p className="wc-updated">Updated {data.updatedLabel}.</p>
              )}
              <h3 className="wc-h3">Point values</h3>
              <ul className="wc-legend">
                {data.tiers.map((tier) => (
                  <li className="wc-legend__item" key={tier.topic} title={`${tier.topic}, ${tier.points} points`}>
                    <span className="wc-legend__name">{tier.topic}</span>
                    <span className="wc-legend__pts">{tier.points}</span>
                  </li>
                ))}
              </ul>
              <ul className="wc-tiernotes">
                {data.tiers.map((tier) => (
                  <li key={tier.topic}>
                    <div className="wc-tiernotes__top">
                      <span className="wc-tiernotes__name">{tier.topic}</span>
                      <span className="wc-tiernotes__pts">{tier.points} {tier.points === 1 ? 'pt' : 'pts'}</span>
                    </div>
                    {TIER_NOTES[tier.topic] && <p>{TIER_NOTES[tier.topic]}</p>}
                  </li>
                ))}
              </ul>
              <TallyList tally={current?.tally || []} total={currentTotal} absentIds={currentAbsentIds} />
            </div>
          </div>
        </section>

        <section className="wc-block" id="history">
          <span className="wc-eyebrow">On the books</span>
          <h2 className="wc-h2">Winner history</h2>
          <p className="wc-sub">
            January 2025 through now. The prize sits with the month. If we never called a winner, it says Unknown.
          </p>
          <ol className="wc-hist">
            {history.map((month) => {
              const year = month.month.slice(0, 4);
              const showYear = year !== historyYear;
              historyYear = year;
              const card = (
                <>
                  <div className="wc-hist__when">
                    <span className="wc-hist__month">{month.label}</span>
                    {month.prize && <span className="wc-hist__prize">{month.prize}</span>}
                  </div>
                  {month.winner ? (
                    <span className="wc-hist__who">
                      <Avatar name={month.winner.name} url={month.winner.avatarUrl} size={40} />
                      <span>{month.winner.name}</span>
                    </span>
                  ) : (
                    <span className="wc-hist__unknown">Unknown</span>
                  )}
                </>
              );
              return [
                showYear ? <li key={year} className="wc-year">{year}</li> : null,
                <li key={month.month} className="wc-hist__item">
                  <div className={`wc-hist__card${admin ? ' wc-hist__card--admin' : ''}`}>
                    {month.winner ? (
                      <button type="button" className="wc-hist__open" onClick={() => openReveal(month)}>
                        {card}
                      </button>
                    ) : (
                      <div className="wc-hist__open">{card}</div>
                    )}
                    {admin && (
                      <button type="button" className="wc-hist__edit" onClick={() => openEditor(month)}>
                        Edit
                      </button>
                    )}
                  </div>
                  {drawingLine(month) && <p className="wc-drawlog">{drawingLine(month)}</p>}
                </li>,
              ];
            })}
          </ol>
        </section>
      </main>

      {guestNotice && (
        <div className="wc-notice" onClick={() => setGuestNotice(false)}>
          <div
            className="wc-notice__card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wc-guest-title"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="wc-notice__text" id="wc-guest-title">
              Only admins can spin the wheel. The winner is drawn live at the end of the month.
            </p>
            <div className="wc-notice__actions">
              <button type="button" className="btn-brand" onClick={() => setGuestNotice(false)}>OK</button>
              <button
                type="button"
                className="wc-notice__link"
                onClick={() => { setGuestNotice(false); setAdminError(''); setLoginOpen(true); }}
              >
                Admin sign in
              </button>
            </div>
          </div>
        </div>
      )}

      {loginOpen && (
        <div className="wc-modal" onClick={() => !signingIn && setLoginOpen(false)}>
          <form
            className="wc-modal__card wc-login"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wc-login-title"
            ref={loginRef}
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
            onSubmit={signIn}
          >
            <h2 className="wc-h2" id="wc-login-title">Admin Sign In</h2>
            <label className="wc-select-label" htmlFor={`${selectId}-password`}>Password</label>
            <input
              id={`${selectId}-password`}
              className="wc-field"
              type="password"
              name="password"
              autoComplete="current-password"
              value={loginPassword}
              onChange={(event) => setLoginPassword(event.target.value)}
              required
            />
            {adminError && <p className="wc-save-error">{adminError}</p>}
            <button className="btn-brand" type="submit" disabled={signingIn}>
              {signingIn ? 'Signing in' : 'Sign in'}
            </button>
          </form>
        </div>
      )}

      {reveal && (
        <div className="wc-reveal" onClick={() => setReveal(null)}>
          {!prefersReducedMotion() && <Confetti />}
          <div
            className="wc-reveal__card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wc-reveal-name"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
          >
            <p className="wc-eyebrow">Winner</p>
            <div className="wc-reveal__avatar">
              <Avatar name={reveal.name} url={reveal.avatarUrl} size={128} />
            </div>
            <h2 className="wc-reveal__name" id="wc-reveal-name">{reveal.name}</h2>
            <p className="wc-reveal__month">{reveal.label}</p>
            {reveal.prize && <p className="wc-reveal__prize">{reveal.prize}</p>}
            <PrizePhoto month={reveal.month} className="wc-reveal__photo" />
            <button
              type="button"
              className="wc-share"
              onClick={() => {
                const month = months.find((item) => item.month === reveal.month);
                if (month) downloadShare(shareDetail(month, reveal, true));
              }}
              disabled={sharing}
            >
              {sharing ? 'Preparing image' : 'Download share image'}
            </button>
            {shareError && <p className="wc-save-error">{shareError}</p>}
            <button type="button" className="btn-brand" onClick={() => setReveal(null)}>Close</button>
          </div>
        </div>
      )}

      {editor && (
        <div className="wc-modal" onClick={() => !saving && setEditor(null)}>
          <div
            className="wc-modal__card wc-picker"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wc-editor-title"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="wc-eyebrow">Assign</p>
            <h2 className="wc-h2" id="wc-editor-title">{editor.label}</h2>
            <label className="wc-select-label" htmlFor="wc-prize">Prize</label>
            <input
              id="wc-prize"
              className="wc-field"
              value={editor.prize}
              maxLength={160}
              onChange={(event) => setEditor({ ...editor, prize: event.target.value })}
            />
            <label className="wc-select-label" htmlFor="wc-member-search">Winner</label>
            <input
              id="wc-member-search"
              className="wc-field"
              placeholder="Search members"
              value={editor.query}
              onChange={(event) => setEditor({ ...editor, query: event.target.value })}
            />
            <ul className="wc-picker__list">
              {directory
                .filter((member) => member.name.toLowerCase().includes(editor.query.trim().toLowerCase()))
                .map((member) => (
                  <li key={member.memberId}>
                    <button
                      type="button"
                      className={`wc-picker__person${editor.memberId === member.memberId ? ' is-on' : ''}`}
                      onClick={() => setEditor({ ...editor, memberId: member.memberId })}
                    >
                      <Avatar name={member.name} url={member.avatarUrl} size={32} />
                      <span>{member.name}</span>
                    </button>
                  </li>
                ))}
            </ul>
            {editorError && <p className="wc-save-error">{editorError}</p>}
            <div className="wc-modal__actions">
              <button type="button" className="wc-btn-ghost" onClick={() => setEditor(null)} disabled={saving}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-brand"
                disabled={saving || !data.storageReady}
                onClick={() => {
                  const member = directory.find((item) => item.memberId === editor.memberId) || null;
                  if (!member && !editor.hadWinner) {
                    setEditorError('Choose a winner.');
                    return;
                  }
                  saveAssignment({
                    monthKey: editor.month,
                    label: editor.label,
                    member,
                    prize: editor.prize,
                    hadWinner: editor.hadWinner,
                    currentName: editor.currentName,
                  });
                }}
              >
                {saving ? 'Saving' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {winner && selected && (
        <div className="wc-modal">
          {billsOn && <MoneyRain />}
          <div
            className="wc-modal__card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wc-winner-name"
            tabIndex={-1}
            ref={dialogRef}
          >
            <img src="/images/logo-white-bg.png" alt="" className="wc-modal__mark" />
            <p className="wc-eyebrow">On the wheel</p>
            <div className="wc-modal__avatar">
              <Avatar name={winner.name} url={winner.avatarUrl} size={84} />
            </div>
            <h2 className="wc-modal__name" id="wc-winner-name">{winner.name}</h2>
            <p className="wc-modal__month">{selected.label}</p>
            <p className="wc-modal__points">
              {winner.points} {pointWord(winner.points)}, {formatShare(winner.points, total)} of the wheel.
            </p>
            <Chips items={winner.breakdown} />
            <p className="wc-modal__note">
              <span>Not present takes them off this drawing and spins again.</span>
              <span>Final winner locks the month.</span>
            </p>
            <button
              type="button"
              className="wc-share"
              onClick={() => selected && downloadShare(shareDetail(selected, winner, false))}
              disabled={sharing}
            >
              {sharing ? 'Preparing image' : 'Download share image'}
            </button>
            {shareError && <p className="wc-save-error">{shareError}</p>}
            {saveError && <p className="wc-save-error">{saveError}</p>}
            <div className="wc-modal__actions">
              <button
                type="button"
                className="wc-btn-ghost"
                onClick={() => record('absent')}
                disabled={saving || !data.storageReady}
              >
                {saving ? 'Saving' : 'Not present - spin again'}
              </button>
              <button
                type="button"
                className="btn-brand"
                onClick={() => record('final')}
                disabled={saving || !data.storageReady}
              >
                {saving ? 'Saving' : 'Final winner'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
