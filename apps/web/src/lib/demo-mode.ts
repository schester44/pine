import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

const COOKIE = "pine-demo-mode";
const COOKIE_OPTIONS = "; Path=/; Max-Age=31536000; SameSite=Lax";
export const DEMO_MODE_STORAGE_KEY = "pine:demo-mode";

function parsePreference(value: string | undefined) {
  return value === "1" ? true : value === "0" ? false : undefined;
}

export function readDemoModeCookie() {
  const prefix = `${COOKIE}=`;
  return parsePreference(document.cookie.split(/;\s*/).find((part) => part.startsWith(prefix))?.slice(prefix.length));
}

export function writeDemoModeCookie(enabled: boolean) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${enabled ? "1" : "0"}${COOKIE_OPTIONS}${secure}`;
}

export const getDemoModeCookie = createIsomorphicFn()
  .server(() => parsePreference(getCookie(COOKIE)))
  .client(readDemoModeCookie);

// Older versions had only a localStorage toggle. Migrate before the body can paint so an
// already-enabled demo never shows an unmasked page during the transition to cookie-based SSR.
export const migrateDemoModeScript = `(() => {
  try {
    const cookie = ${JSON.stringify(`${COOKIE}=1`)};
    const cookies = () => document.cookie.split(/;\\s*/);
    if (cookies().some(value => value.startsWith(${JSON.stringify(`${COOKIE}=`)}))) return;
    if (localStorage.getItem(${JSON.stringify(DEMO_MODE_STORAGE_KEY)}) !== '1') return;
    document.cookie = cookie + ${JSON.stringify(COOKIE_OPTIONS)} + (location.protocol === 'https:' ? '; Secure' : '');
    if (cookies().includes(cookie)) {
      document.documentElement.style.visibility = 'hidden';
      location.reload();
    }
  } catch {}
})();`;
