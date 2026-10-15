// react-native-svg turns every shape into a native view, so a chart of 200 cells is 200 views.
// Shapes with the same fill are drawn as one path instead: a handful of views per chart.

const f = (n: number) => Math.round(n * 100) / 100;

/** A rounded rectangle as path commands; the radius shrinks to fit small shapes. */
export function roundedRect(x: number, y: number, w: number, h: number, r: number) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  const arc = (tx: number, ty: number) => `A${f(k)} ${f(k)} 0 0 1 ${f(tx)} ${f(ty)}`;
  return (
    `M${f(x + k)} ${f(y)}H${f(x + w - k)}${arc(x + w, y + k)}V${f(y + h - k)}` +
    `${arc(x + w - k, y + h)}H${f(x + k)}${arc(x, y + h - k)}V${f(y + k)}${arc(x + k, y)}Z`
  );
}

/** A circle as path commands. */
export function circle(cx: number, cy: number, r: number) {
  return `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${f(2 * r)} 0a${r} ${r} 0 1 0 ${f(-2 * r)} 0Z`;
}

/** Collects shapes by fill; `paths()` gives one [fill, d] per fill, in first-seen order. */
export function batchByFill() {
  const byFill = new Map<string, string[]>();
  return {
    add(fill: string, d: string) {
      const list = byFill.get(fill);
      if (list) list.push(d);
      else byFill.set(fill, [d]);
    },
    paths: () => [...byFill].map(([fill, ds]) => [fill, ds.join('')] as const),
  };
}
