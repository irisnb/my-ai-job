// -*- coding: utf-8 -*-

import axios from 'axios';
import type { CustomImageAsset, CustomImageMeta } from '@/core/storage/types';
import type { FollowupContent, ImageInfo } from '@/core/protocol/followup-channel';
import { Tools } from '@/shared/utils/tools';

export const MAX_IMAGE_RESUME_BYTES = 10 * 1024 * 1024;
const MAX_TINY_DIMENSION = 200;
const BOSS_UPLOAD_IMAGE_URL = 'https://www.zhipin.com/wapi/zpupload/image/uploadSingle';
const UPLOAD_TIMEOUT_MS = 20_000;

export interface ParsedImageSet {
  originUrl: string;
  tinyUrl: string;
}

export interface UploadedBossImage extends ParsedImageSet {
  customImageSet: string;
  width?: number;
  height?: number;
  tinyWidth?: number;
  tinyHeight?: number;
}

export interface UploadBossImageOptions {
  fileName?: string;
  securityId?: string;
  token?: string;
  platform?: { getFistJobDetail?: () => { securityId?: unknown } | undefined } | null;
}

export function normalizeImageUrl(raw: unknown): string {
  const trimmed = `${raw ?? ''}`.trim();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null') {
    return '';
  }
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  return /^https?:\/\/\S+$/i.test(normalized) ? normalized : '';
}

export function parseCustomImageSet(raw: unknown): ParsedImageSet | null {
  const text = `${raw ?? ''}`.trim();
  if (!text) return null;
  const parts = text.split('===');
  const originUrl = normalizeImageUrl(parts[0]);
  if (!originUrl) return null;
  const tinyUrl = normalizeImageUrl(parts[1]) || originUrl;
  return { originUrl, tinyUrl };
}

function positiveInt(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

export function parseBossImageUploadResponse(response: unknown): UploadedBossImage {
  if (!response || typeof response !== 'object') {
    throw new Error('图片上传接口返回数据格式异常');
  }
  const record = response as Record<string, unknown>;
  if (record.code !== undefined && Number(record.code) !== 0) {
    const serverMsg = `${record.message || ''}`.trim();
    throw new Error(serverMsg || `图片上传失败（code=${record.code}）`);
  }

  const zpData =
    record.zpData && typeof record.zpData === 'object'
      ? (record.zpData as Record<string, unknown>)
      : record.data && typeof record.data === 'object'
        ? (record.data as Record<string, unknown>)
        : {};

  const originUrl = normalizeImageUrl(
    zpData.url ?? zpData.originUrl ?? zpData.imgUrl ?? zpData.src
  );
  if (!originUrl) {
    const serverMsg = `${record.message || ''}`.trim();
    throw new Error(serverMsg || '图片上传未返回有效图片地址');
  }
  const tinyUrl =
    normalizeImageUrl(zpData.tinyUrl ?? zpData.thumbUrl ?? zpData.smallUrl) || originUrl;

  return {
    originUrl,
    tinyUrl,
    customImageSet: `${originUrl}===${tinyUrl}`,
    width: positiveInt(zpData.width ?? zpData.imgWidth ?? zpData.originWidth),
    height: positiveInt(zpData.height ?? zpData.imgHeight ?? zpData.originHeight),
    tinyWidth: positiveInt(zpData.tinyWidth ?? zpData.thumbWidth),
    tinyHeight: positiveInt(zpData.tinyHeight ?? zpData.thumbHeight),
  };
}

export function resolveBossToken(): string {
  const pageMeta = Tools.window?._PAGE as { token?: unknown } | undefined;
  return `${Tools.getCookieValue('bst') || Tools.getPageToken() || pageMeta?.token || ''}`.trim();
}

function readDomJobSecurityId(): string {
  if (typeof document === 'undefined') return '';
  const selectors = ['.job-card-wrap', '.job-card-box', '.job-card-wrapper'];
  for (const selector of selectors) {
    const cards = document.querySelectorAll(selector);
    for (const card of Array.from(cards)) {
      const data = (card as { __vue__?: { data?: { securityId?: unknown } } })?.__vue__?.data;
      const securityId = `${data?.securityId || ''}`.trim();
      if (securityId) return securityId;
    }
  }
  return '';
}

function readUrlSecurityId(): string {
  if (typeof window === 'undefined' || !window.location?.search) return '';
  try {
    return `${new URLSearchParams(window.location.search).get('securityId') || ''}`.trim();
  } catch {
    return '';
  }
}

async function fetchFriendSecurityId(token: string): Promise<string> {
  try {
    const listResp = await axios.get(
      'https://www.zhipin.com/wapi/zprelation/friend/geekFilterByLabel?labelId=0',
      { headers: { Zp_token: token }, timeout: 10_000 }
    );
    const friendList = listResp?.data?.zpData?.friendList;
    if (!Array.isArray(friendList) || !friendList.length) return '';
    const firstId = friendList[0]?.friendId;
    if (!firstId) return '';
    const detailResp = await axios.get(
      `https://www.zhipin.com/wapi/zprelation/friend/getGeekFriendList.json?friendIds=${encodeURIComponent(String(firstId))}`,
      { headers: { Zp_token: token }, timeout: 10_000 }
    );
    const result = detailResp?.data?.zpData?.result;
    if (!Array.isArray(result) || !result.length) return '';
    return `${result[0]?.securityId || ''}`.trim();
  } catch {
    return '';
  }
}

export async function resolveUploadSecurityId(
  options: Pick<UploadBossImageOptions, 'securityId' | 'platform' | 'token'> = {}
): Promise<string> {
  const direct = `${options.securityId || ''}`.trim();
  if (direct) return direct;

  const fromPlatform = `${options.platform?.getFistJobDetail?.()?.securityId || ''}`.trim();
  if (fromPlatform) return fromPlatform;

  const fromDom = readDomJobSecurityId();
  if (fromDom) return fromDom;

  const fromUrl = readUrlSecurityId();
  if (fromUrl) return fromUrl;

  const token = `${options.token || resolveBossToken()}`.trim();
  if (token) {
    const fromFriend = await fetchFriendSecurityId(token);
    if (fromFriend) return fromFriend;
  }

  return '';
}

export async function uploadBossChatImage(
  file: Blob,
  options: UploadBossImageOptions = {}
): Promise<UploadedBossImage> {
  const token = `${options.token || resolveBossToken()}`.trim();
  if (!token) {
    throw new Error('未获取到 BOSS 登录凭证，请先登录或刷新页面');
  }

  const securityId = await resolveUploadSecurityId({
    securityId: options.securityId,
    platform: options.platform,
    token,
  });

  const fileName =
    options.fileName ||
    ((file as File).name ? `${(file as File).name}` : '') ||
    'resume.png';
  const formData = new FormData();
  formData.append('file', file, fileName);
  formData.append('source', 'chat_file');
  if (securityId) {
    formData.append('securityId', securityId);
  }

  const response = await axios.post(BOSS_UPLOAD_IMAGE_URL, formData, {
    headers: { Zp_token: token },
    withCredentials: true,
    timeout: UPLOAD_TIMEOUT_MS,
  });

  return parseBossImageUploadResponse(response?.data);
}

export function isValidCustomImageAsset(value: unknown): value is CustomImageAsset {
  if (!value || typeof value !== 'object') return false;
  const asset = value as Record<string, unknown>;
  return (
    typeof asset.dataUrl === 'string' &&
    /^data:image\/[a-z0-9.+-]+;base64,/i.test(asset.dataUrl) &&
    typeof asset.width === 'number' &&
    asset.width > 0 &&
    typeof asset.height === 'number' &&
    asset.height > 0
  );
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex <= 0) {
    throw new Error('本地图片简历数据损坏，请重新上传');
  }
  const header = dataUrl.slice(0, commaIndex);
  const base64 = dataUrl.slice(commaIndex + 1);
  const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
  if (!mimeMatch) {
    throw new Error('本地图片简历格式无效，请重新上传');
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeMatch[1] });
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        resolve(reader.result);
      } else {
        reject(new Error('读取本地图片失败'));
      }
    };
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });
}

