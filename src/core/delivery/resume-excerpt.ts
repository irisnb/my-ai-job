const PROJECT = /^(?:项目经[历验]|个人项目|代表项目|项目作品|作品集|projects?|project experience)(?:\s*[:：]\s*(.*)|\s*)$/i;
const NEXT_SECTION = /^(?:基本信息|个人信息|期望职位|求职意向|个人优势|个人简介|工作经历|工作经验|实习经历|教育经历|教育背景|资格证书|志愿者经历|专业技能|技能清单|work experience|education|skills)\s*[:：]?$/i;

function relevance(jobText: string) {
  const terms = new Map<string, number>();
  for (const word of jobText.toLowerCase().match(/[a-z][a-z0-9+#._-]*|[\u3400-\u9fff]{2,}/g) || []) {
    if (/^[a-z]/.test(word)) {
      if (word.length > 1) terms.set(word, 6);
    } else {
      for (let i = 0; i + 1 < word.length; i++) terms.set(word.slice(i, i + 2), 1);
    }
  }
  return (text: string) => {
    const lower = text.toLowerCase();
    let total = 0;
    for (const [term, weight] of terms) if (lower.includes(term)) total += weight;
    return total;
  };
}

function excerpts(text: string, score: (text: string) => number, budget: number): string {
  if (text.length <= budget) return text;
  const pieces = new Set<string>();
  for (const paragraph of text.split(/\n|(?<=[。！？；])/u)) {
    for (let start = 0; start < paragraph.length; start += 180) {
      const piece = paragraph.slice(start, start + 220).trim();
      if (piece) pieces.add(piece);
      if (start + 220 >= paragraph.length) break;
    }
  }
  return [...pieces].map(line => ({line, score:score(line)}))
    .sort((a,b) => b.score - a.score).map(item => item.line).join('\n').slice(0,budget);
}

// The BOSS preview formats a project as a bullet title/role followed by its description and results.
export function selectResumeExcerpt(text: string, jobText: string, budget: number): string {
  const projects: string[][] = [];
  const other: string[] = [];
  let current: string[] | undefined;
  let explicitTitles = false;
  for (const line of text.split('\n')) {
    const heading = PROJECT.exec(line.trim());
    if (heading) {
      current = heading[1] ? [heading[1]] : [];
      projects.push(current);
    } else if (NEXT_SECTION.test(line.trim())) {
      current = undefined;
      other.push(line);
    } else if (current) {
      const named = /^项目名称[：:]/.test(line.trim());
      if (named) explicitTitles = true;
      if ((named || (!explicitTitles && /^\s*-\s/.test(line))) && current.some(item => item.trim())) {
        current = [];
        projects.push(current);
      }
      current.push(line);
    } else other.push(line);
  }
  const score = relevance(jobText);
  const blocks = projects.map(lines => lines.join('\n').trim()).filter(Boolean);
  if (!blocks.length) return excerpts(text, score, budget);
  const rest = other.join('\n').trim();
  const header = '项目经历\n';
  const available = Math.max(0, budget - header.length - 2);
  const projectBudget = available - Math.min(rest.length, Math.floor(available / 3));
  const ranked = blocks.map(block => ({block, score:score(block)})).sort((a,b) => b.score - a.score);
  const full = ranked.map(({block}) => block).join('\n\n');
  let selected = full;
  if (full.length > projectBudget) {
    const entries: string[] = [];

    // Reserve space for each project before assigning unused space to the stronger matches.
    const candidates = ranked.slice(0, Math.max(1, Math.floor(projectBudget / 240)));
    const limits = candidates.map(() => 0);
    let pool = Math.max(0, projectBudget - 2 * (candidates.length - 1));
    let active = candidates.map((_, i) => i);
    while (pool && active.length) {
      const share = Math.max(1, Math.floor(pool / active.length));
      for (const i of active) {
        const take = Math.min(share, pool, candidates[i].block.length - limits[i]);
        limits[i] += take;
        pool -= take;
      }
      active = active.filter(i => limits[i] < candidates[i].block.length);
    }
    for (const [i, {block}] of candidates.entries()) {
      const limit = limits[i];
      if (block.length <= limit) { entries.push(block); continue; }
      const [name, ...body] = block.split('\n');
      const role = body[0]?.startsWith('本人角色：') ? body.shift() : '';
      const title = [name, role].filter(Boolean).join('\n');
      const parts = body.join('\n').split(/\n(?=项目成果[：:])/);
      const result = parts.length > 1 ? parts.pop()! : '';
      const space = Math.max(0, limit - title.length - 2);
      const resultText = excerpts(result, score, Math.min(result.length, Math.ceil(space / 3)));
      const description = excerpts(parts.join('\n'), score, space - resultText.length);
      entries.push([title, description, resultText].filter(Boolean).join('\n').slice(0,limit));
    }
    selected = entries.join('\n\n');
  }
  return [header + selected, excerpts(rest,score,Math.max(0,available-selected.length))].filter(Boolean).join('\n\n').slice(0,budget);
}
