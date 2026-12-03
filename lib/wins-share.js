import { fallbackColor, formatShare, initials, pointWord } from './wins-format';

const LAYOUT = 1080;
const RATIO = 2;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    if (!src.startsWith('/')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}

async function loadOptional(src) {
  if (!src) return null;
  try {
    return await loadImage(src);
  } catch {
    return null;
  }
}

function roundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawWheel(ctx, slices) {
  const cx = LAYOUT / 2;
  const cy = LAYOUT / 2;
  const radius = 500;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#101418';
  ctx.fill();
  if (!slices.length) return;
  slices.forEach((slice) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, slice.start, slice.end);
    ctx.closePath();
    ctx.fillStyle = slice.color || '#18445f';
    ctx.fill();
  });
  ctx.strokeStyle = 'rgba(8, 16, 24, 0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  slices.forEach((slice) => {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(slice.start) * radius, cy + Math.sin(slice.start) * radius);
  });
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(182,205,222,0.45)';
  ctx.lineWidth = 8;
  ctx.stroke();
}

function chipRows(ctx, chips, maxWidth) {
  const rows = [];
  let row = [];
  let width = 0;
  chips.forEach((chip) => {
    const label = `${chip.topic} ×${chip.count}`;
    const chipWidth = ctx.measureText(label).width + 28;
    if (row.length && width + 8 + chipWidth > maxWidth) {
      rows.push(row);
      row = [];
      width = 0;
    }
    row.push({ label, width: chipWidth });
    width += (width ? 8 : 0) + chipWidth;
  });
  if (row.length) rows.push(row);
  return rows;
}

export async function renderShareBlob({
  name,
  avatarUrl,
  logoUrl = '/images/logo-white-bg.png',
  monthLabel,
  points,
  total,
  chips = [],
  prize,
  locked,
  slices = [],
}) {
  await document.fonts?.ready;
  const [avatar, logo] = await Promise.all([
    loadOptional(avatarUrl),
    loadOptional(logoUrl),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = LAYOUT * RATIO;
  canvas.height = LAYOUT * RATIO;
  const ctx = canvas.getContext('2d');
  ctx.scale(RATIO, RATIO);

  ctx.fillStyle = '#0f0f0f';
  ctx.fillRect(0, 0, LAYOUT, LAYOUT);
  drawWheel(ctx, slices);

  const cardWidth = 640;
  const inner = cardWidth - 72;
  ctx.font = '600 22px "DM Sans", sans-serif';
  const prizeText = prize ? `Prize: ${prize}` : '';
  const prizeLines = prizeText ? wrapLines(ctx, prizeText, inner) : [];
  ctx.font = '700 18px "DM Sans", sans-serif';
  const rows = chipRows(ctx, chips, inner);
  const chipBlock = rows.length ? rows.length * 36 + (rows.length - 1) * 8 : 0;
  const prizeBlock = prizeLines.length ? 18 + prizeLines.length * 30 : 0;
  const cardHeight = 36 + 48 + 28 + 160 + 18 + 62 + 28 + 34 + 16 + chipBlock + prizeBlock + 36;
  const cardX = (LAYOUT - cardWidth) / 2;
  const cardY = (LAYOUT - cardHeight) / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 18;
  roundedRect(ctx, cardX, cardY, cardWidth, cardHeight, 28);
  ctx.fillStyle = '#141414';
  ctx.fill();
  ctx.restore();
  roundedRect(ctx, cardX, cardY, cardWidth, cardHeight, 28);
  ctx.strokeStyle = 'rgba(182,205,222,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  let y = cardY + 36;
  if (logo) {
    const logoH = 28;
    const logoW = logoH * (logo.width / logo.height);
    ctx.drawImage(logo, cardX + (cardWidth - logoW) / 2, y, logoW, logoH);
  }
  y += 40;

  ctx.fillStyle = '#7fa8c0';
  ctx.font = '700 13px Montserrat, "DM Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
  ctx.fillText(locked ? 'WINNER' : 'ON THE WHEEL', LAYOUT / 2, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  y += 28;

  const avatarR = 72;
  const avatarCy = y + avatarR;
  ctx.save();
  ctx.beginPath();
  ctx.arc(LAYOUT / 2, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (avatar) {
    const side = Math.min(avatar.width, avatar.height);
    const sx = (avatar.width - side) / 2;
    const sy = (avatar.height - side) / 2;
    ctx.drawImage(avatar, sx, sy, side, side, LAYOUT / 2 - avatarR, y, avatarR * 2, avatarR * 2);
  } else {
    ctx.fillStyle = fallbackColor(name);
    ctx.fillRect(LAYOUT / 2 - avatarR, y, avatarR * 2, avatarR * 2);
    ctx.fillStyle = '#f7f7f5';
    ctx.font = '700 48px Montserrat, "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials(name), LAYOUT / 2, avatarCy + 2);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(LAYOUT / 2, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(182,205,222,0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();
  y += avatarR * 2 + 18;

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 54px Montserrat, "DM Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(name, LAYOUT / 2, y);
  y += 62;

  ctx.fillStyle = 'rgba(182,205,222,0.8)';
  ctx.font = '700 16px Montserrat, "DM Sans", sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
  ctx.fillText(String(monthLabel || '').toUpperCase(), LAYOUT / 2, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  y += 28;

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 22px "DM Sans", sans-serif';
  const count = Number(points) || 0;
  const share = total > 0 ? formatShare(count, total) : '0%';
  ctx.fillText(`${count} ${pointWord(count)}, ${share} of the wheel.`, LAYOUT / 2, y);
  y += 34;

  rows.forEach((row) => {
    const rowWidth = row.reduce((sum, chip) => sum + chip.width, 0) + (row.length - 1) * 8;
    let x = (LAYOUT - rowWidth) / 2;
    row.forEach((chip) => {
      roundedRect(ctx, x, y, chip.width, 36, 18);
      ctx.fillStyle = 'rgba(182,205,222,0.1)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(182,205,222,0.28)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = '700 16px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chip.label, x + chip.width / 2, y + 19);
      x += chip.width + 8;
    });
    y += 44;
  });

  if (prizeLines.length) {
    y += 8;
    ctx.fillStyle = 'rgba(182,205,222,0.86)';
    ctx.font = '600 20px "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    prizeLines.forEach((line) => {
      ctx.fillText(line, LAYOUT / 2, y);
      y += 30;
    });
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export async function saveShareImage(detail) {
  const blob = await renderShareBlob(detail);
  if (!blob) throw new Error('Could not build that image.');
  const filename = detail.filename || 'TSSC-Wins.png';
  const file = new File([blob], filename, { type: 'image/png' });
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent || '');
  if (ios && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: detail.name || 'Wins Challenge' });
      return blob;
    } catch (error) {
      if (error && error.name === 'AbortError') return blob;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return blob;
}
