// The Mac's block page: the same as the phone's (BlockPageServer.kt), built from the app's own
// rules (src/blocker/model.ts) and fonts. Served at /blocked?site=… on the Mac's loopback.
import {
  type BlockerState,
  isOpenAt,
  minutesUntil,
  settle,
  windowSegments,
} from '../src/blocker/model';
import { formatMinutes, minuteOfDay } from '../src/time';

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function blockPage(site: string, state: BlockerState, now: number, blocksToday: number) {
  const s = settle(state, now);
  const w = s.window;
  const open = isOpenAt(w, now, s.tz);
  const toOpen = w && !open ? minutesUntil(w.start, now, s.tz) : null;
  const headline = !w
    ? 'Blocked all day'
    : open
      ? 'Open now'
      : `Opens in ${formatMinutes(toOpen!)}`;
  const start = s.dayStart * 60;
  const pct = (minute: number) => (((((minute - start) % 1440) + 1440) % 1440) * 100) / 1440;
  const segments = windowSegments(w, s.dayStart)
    .map(
      ([from, to]) =>
        `<div class="seg" style="left:${((from * 100) / 1440).toFixed(2)}%;width:${(((to - from) * 100) / 1440).toFixed(2)}%"></div>`,
    )
    .join('');
  const ticks = [0, 6, 12, 18, 24]
    .map((h) => `<span>${String((s.dayStart + h) % 24).padStart(2, '0')}:00</span>`)
    .join('');
  const opens = w ? `opens at ${w.start}` : 'never opens';
  const meta = `Blocked ${blocksToday} ${blocksToday === 1 ? 'time' : 'times'} today · ${opens}`;
  const name = escape(site);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><title>Blocked · ${name}</title><style>
@font-face{font-family:S;src:url(/fonts/serif.ttf)}@font-face{font-family:N;src:url(/fonts/sans.ttf)}
*{box-sizing:border-box}html,body{margin:0;background:#000;color:#F5F5F5;font-family:N,-apple-system,sans-serif}
main{min-height:100vh;padding:56px 22px 40px;display:flex;flex-direction:column;justify-content:center;gap:18px;max-width:560px;margin:0 auto}
.label{display:flex;align-items:center;gap:8px;font-size:12px;letter-spacing:1.2px;color:#3DD26B}
.dot{width:8px;height:8px;border-radius:50%;background:#3DD26B}
h1{margin:0;font:400 46px/1.05 S,Georgia,serif;word-break:break-word}h1 span{color:#8E8E93}
.card{background:#161616;border:1px solid #262626;border-radius:24px;padding:18px;display:flex;flex-direction:column;gap:12px}
.big{font:400 34px/1.1 S,Georgia,serif}
.bar{position:relative;height:14px;border-radius:7px;background:#1F1F1F;border:1px solid #333}
.seg{position:absolute;top:-1px;bottom:-1px;border-radius:7px;background:#FF9F43}
.now{position:absolute;top:-6px;bottom:-6px;width:2px;margin-left:-1px;border-radius:1px;background:#F5F5F5}
.ticks{display:flex;justify-content:space-between;font-size:10px;color:#8E8E93;margin-top:-4px}
.meta{font-size:13px;color:#8E8E93}.foot{font-size:12px;letter-spacing:1.2px;color:#8E8E93;padding:0 4px}
</style></head><body><main>
<div class="label"><span class="dot"></span>BLOCKING</div>
<h1>${name}<br><span>is blocked</span></h1>
<div class="card"><div class="big" id="h" data-mins="${toOpen ?? -1}">${headline}</div>
<div class="bar">${segments}<div class="now" style="left:${pct(minuteOfDay(now, s.tz)).toFixed(2)}%"></div></div>
<div class="ticks">${ticks}</div><div class="meta">${meta}</div></div>
<div class="foot">FOCUS PROTOCOL</div>
</main><script>(function(){var h=document.getElementById('h'),m=+h.dataset.mins;if(m<0)return;
function f(x){if(x<=0)return 'Open now';var a=Math.floor(x/60),b=x%60;
return 'Opens in '+(a?a+'h'+(b?' '+(b<10?'0':'')+b+'m':''):b+'m')}
setInterval(function(){m--;h.textContent=f(m)},60000)})()</script></body></html>`;
}
