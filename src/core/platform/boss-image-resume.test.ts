import { afterEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';

vi.stubGlobal('window', {});
const {
  buildImageContentFromMetadata,
  parseBossImageUploadResponse,
  parseCustomImageSet,
  uploadBossChatImage,
} = await import('./boss-image-resume');
const { BossPlatform } = await import('./boss-platform');
const { PushStatus, runtimeUserStore } = await import('@/core/engine/push-engine');
const { Tools } = await import('@/shared/utils/tools');
const { stripResumeFields } = await import('@/core/storage/resume-fields');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('boss-image-resume helpers', () => {
  it('parses valid image sets, normalizes protocol-relative URLs, and rejects corrupted strings', () => {
    expect(parseCustomImageSet(' //img.test/o.jpg === //img.test/t.jpg ')).toEqual({
      originUrl: 'https://img.test/o.jpg',
      tinyUrl: 'https://img.test/t.jpg',
    });
    expect(parseCustomImageSet('https://img.test/only.jpg===undefined')).toEqual({
      originUrl: 'https://img.test/only.jpg',
      tinyUrl: 'https://img.test/only.jpg',
    });
    expect(parseCustomImageSet('undefined===undefined')).toBeNull();
    expect(parseCustomImageSet('javascript:alert(1)===https://img.test/t.jpg')).toBeNull();
  });

  it('validates BOSS uploadSingle response code and URL fields', () => {
    expect(
      parseBossImageUploadResponse({
        code: 0,
        zpData: { url: '//c-res.zhipin.com/a.jpg', tinyUrl: '//c-res.zhipin.com/a_t.jpg' },
      })
    ).toMatchObject({
      originUrl: 'https://c-res.zhipin.com/a.jpg',
      tinyUrl: 'https://c-res.zhipin.com/a_t.jpg',
      customImageSet: 'https://c-res.zhipin.com/a.jpg===https://c-res.zhipin.com/a_t.jpg',
    });

    expect(
      parseBossImageUploadResponse({
        code: 0,
        zpData: { url: 'https://c-res.zhipin.com/only.jpg' },
      })
    ).toMatchObject({
      originUrl: 'https://c-res.zhipin.com/only.jpg',
      tinyUrl: 'https://c-res.zhipin.com/only.jpg',
    });

    expect(() =>
      parseBossImageUploadResponse({ code: 37, message: '参数异常', zpData: {} })
    ).toThrow('参数异常');
    expect(() => parseBossImageUploadResponse({ code: 0, zpData: {} })).toThrow('未返回有效图片地址');
  });

  it('uploads with dynamic securityId and never sends string "undefined"', async () => {
    const post = vi.spyOn(axios, 'post').mockResolvedValue({
      data: {
        code: 0,
        zpData: { url: 'https://c-res.zhipin.com/fresh.png', tinyUrl: 'https://c-res.zhipin.com/fresh_t.png' },
      },
    } as any);

    const blob = new Blob(['png'], { type: 'image/png' });
    await uploadBossChatImage(blob, {
      fileName: 'cv.png',
      token: 'tok-1',
      platform: { getFistJobDetail: () => ({ securityId: 'sec-from-job' }) },
    });

    const firstForm = post.mock.calls[0][1] as FormData;
    expect(firstForm.get('source')).toBe('chat_file');
    expect(firstForm.get('securityId')).toBe('sec-from-job');

    post.mockClear();
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { zpData: {} } } as any);
    await uploadBossChatImage(blob, { fileName: 'cv.png', token: 'tok-1' });
    const secondForm = post.mock.calls[0][1] as FormData;
    expect(secondForm.has('securityId')).toBe(false);
  });

  it('builds fallback dimensions when remote probing is blocked', () => {
    expect(
      buildImageContentFromMetadata(
        { originUrl: 'https://c-res.zhipin.com/o.png', tinyUrl: 'https://c-res.zhipin.com/t.png' },
        { width: 1000, height: 2000 }
      )
    ).toEqual({
      kind: 'image',
      originImage: { url: 'https://c-res.zhipin.com/o.png', width: 1000, height: 2000 },
      tinyImage: { url: 'https://c-res.zhipin.com/t.png', width: 100, height: 200 },
    });
  });

  it('strips customImageAsset and customImageMeta on sensitive cleanup', () => {
    const record: Record<string, unknown> = {
      customImageSet: 'https://img.test/a===https://img.test/a',
      customImageEnabled: true,
      customImageMeta: { width: 100, height: 200 },
      customImageAsset: { dataUrl: TINY_PNG_DATA_URL, name: 'a.png', type: 'image/png', width: 100, height: 200 },
      pi: 3,
    };
    stripResumeFields(record);
    expect(record).toEqual({ pi: 3 });
  });
});

