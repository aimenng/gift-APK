import { getNow } from '@/shared/utils/timeService';

export interface ImageValidationResult {
  valid: boolean;
  errors: string[];
}

export interface PhotoMetadata {
  date: string;
  dateTime: string;
  source: 'exif' | 'file' | 'system';
}

export function validateFileSize(file: File, maxSizeMB: number = 5): boolean {
  const maxBytes = maxSizeMB * 1024 * 1024;
  return file.size <= maxBytes;
}

export function validateFileType(file: File): boolean {
  const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
  return validTypes.includes(file.type);
}

export function validateFiles(
  files: FileList | File[],
  maxCount: number = 100,
  maxSizeMB: number = 5
): ImageValidationResult {
  const errors: string[] = [];
  const fileArray = Array.from(files);

  if (fileArray.length > maxCount) {
    errors.push(`最多只能上传 ${maxCount} 张图片`);
  }

  fileArray.forEach((file, index) => {
    if (!validateFileType(file)) {
      errors.push(`第 ${index + 1} 张（${file.name}）格式不支持`);
    }
    if (!validateFileSize(file, maxSizeMB)) {
      errors.push(`第 ${index + 1} 张（${file.name}）超过 ${maxSizeMB}MB`);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Client-side photo compression.
 *
 * The Word proposal asked for "limit every image to ~1MB and convert to WebP".
 * We prefer WebP (much smaller at equal quality) and fall back to JPEG where the
 * browser refuses to encode WebP. Quality steps walk down until the payload fits
 * the target, then dimensions are halved as a last resort so a giant panorama
 * still uploads instead of failing.
 */
export async function compressImage(
  file: File,
  maxSizeMB: number = 1,
  maxDimension: number = 1600
): Promise<File> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);

    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;

      img.onload = () => {
        const targetBytes = maxSizeMB * 1024 * 1024;
        let dimension = Math.max(img.width, img.height);
        const scaleTo = Math.min(1, maxDimension / dimension);

        const startWidth = Math.max(1, Math.round(img.width * scaleTo));
        const startHeight = Math.max(1, Math.round(img.height * scaleTo));

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Failed to get canvas context'));
          return;
        }

        // Detect WebP support once by asking the canvas to encode a 1x1 pixel.
        const probe = document.createElement('canvas');
        probe.width = 1;
        probe.height = 1;
        const supportsWebp =
          probe.toDataURL('image/webp').startsWith('data:image/webp');
        const mimeType = supportsWebp ? 'image/webp' : 'image/jpeg';
        const extension = supportsWebp ? 'webp' : 'jpg';
        const qualitySteps = [0.9, 0.82, 0.74, 0.66, 0.56, 0.45];

        const renameFor = (original: string) => {
          const dot = original.lastIndexOf('.');
          const base = dot > 0 ? original.slice(0, dot) : original;
          return `${base}.${extension}`;
        };

        const encode = (
          width: number,
          height: number,
          qualityIndex: number,
          attempt: number
        ) => {
          canvas.width = width;
          canvas.height = height;
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const quality = qualitySteps[Math.min(qualityIndex, qualitySteps.length - 1)];
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error('Failed to compress image'));
                return;
              }

              // Blob may come back as image/png when the browser silently ignores the
              // requested type; treat that as "too big", not as success.
              const encodedCorrectly = blob.type === mimeType;
              if ((!encodedCorrectly || blob.size > targetBytes) && qualityIndex < qualitySteps.length - 1) {
                encode(width, height, qualityIndex + 1, attempt);
                return;
              }

              if (blob.size > targetBytes && attempt < 3) {
                // Still over budget: halve the dimensions and try again.
                const nextWidth = Math.max(1, Math.round(width * 0.66));
                const nextHeight = Math.max(1, Math.round(height * 0.66));
                encode(nextWidth, nextHeight, 0, attempt + 1);
                return;
              }

              const compressedFile = new File([blob], renameFor(file.name), {
                type: blob.type || mimeType,
                lastModified: Date.now(),
              });
              resolve(compressedFile);
            },
            mimeType,
            quality
          );
        };

        encode(startWidth, startHeight, 0, 0);
      };

      img.onerror = () => reject(new Error('Failed to load image'));
    };

    reader.onerror = () => reject(new Error('Failed to read file'));
  });
}

export async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = (error) => reject(error);
  });
}

/**
 * 把一张图缩到 ~20px 宽、压成低质量 JPEG 的 data URL，用作回忆墙的模糊占位图。
 *
 * 回忆墙的卡片在原图加载完之前高度是 0，图片一张张到达时整列会反复重排
 * （布局抖动）。有了占位图就能先用色块顶住版位，原图再淡入。
 *
 * 失败一律返回空串：占位图是锦上添花，不能因为它挂了就挡住上传。
 */
export async function createBlurPlaceholder(
  source: File | string,
  targetWidth: number = 20
): Promise<string> {
  try {
    const dataUrl = typeof source === 'string' ? source : await fileToBase64(source);
    return await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = targetWidth / Math.max(1, img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve('');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        // 20px 宽只剩色块，再高画质只是浪费字节；0.5 足够撑住 4096 字符上限。
        const encoded = canvas.toDataURL('image/jpeg', 0.5);
        resolve(encoded.startsWith('data:image/') ? encoded : '');
      };
      img.onerror = () => resolve('');
      img.src = dataUrl;
    });
  } catch {
    return '';
  }
}

