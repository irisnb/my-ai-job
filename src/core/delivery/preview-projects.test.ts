import { describe, expect, it } from 'vitest';
import { fitPreviewText, previewProjectRows, resumeField } from './preview-projects';
import { buildAiDeliveryUserProfile, buildAiDeliveryJudgePrompt } from './ai-delivery-builder';

describe('从在线简历预览到原版判定提示词', () => {
  it('超长首项目和描述内的列表仍将另一项目的角色、具体实现和成果一起交给模型', () => {
    const rows = previewProjectRows([
      { name: '素材生产', roleName: '主创', projectDesc: Array.from({length: 900}, (_,i) => `第${i}批处理视频分镜与图像生成。`).join('\n') },
      { name: '项目B', roleName: '开发负责人', projectDesc: 'AI 写作工具\r\n- 实现存档冲突检测\r\n- 编写端到端发布脚本', performance: '发布可离线运行的桌面安装包' },
    ]);
    const resumeText = resumeField(fitPreviewText('项目经历\n' + rows.join('\n\n') + '\n工作经历\n动画制作', 12000));
    const profile = buildAiDeliveryUserProfile({importedResume:{resumeText}}, {}, '视频分镜图像生成');
    const prompt = buildAiDeliveryJudgePrompt({prompt:'按交付评估', includeUserProfile:true}, profile);
    expect(prompt).toContain('项目名称：项目B\n本人角色：开发负责人\n项目描述：AI 写作工具\n- 实现存档冲突检测\n- 编写端到端发布脚本\n项目成果：发布可离线运行的桌面安装包');
    expect(String(profile.importedResumeTextSnippet).length <= 6000).toBe(true);
  });
});
