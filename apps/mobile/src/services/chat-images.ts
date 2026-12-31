import type { AgentImageAttachment } from '../local-agent/sessions';

export const MAX_CHAT_IMAGES = 4;
const MAX_DATA_URL_LENGTH = 3_000_000;
const MAX_DIMENSION = 1400;
const JPEG_QUALITY = 0.72;

function isAppRuntime(): boolean {
  return typeof plus !== 'undefined';
}

function compressOnApp(path: string): Promise<string> {
  return new Promise((resolve) => {
    if (typeof uni.compressImage !== 'function') {
      resolve(path);
      return;
    }
    uni.compressImage({
      src: path,
      quality: Math.round(JPEG_QUALITY * 100),
      compressedWidth: MAX_DIMENSION,
      success: (result) => resolve(result.tempFilePath || path),
      fail: () => resolve(path),
    });
  });
}

function readAppFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    plus.io.resolveLocalFileSystemURL(
      path,
      (entry) => {
        const fileEntry = entry as unknown as PlusIoFileEntry;
        fileEntry.file(
          (file) => {
            const reader = new plus.io.FileReader();
            let settled = false;
            const finish = (callback: () => void): void => {
              if (settled) return;
              settled = true;
              callback();
            };
            reader.onload = () => {
              const result = reader.result;
              if (typeof result === 'string' && result.startsWith('data:image/')) {
                finish(() => resolve(result));
              } else {
                finish(() => reject(new Error('图片读取失败，请换一张图片')));
              }
            };
            reader.onerror = () => {
              finish(() => reject(new Error('图片读取失败，请换一张图片')));
            };
            reader.readAsDataURL(file);
          },
          () => reject(new Error('图片读取失败，请换一张图片')),
        );
      },
      () => reject(new Error('图片读取失败，请换一张图片')),
    );
  });
}

function readAndCompressOnH5(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('当前环境无法读取图片'));
      return;
    }
    const image = new Image();
    image.onload = () => {
      try {
        const sourceWidth = image.naturalWidth || image.width;
        const sourceHeight = image.naturalHeight || image.height;
        const scale = Math.min(
          1,
          MAX_DIMENSION / Math.max(sourceWidth || 1, sourceHeight || 1),
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(sourceWidth * scale));
        canvas.height = Math.max(1, Math.round(sourceHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('图片读取失败，请换一张图片'));
          return;
        }
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY));
      } catch {
        reject(new Error('图片读取失败，请换一张图片'));
      }
    };
    image.onerror = () => reject(new Error('图片读取失败，请换一张图片'));
    image.src = path;
  });
}

export async function prepareImageDataUrl(path: string): Promise<AgentImageAttachment> {
  let dataUrl: string;
  if (isAppRuntime()) {
    const compressed = await compressOnApp(path);
    dataUrl = await readAppFile(compressed);
  } else {
    dataUrl = await readAndCompressOnH5(path);
  }
  if (!dataUrl.startsWith('data:image/')) {
    throw new Error('图片读取失败，请换一张图片');
  }
  if (dataUrl.length > MAX_DATA_URL_LENGTH) {
    throw new Error('单张图片过大，请选择更小的图片');
  }
  return { dataUrl };
}

function isCancel(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const message = (error as { errMsg?: unknown }).errMsg;
  return typeof message === 'string' && message.toLowerCase().includes('cancel');
}

/**
 * 从相册或相机选择图片并压缩为 data URL。最多 4 张；用户取消时返回空数组。
 * 图片随会话保存，因此不依赖临时文件路径在重启后仍然有效。
 */
export function pickChatImages(remaining: number): Promise<AgentImageAttachment[]> {
  return new Promise((resolve, reject) => {
    const count = Math.min(MAX_CHAT_IMAGES, Math.max(0, Math.floor(remaining)));
    if (count <= 0) {
      resolve([]);
      return;
    }
    uni.chooseImage({
      count,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const paths = result.tempFilePaths ?? [];
        void (async () => {
          const images: AgentImageAttachment[] = [];
          try {
            for (const path of paths) {
              images.push(await prepareImageDataUrl(path));
            }
            resolve(images);
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error('图片读取失败，请换一张图片'),
            );
          }
        })();
      },
      fail: (error) => {
        if (isCancel(error)) resolve([]);
        else reject(new Error('选择图片失败，请重试'));
      },
    });
  });
}