export function measureImageDataUrl(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const clear = () => {
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
    };
    const timer = setTimeout(() => {
      clear();
      image.removeAttribute?.('src');
      reject(new Error('读取图片简历尺寸超时'));
    }, 5000);
    image.onload = () => {
      clear();
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        resolve({ width: image.naturalWidth, height: image.naturalHeight });
      } else {
        reject(new Error('图片简历尺寸无效'));
      }
    };
    image.onerror = () => {
      clear();
      reject(new Error('无法解析所选图片文件'));
    };
    image.src = dataUrl;
  });
}

export async function readLocalImageAsset(file: File): Promise<CustomImageAsset> {
  const isImageMime = /^image\//i.test(file.type || '');
  const isImageName = /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '');
  if (!isImageMime && !isImageName) {
    throw new Error('请选择有效的图片文件（PNG/JPG/WEBP/GIF）');
  }
  if (file.size <= 0) {
    throw new Error('所选图片文件为空');
  }
  if (file.size > MAX_IMAGE_RESUME_BYTES) {
    throw new Error('图片文件不能超过 10 MB');
  }

  const dataUrl = await readFileAsDataUrl(file);
  const { width, height } = await measureImageDataUrl(dataUrl);
  return {
    dataUrl,
    name: file.name || 'resume.png',
    type: file.type || 'image/png',
    width,
    height,
    uploadedAt: Date.now(),
  };
}

export function buildImageContentFromMetadata(
  uploaded: Pick<UploadedBossImage, 'originUrl' | 'tinyUrl' | 'width' | 'height' | 'tinyWidth' | 'tinyHeight'>,
  fallbackMeta?: Partial<CustomImageMeta> & { width?: number; height?: number }
): Extract<FollowupContent, { kind: 'image' }> | null {
  const width = positiveInt(uploaded.width ?? fallbackMeta?.width);
  const height = positiveInt(uploaded.height ?? fallbackMeta?.height);
  if (!width || !height) return null;

  const originImage: ImageInfo = { url: uploaded.originUrl, width, height };
  if (uploaded.tinyUrl === uploaded.originUrl) {
    return { kind: 'image', originImage, tinyImage: originImage };
  }

  let tinyWidth = positiveInt(uploaded.tinyWidth ?? fallbackMeta?.tinyWidth);
  let tinyHeight = positiveInt(uploaded.tinyHeight ?? fallbackMeta?.tinyHeight);
  if (!tinyWidth || !tinyHeight) {
    const scale = Math.min(1, MAX_TINY_DIMENSION / Math.max(width, height));
    tinyWidth = Math.max(1, Math.round(width * scale));
    tinyHeight = Math.max(1, Math.round(height * scale));
  }

  return {
    kind: 'image',
    originImage,
    tinyImage: { url: uploaded.tinyUrl, width: tinyWidth, height: tinyHeight },
  };
}
