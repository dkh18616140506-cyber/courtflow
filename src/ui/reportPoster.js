import { formatDiff, formatPercent } from './helpers.js';

function roundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

function fillCard(context, x, y, width, height, color = '#FFFFFF') {
  roundedRect(context, x, y, width, height, 10);
  context.fillStyle = color;
  context.fill();
}

function fitText(context, text, maxWidth) {
  const value = String(text ?? '');
  if (context.measureText(value).width <= maxWidth) return value;
  let output = value;
  while (output.length > 1 && context.measureText(`${output}…`).width > maxWidth) output = output.slice(0, -1);
  return `${output}…`;
}

export function drawReportPoster(canvas, state) {
  const { room, standings, awards } = state;
  const logicalWidth = 360;
  const logicalHeight = 452 + standings.length * 34;
  canvas.width = logicalWidth * 2;
  canvas.height = logicalHeight * 2;
  const context = canvas.getContext('2d');
  context.scale(2, 2);
  context.textBaseline = 'alphabetic';
  context.fillStyle = '#F6F8FA';
  context.fillRect(0, 0, logicalWidth, logicalHeight);

  const gradient = context.createLinearGradient(0, 0, logicalWidth, 140);
  gradient.addColorStop(0, '#5DC7B7');
  gradient.addColorStop(1, '#A9E2D7');
  context.fillStyle = gradient;
  context.fillRect(0, 0, logicalWidth, 142);
  context.fillStyle = '#173D38';
  context.font = '700 12px system-ui, "Microsoft YaHei", sans-serif';
  context.fillText('COURTFLOW · 赛后战报', 20, 27);
  context.font = '700 22px system-ui, "Microsoft YaHei", sans-serif';
  context.fillText(fitText(context, room.title, 320), 20, 59);
  context.font = '12px system-ui, "Microsoft YaHei", sans-serif';
  const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
  context.fillText(`#${room.roomCode} · ${date}`, 20, 81);

  const fairness = room.fairness ?? {};
  const chips = [
    ['重复搭档', `${fairness.dupPairs ?? 0} 对`],
    ['上场极差', `${fairness.playCountRange ?? 0} 场`],
    ['连续轮空', `${fairness.consecutiveByes ?? 0} 次`],
    ['实力均衡', `${fairness.balanceScore ?? 0} 分`],
  ];
  chips.forEach(([label, value], index) => {
    const x = 20 + index * 81;
    fillCard(context, x, 96, 75, 34, 'rgba(255,255,255,0.74)');
    context.fillStyle = '#52736D';
    context.font = '9px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(label, x + 7, 109);
    context.fillStyle = '#173D38';
    context.font = '700 12px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(value, x + 7, 123);
  });

  context.fillStyle = '#1F2937';
  context.font = '700 15px system-ui, "Microsoft YaHei", sans-serif';
  context.fillText('本场荣誉', 20, 169);
  const awardCards = [
    ['MVP', awards.mvp?.name],
    ['铁血翻盘王', awards.clutchKing?.name],
    ['净胜分之王', awards.diffKing?.name],
    ['黄金搭档', awards.goldenPair?.names?.join(' × ')],
  ];
  awardCards.forEach(([label, name], index) => {
    const x = 20 + (index % 2) * 164;
    const y = 182 + Math.floor(index / 2) * 62;
    fillCard(context, x, y, 156, 52);
    context.fillStyle = '#D68768';
    context.font = '700 10px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(label, x + 10, y + 18);
    context.fillStyle = '#1F2937';
    context.font = '700 13px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(fitText(context, name ?? '待产生', 136), x + 10, y + 39);
  });

  context.fillStyle = '#1F2937';
  context.font = '700 15px system-ui, "Microsoft YaHei", sans-serif';
  context.fillText('完整积分榜', 20, 323);
  fillCard(context, 20, 337, 320, 28 + standings.length * 34);
  context.fillStyle = '#6B7280';
  context.font = '10px system-ui, "Microsoft YaHei", sans-serif';
  context.fillText('名次 / 球友', 30, 355);
  context.fillText('胜-负', 160, 355);
  context.fillText('胜率', 211, 355);
  context.fillText('净胜', 258, 355);
  context.fillText('积分', 306, 355);

  standings.forEach((row, index) => {
    const y = 379 + index * 34;
    if (index % 2 === 0) {
      context.fillStyle = '#F3F8F7';
      context.fillRect(24, y - 20, 312, 30);
    }
    context.fillStyle = index < 3 ? ['#D69B36', '#8795A5', '#B97C56'][index] : '#6B7280';
    context.font = '700 12px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(String(row.rank), 31, y);
    context.fillStyle = '#1F2937';
    context.fillText(fitText(context, row.name, 91), 52, y);
    context.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(`${row.wins}-${row.losses}`, 160, y);
    context.fillText(formatPercent(row.winRate), 207, y);
    context.fillText(formatDiff(row.diff), 255, y);
    context.font = '700 12px system-ui, "Microsoft YaHei", sans-serif';
    context.fillText(String(row.points), 311, y);
  });

  context.fillStyle = '#6B7280';
  context.font = '10px system-ui, "Microsoft YaHei", sans-serif';
  context.textAlign = 'center';
  context.fillText('羽球局主 · CourtFlow｜公平排阵，快乐挥拍', logicalWidth / 2, logicalHeight - 20);
  context.textAlign = 'start';
  return { width: canvas.width, height: canvas.height };
}