describe('BossPlatform image resume auto re-upload and fallback', () => {
  it('re-uploads from local backup when stored URL fails and falls back to local dimensions if CDN blocks Image probe', async () => {
    const sendImageMessage = vi.fn().mockResolvedValue({ messages: [{ mid: 'img-1' }] });
    const sendTextMessage = vi.fn().mockResolvedValue({ messages: [{ mid: 'txt-1' }] });
    Tools.window.GeekChatCore = {
      getInstance: () => ({ sendImageMessage, sendTextMessage }),
    } as any;
    vi.spyOn(Tools, 'getCookieValue').mockReturnValue('bst-token');
    vi.spyOn(Tools, 'saveStoredUserProfile').mockImplementation(() => {});

    // Every remote URL fails Image probe (e.g. expired old URL + strict Referer on fresh URL)
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 0;
        naturalHeight = 0;
        referrerPolicy = '';
        onload?: () => void;
        onerror?: () => void;
        set src(_url: string) {
          queueMicrotask(() => this.onerror?.());
        }
        removeAttribute() {}
      }
    );

    const post = vi.spyOn(axios, 'post').mockResolvedValue({
      data: {
        code: 0,
        zpData: {
          url: 'https://c-res.zhipin.com/new_origin.png',
          tinyUrl: 'https://c-res.zhipin.com/new_tiny.png',
        },
      },
    } as any);

    runtimeUserStore.user.preference = {
      customImageEnabled: true,
      customImageSet: 'https://c-res.zhipin.com/expired.png===https://c-res.zhipin.com/expired_t.png',
      customImageAsset: {
        dataUrl: TINY_PNG_DATA_URL,
        name: 'resume.png',
        type: 'image/png',
        width: 1200,
        height: 1600,
      },
      customGreetingEnabled: false,
      autoContactMinIntervalSec: 10,
    };

    const logs: string[] = [];
    const platform = Object.assign(Object.create(BossPlatform.prototype), {
      pushStatus: PushStatus.PUSHING,
      lastAutoContactTs: 0,
      preferenceLogRecorder: {
        info: (msg: string) => logs.push(msg),
        warn: (msg: string) => logs.push(msg),
      },
      getManualVerificationReason: () => null,
      requestBossDataByCache: async () => ({ bossId: 123, encryptBossId: 'enc-boss' }),
    });

    await platform.pushAfterHandler(
      { code: 0, message: 'Success' },
      { jobName: 'AI产品经理', encryptBossId: 'enc-boss', securityId: 'sec-current-job' }
    );

    expect(post).toHaveBeenCalledTimes(1);
    const uploadedForm = post.mock.calls[0][1] as FormData;
    expect(uploadedForm.get('securityId')).toBe('sec-current-job');
    expect(sendImageMessage).toHaveBeenCalledTimes(1);
    expect(sendImageMessage).toHaveBeenCalledWith(
      { uid: '123', encryptUid: 'enc-boss' },
      {
        originImage: { url: 'https://c-res.zhipin.com/new_origin.png', width: 1200, height: 1600 },
        tinyImage: { url: 'https://c-res.zhipin.com/new_tiny.png', width: 150, height: 200 },
      }
    );
    expect(runtimeUserStore.user.preference.customImageSet).toBe(
      'https://c-res.zhipin.com/new_origin.png===https://c-res.zhipin.com/new_tiny.png'
    );

    // Second job in same run hits session cache without re-uploading
    platform.lastAutoContactTs = 0;
    await platform.pushAfterHandler(
      { code: 0, message: 'Success' },
      { jobName: 'AI产品经理2', encryptBossId: 'enc-boss', securityId: 'sec-second-job' }
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(sendImageMessage).toHaveBeenCalledTimes(2);
  });

  it('logs clear re-upload guidance when old URL fails without local backup and still sends greeting', async () => {
    const sendTextMessage = vi.fn().mockResolvedValue({ messages: [{ mid: 'txt-1' }] });
    Tools.window.GeekChatCore = {
      getInstance: () => ({ sendTextMessage }),
    } as any;

    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 0;
        naturalHeight = 0;
        referrerPolicy = '';
        onload?: () => void;
        onerror?: () => void;
        set src(_url: string) {
          queueMicrotask(() => this.onerror?.());
        }
        removeAttribute() {}
      }
    );

    runtimeUserStore.user.preference = {
      customImageEnabled: true,
      customImageSet: 'https://c-res.zhipin.com/expired.png===https://c-res.zhipin.com/expired_t.png',
      customGreetingEnabled: true,
      customGreeting: '你好',
      autoContactMinIntervalSec: 10,
    };

    const warns: string[] = [];
    const platform = Object.assign(Object.create(BossPlatform.prototype), {
      pushStatus: PushStatus.PUSHING,
      lastAutoContactTs: 0,
      preferenceLogRecorder: {
        info: vi.fn(),
        warn: (msg: string) => warns.push(msg),
      },
      getManualVerificationReason: () => null,
      requestBossDataByCache: async () => ({ bossId: 123, encryptBossId: 'enc-boss' }),
    });

    await platform.pushAfterHandler(
      { code: 0, message: 'Success' },
      { jobName: 'AI产品经理', encryptBossId: 'enc-boss' }
    );

    expect(warns.some((m) => m.includes('链接已失效或无法加载，请到「账户数据」重新上传图片简历'))).toBe(true);
    expect(sendTextMessage).toHaveBeenCalledTimes(1);
  });
});
