import { api, API_URL, upload, type ApiOne } from './api';

const mimeByExtension: Record<string, string> = {
  mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
};

export async function uploadCourseMedia(courseId: string, file: File, onProgress: (percent: number) => void) {
  const mime = mimeByExtension[file.name.split('.').at(-1)?.toLowerCase() ?? ''] ?? file.type;
  const maxMb = mime === 'video/mp4' || mime === 'video/webm' ? 500 : 50;
  if (file.size > maxMb * 1024 * 1024) throw new Error(`Choose a file up to ${maxMb} MB.`);
  if (!file.size) throw new Error('Choose a non-empty file.');
  const route = '/media/courses/' + courseId;
  type UploadPlan = { mode: 'local' }
    | { mode: 'single'; url: string; ticket: string }
    | { mode: 'multipart'; parts: string[]; partBytes: number; ticket: string };
  const plan = (await api<ApiOne<UploadPlan>>(route + '/uploads', {
    method: 'POST', body: JSON.stringify({ mime, bytes: file.size }),
  })).data;
  if (plan.mode === 'local') {
    return (await upload<ApiOne<{ url: string; mime: string }>>(route, file, mime, onProgress)).data;
  }
  const report = (bytes: number) => onProgress(Math.min(99, Math.floor(bytes * 100 / file.size)));
  try {
    if (plan.mode === 'single') {
      await putToStorage(plan.url, file, report, mime);
    } else {
      let completed = 0;
      for (const [index, url] of plan.parts.entries()) {
        const chunk = file.slice(index * plan.partBytes, (index + 1) * plan.partBytes);
        await putToStorage(url, chunk, bytes => report(completed + bytes));
        completed += chunk.size;
      }
    }
  } catch (error) {
    await api(route + '/uploads/abort', { method: 'POST', body: JSON.stringify({ ticket: plan.ticket }) }).catch(() => undefined);
    throw error;
  }
  const options = { method: 'POST', body: JSON.stringify({ ticket: plan.ticket }) };
  const complete = () => api<ApiOne<{ url: string; mime: string }>>(route + '/uploads/complete', options);
  let result;
  try {
    result = await complete();
  } catch (error) {
    // A lost response can occur after storage has already finalized the upload.
    if (error instanceof Error && 'status' in error && Number(error.status) < 500) throw error;
    result = await complete();
  }
  onProgress(100);
  return result.data;
}

async function putToStorage(url: string, body: Blob, progress: (bytes: number) => void, mime?: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const status = await new Promise<number>(resolve => {
      const request = new XMLHttpRequest();
      request.open('PUT', url);
      if (mime) request.setRequestHeader('Content-Type', mime);
      request.upload.onprogress = event => progress(event.loaded);
      request.onload = () => resolve(request.status);
      request.onerror = () => resolve(0);
      request.onabort = () => resolve(0);
      request.send(body);
    });
    if (status >= 200 && status < 300) return;
    if (attempt === 2 || (status !== 0 && status !== 408 && status !== 429 && status < 500)) {
      throw new Error('The storage upload failed. Check your connection and try again.');
    }
    await new Promise(resolve => window.setTimeout(resolve, 500 * 2 ** attempt));
  }
}

export function b2MediaRoute(url: string) {
  const route = new URL(API_URL.replace(/\/$/, '') + '/media/b2/', window.location.href);
  try {
    const asset = new URL(url, window.location.href);
    if (asset.origin === route.origin && asset.pathname.startsWith(route.pathname)) {
      return '/media/b2/' + asset.pathname.slice(route.pathname.length);
    }
  } catch { /* Leave custom URLs unchanged. */ }
}

export function courseMediaCredentials(url: string): 'use-credentials' | undefined {
  const route = new URL(API_URL.replace(/\/$/, '') + '/media/', window.location.href);
  let asset: URL;
  try { asset = new URL(url, window.location.href); } catch { return; }
  if (asset.origin === route.origin && asset.pathname.startsWith(route.pathname)) return 'use-credentials';
}