const exifDateToIso = (value: string): string | null => {
  // Typical EXIF: 2024:02:09 13:45:10
  const m = value.match(
    /^(\d{4}):(\d{2}):(\d{2})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/
  );
  if (!m) return null;

  const year = m[1];
  const month = m[2];
  const day = m[3];
  const hh = m[4] || '00';
  const mm = m[5] || '00';
  const ss = m[6] || '00';
  return `${year}-${month}-${day}T${hh}:${mm}:${ss}`;
};

export async function extractExifDate(file: File): Promise<string | null> {
  const dateTime = await extractExifDateTime(file);
  return dateTime ? dateTime.slice(0, 10) : null;
}

export async function extractExifDateTime(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const view = new DataView(e.target?.result as ArrayBuffer);
        if (view.getUint16(0) !== 0xffd8) {
          resolve(null);
          return;
        }
        let offset = 2;
        while (offset < view.byteLength - 2) {
          const marker = view.getUint16(offset);
          offset += 2;

          if (marker === 0xffe1) {
            const exifHeader = String.fromCharCode(
              view.getUint8(offset + 2),
              view.getUint8(offset + 3),
              view.getUint8(offset + 4),
              view.getUint8(offset + 5)
            );
            if (exifHeader !== 'Exif') {
              resolve(null);
              return;
            }
            const tiffOffset = offset + 8;
            const littleEndian = view.getUint16(tiffOffset) === 0x4949;
            const ifdOffset = view.getUint32(tiffOffset + 4, littleEndian);
            const numEntries = view.getUint16(tiffOffset + ifdOffset, littleEndian);

            const readString = (strOffset: number, count: number) => {
              let str = '';
              for (let i = 0; i < count - 1; i += 1) {
                str += String.fromCharCode(view.getUint8(strOffset + i));
              }
              return str;
            };

            let exifIFDOffset: number | null = null;
            for (let i = 0; i < numEntries; i += 1) {
              const entryOffset = tiffOffset + ifdOffset + 2 + i * 12;
              const tag = view.getUint16(entryOffset, littleEndian);
              if (tag === 0x8769) {
                exifIFDOffset = view.getUint32(entryOffset + 8, littleEndian);
                break;
              }
              if (tag === 0x0132) {
                const count = view.getUint32(entryOffset + 4, littleEndian);
                const valueOffset = view.getUint32(entryOffset + 8, littleEndian);
                const dateStr = readString(tiffOffset + valueOffset, count);
                const iso = exifDateToIso(dateStr);
                if (iso) {
                  resolve(iso);
                  return;
                }
              }
            }

            if (exifIFDOffset !== null) {
              const exifEntries = view.getUint16(tiffOffset + exifIFDOffset, littleEndian);
              for (let i = 0; i < exifEntries; i += 1) {
                const entryOffset = tiffOffset + exifIFDOffset + 2 + i * 12;
                if (entryOffset + 12 > view.byteLength) break;
                const tag = view.getUint16(entryOffset, littleEndian);
                if (tag === 0x9003 || tag === 0x9004) {
                  const count = view.getUint32(entryOffset + 4, littleEndian);
                  const valueOffset = view.getUint32(entryOffset + 8, littleEndian);
                  const dateStr = readString(tiffOffset + valueOffset, count);
                  const iso = exifDateToIso(dateStr);
                  if (iso) {
                    resolve(iso);
                    return;
                  }
                }
              }
            }

            resolve(null);
            return;
          }

          if ((marker & 0xff00) === 0xff00) {
            const segLength = view.getUint16(offset);
            offset += segLength;
          } else {
            break;
          }
        }
        resolve(null);
      } catch {
        resolve(null);
      }
    };
    reader.onerror = () => resolve(null);
    reader.readAsArrayBuffer(file.slice(0, 131072));
  });
}

export async function getPhotoDate(file: File): Promise<string> {
  const metadata = await getPhotoMetadata(file);
  return metadata.date;
}

// Memory dates are wall-clock days for the user, so derive them from local components.
// toISOString() would shift any photo taken before the local UTC offset into the previous day.
const toLocalDateOnly = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export async function getPhotoMetadata(file: File): Promise<PhotoMetadata> {
  const exifDateTime = await extractExifDateTime(file);
  if (exifDateTime) {
    return {
      date: exifDateTime.slice(0, 10),
      dateTime: exifDateTime,
      source: 'exif',
    };
  }

  if (file.lastModified) {
    const d = new Date(file.lastModified);
    if (d.getFullYear() >= 2000 && d.getFullYear() <= 2100) {
      return {
        date: toLocalDateOnly(d),
        dateTime: d.toISOString(),
        source: 'file',
      };
    }
  }

  const now = getNow();
  return {
    date: now.format('YYYY-MM-DD'),
    dateTime: now.toISOString(),
    source: 'system',
  };
}
