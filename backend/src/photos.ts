import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { extname, join } from 'node:path';

const imageTypes = new Map([
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
]);

function imageType(key: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(key)) return undefined;
  return imageTypes.get(extname(key).toLowerCase());
}

export function photoUrl(key: string | null) {
  return key && imageType(key) ? `/api/v1/photos/${encodeURIComponent(key)}` : null;
}

export async function openPhoto(directory: string, key: string) {
  const contentType = imageType(key);
  if (!contentType) return null;

  let file: FileHandle | undefined;
  try {
    file = await open(join(directory, key), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile()) {
      await file.close();
      return null;
    }
    return { stream: file.createReadStream(), contentType, size: info.size };
  } catch (error) {
    await file?.close();
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return null;
    throw error;
  }
}
