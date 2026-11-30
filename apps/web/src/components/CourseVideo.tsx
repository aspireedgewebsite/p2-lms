import { useEffect, useState, type CSSProperties } from 'react';
import { api, messageFromError, type ApiOne } from '../lib/api';
import { b2MediaRoute, courseMediaCredentials } from '../lib/courseMedia';

export function CourseVideo({ url, style, preload = 'metadata' }: {
  url: string; style?: CSSProperties; preload?: 'metadata' | 'none';
}) {
  return <VideoSource key={url} url={url} style={style} preload={preload}/>;
}

function VideoSource({ url, style, preload }: {
  url: string; style?: CSSProperties; preload: 'metadata' | 'none';
}) {
  const route = b2MediaRoute(url);
  const [signed, setSigned] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [position, setPosition] = useState(0);
  useEffect(() => {
    if (!route) return;
    const controller = new AbortController();
    void api<ApiOne<{ url: string }>>(route + '?signed=1', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setSigned(result.data.url); })
      .catch(err => { if (!controller.signal.aborted) setError(messageFromError(err)); });
    return () => controller.abort();
  }, [route, retry]);

  if (route && error) return <div>
    <p role="alert">{error}</p>
    <button type="button" className="academy-small-button" onClick={() => { setError(''); setSigned(''); setRetry(value => value + 1); }}>Reload video</button>
  </div>;
  if (route && !signed) return <p role="status">Loading video…</p>;
  return <video controls playsInline preload={preload} src={route ? signed : url} style={style}
    crossOrigin={route ? 'anonymous' : courseMediaCredentials(url)}
    onLoadedMetadata={event => {
      if (position > 0) event.currentTarget.currentTime = position;
    }}
    onError={event => {
      if (!route) return;
      setPosition(event.currentTarget.currentTime);
      setError('Video playback failed. Reload to request a fresh playback link.');
    }}/>;
}
