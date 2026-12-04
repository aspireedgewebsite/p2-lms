import { useEffect, useRef, useState } from 'react';
import { api, type ApiOne } from '../lib/api';

type Provider = 'turnstile' | 'hcaptcha';
type Config = { provider?: Provider; siteKey: string };
const fallbackSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim();
type Widget = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};

const sources = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/api.js',
  hcaptcha: 'https://js.hcaptcha.com/1/api.js',
};
const scripts: Partial<Record<Provider, Promise<Widget>>> = {};

function loadWidget(provider: Provider) {
  const host = window as unknown as Record<string, unknown>;
  const cached = scripts[provider];
  if (cached) return cached;
  const pending = new Promise<Widget>((resolve, reject) => {
    const script = document.createElement('script');
    const callback = 'aspireedgeCaptchaReady_' + provider;
    function failed() {
      window.clearTimeout(timeout);
      delete host[callback];
      delete scripts[provider];
      script.remove();
      reject(new Error('The security check failed to load.'));
    }
    const timeout = window.setTimeout(failed, 12_000);
    host[callback] = () => {
      const widget = host[provider] as Widget | undefined;
      if (!widget?.render) { failed(); return; }
      window.clearTimeout(timeout);
      delete host[callback];
      resolve(widget);
    };
    script.src = sources[provider] + '?render=explicit&onload=' + callback;
    script.async = true;
    script.onerror = failed;
    document.head.append(script);
  });
  scripts[provider] = pending;
  return pending;
}

export function Captcha({ action, onToken }: { action: 'login' | 'register'; onToken: (value: string | null) => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let widget: Widget | undefined;
    let id: string | undefined;
    const failure = () => {
      if (controller.signal.aborted) return;
      onToken(null);
      setFailed(true);
    };
    const render = async () => {
      const config = await api<ApiOne<Config | null>>('/auth/captcha', { signal: controller.signal })
        .then(response => response.data)
        .catch(() => null);
      if (controller.signal.aborted) return;
      const apiSiteKey = config?.siteKey?.trim();
      const siteKey = apiSiteKey || fallbackSiteKey;
      const provider = (apiSiteKey && config?.provider) || 'turnstile';
      if (!siteKey) { failure(); return; }
      widget = await loadWidget(provider);
      if (controller.signal.aborted || !mount.current) return;
      id = widget.render(mount.current, {
        sitekey: siteKey,
        size: mount.current.clientWidth < 305 ? 'compact' : 'normal',
        ...(provider === 'turnstile' ? { action, 'response-field': false } : {}),
        callback: (value: string) => {
          if (!controller.signal.aborted) { setFailed(false); onToken(value); }
        },
        'expired-callback': () => { if (!controller.signal.aborted) onToken(null); },
        'error-callback': failure,
      });
    };
    void render().catch(failure);
    return () => {
      controller.abort();
      if (id !== undefined) widget?.remove(id);
    };
  }, [action, attempt, onToken]);

  return <div className="access-field">
    <div ref={mount}/>
    {failed && <div role="alert">
      <p>The security check is unavailable.</p>
      <button type="button" className="secondary-button" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Retry security check</button>
    </div>}
  </div>;
}
