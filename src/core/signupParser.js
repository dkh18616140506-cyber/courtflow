const NUMBER_PREFIX = /^\s*(?:(?:\d{1,2}\s*[.、．)）:：])|(?:[（(]\s*\d{1,2}\s*[)）])|(?:[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳])|(?:\d{1,2}\s+))\s*/u;
const TITLE_LINE = /接龙|时间|地点|场地|费用|AA|报名|体育馆|羽毛球|球局|周[一二三四五六日天].*羽|\d{1,2}[:：]\d{2}/i;
const REMARK = /(?:晚到|早到|带球|带球拍|确认|待定|请假|占坑|备用|\d{1,2}(?::\d{2})?点到?)/;

function stripEmoji(text) {
  return text.replace(/[\u200d\ufe0f]/g, '').replace(/\p{Extended_Pictographic}/gu, '');
}

function detectGender(text) {
  if (/[♀]|[（(]\s*女\s*[)）]|女\s*$/u.test(text)) return 'F';
  if (/[♂]|[（(]\s*男\s*[)）]|男\s*$/u.test(text)) return 'M';
  return 'U';
}

function cleanName(text) {
  return stripEmoji(text)
    .replace(/[♀♂]|[（(]\s*[男女]\s*[)）]|[男女]\s*$/gu, '')
    .replace(/\s*[（(][^)）]*(?:晚到|早到|带球|确认|待定|请假|占坑|备用|点到)[^)）]*[)）]\s*$/u, '')
    .replace(new RegExp(`\\s*${REMARK.source}\\s*$`, 'u'), '')
    .replace(/[，,;；。\s]+$/u, '')
    .trim();
}

export function parseSignUpText(rawText) {
  const players = [];
  const ignoredLines = [];
  const warnings = [];
  const seen = new Set();
  let duplicateCount = 0;
  let truncatedCount = 0;
  let overflowCount = 0;

  const addPlayer = (name, gender) => {
    const chars = Array.from(name);
    const clean = chars.slice(0, 12).join('');
    if (chars.length > 12) truncatedCount += 1;
    if (!clean) return;
    if (seen.has(clean)) {
      duplicateCount += 1;
      return;
    }
    if (players.length >= 13) {
      overflowCount += 1;
      return;
    }
    seen.add(clean);
    players.push({
      id: `p${players.length + 1}`,
      name: clean,
      gender,
      level: 5,
      joinOrder: players.length + 1,
    });
  };

  for (const original of String(rawText ?? '').split(/\r?\n/)) {
    const source = original.trim();
    if (!source) continue;
    const numbered = NUMBER_PREFIX.test(source);
    if (!numbered && TITLE_LINE.test(source)) {
      ignoredLines.push(source);
      continue;
    }

    let text = source.replace(NUMBER_PREFIX, '').trim();
    if (!stripEmoji(text).replace(/[\s\p{P}\p{S}]/gu, '')) {
      if (stripEmoji(text).trim()) ignoredLines.push(source);
      continue;
    }
    if (!numbered && TITLE_LINE.test(text)) {
      ignoredLines.push(source);
      continue;
    }

    const gender = detectGender(text);
    const expansion = text.match(/(?:\+\s*([12])|带\s*([12])\s*人?)\s*$/u);
    const extraCount = expansion ? Number(expansion[1] ?? expansion[2]) : 0;
    if (expansion) text = text.slice(0, expansion.index);
    const baseName = cleanName(text);
    if (!baseName) {
      ignoredLines.push(source);
      continue;
    }

    addPlayer(baseName, gender);
    for (let index = 1; index <= extraCount; index += 1) addPlayer(`${baseName}+${index}`, gender);
  }

  if (duplicateCount) warnings.push(`已自动去重 ${duplicateCount} 个重复名字。`);
  if (truncatedCount) warnings.push(`已将 ${truncatedCount} 个超长名字截断为 12 个字符。`);
  if (overflowCount) warnings.push(`最多支持 13 人，已忽略超出的 ${overflowCount} 人。`);
  return { players, ignoredLines, warnings };
}
