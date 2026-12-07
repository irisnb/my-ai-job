import { describe, expect, it } from 'vitest';
import { selectResumeExcerpt } from './resume-excerpt';

describe('原版在线匹配优先保留项目交付', () => {
  it('从完整的短简历优先展示相关项目，保留正式年限和其他经历', () => {
    const text = '工作经历\n正式工作1年\n项目经历\n- 插画集\n负责绘制\n\n- 短片制作 - 独立主创\n完成分镜和剪辑，交付成片\n教育经历\n本科';
    const excerpt = selectResumeExcerpt(text, '短片分镜剪辑', 6000);
    expect(excerpt.startsWith('项目经历\n- 短片制作 - 独立主创\n完成分镜和剪辑，交付成片')).toBe(true);
    for (const detail of ['插画集', '负责绘制', '正式工作1年', '教育经历\n本科']) expect(excerpt).toContain(detail);
  });
  it('工作经历反复命中关键词时仍保留尾部项目的角色和成果', () => {
    const work = Array.from({length: 600}, (_,i)=>`工作任务${i}：剪辑广告短片，调整分镜。`).join('\n');
    const result = selectResumeExcerpt(`工作经历\n${work}\n项目经历\n- 自制预告片 - 主创\n完成脚本、镜头调度与最终成片交付。`, '广告短片剪辑与分镜', 6000);
    expect(result.length <= 6000).toBe(true);
    expect(result).toContain('自制预告片 - 主创\n完成脚本、镜头调度与最终成片交付。');
    expect(result).toContain('剪辑广告短片');
  });
});
