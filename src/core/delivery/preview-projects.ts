import { selectResumeExcerpt } from './resume-excerpt';

// Keep paragraph boundaries in online résumés; the match card uses them to bind evidence to projects.
export function resumeField(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

export function previewProjectRows(items: readonly Record<string, unknown>[]): string[] {
  return items.filter(Boolean).map(item => {
    const fields = [
      ['本人角色', resumeField(item.roleName)],
      ['项目时间', [resumeField(item.startDate), resumeField(item.endDate)].filter(Boolean).join(' ~ ')],
      ['项目描述', resumeField(item.projectDesc)],
      ['项目成果', resumeField(item.performance)],
    ];
    const name = resumeField(item.name);
    const lines = fields.filter(([,value]) => value).map(([label,value]) => `${label}：${value}`);
    return name || lines.length ? [`项目名称：${name || '未填写'}`, ...lines].join('\n') : '';
  }).filter(Boolean);
}

/** Apply the preview storage cap across projects instead of cutting off the final project. */
export function fitPreviewText(text: string, limit: number): string {
  return text.length <= limit ? text : selectResumeExcerpt(text, '', limit);
}