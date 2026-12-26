/** Shows what `src/ui/math-text.tsx` hands over and reports how tall it is. */
interface Show {
  html: string;
  /** Custom properties of the page: colours and sizes. */
  css: Record<string, string>;
  lang: string;
}
declare global {
  interface Window {
    __show(s: Show): void;
    ReactNativeWebView?: { postMessage(m: string): void };
  }
}

const main = document.getElementById("m") as HTMLElement;
const post = (m: object) => window.ReactNativeWebView?.postMessage(JSON.stringify(m));
let filled = false;

/** The page doesn't scroll: a formula that is too wide gets smaller, down to what can still be read. */
const LEAST = 0.55;
function fit(): void {
  for (const line of main.querySelectorAll<HTMLElement>(".katex-display")) {
    const set = line.firstElementChild as HTMLElement | null;
    if (!set) continue;
    set.style.fontSize = "";
    const room = line.clientWidth, wide = line.scrollWidth;
    if (room > 0 && wide > room) set.style.fontSize = `${1.12 * Math.max(LEAST, (0.99 * room) / wide)}em`;
  }
}

window.__show = (s) => {
  for (const [k, v] of Object.entries(s.css)) document.documentElement.style.setProperty(k, v);
  document.documentElement.lang = s.lang;
  main.innerHTML = s.html;
  filled = true;
  fit();
  // With its own letters, which arrive a moment later, a formula has another width.
  void document.fonts.ready.then(() => {
    fit();
    measure();
  });
};

let width = 0;
const measure = () => {
  if (!filled) return;
  const box = main.getBoundingClientRect();
  if (Math.abs(box.width - width) > 0.5) {
    width = box.width;
    fit();
  }
  post({ h: Math.ceil(main.getBoundingClientRect().height) });
};
new ResizeObserver(measure).observe(main);
post({ hello: true });

export {};
