/* Small GSAP touches (no Three.js here). app.js calls these after it re-renders:
     FX.hud(prev, next)          coins / XP changed: numbers count, coins and sparks fly into the top bar
     FX.world(worldId, viewEl)   world page: finished nodes burst, unlocked nodes spring in, roads draw in gold
     FX.testResult(card, info)   AI test result: score counts up, PASSED / FAILED stamp, answers slide in
   Each one compares with what was on screen before, so a plain re-render animates nothing.
   With "reduce motion" on, everything just shows its final state. */
(() => {
  const gsap = window.gsap;
  if (!gsap) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // where she last tapped: rewards fly from there (only if it was just now)
  let tap = null;
  document.addEventListener("pointerdown", (e) => { tap = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
  const tapOrigin = () => (tap && Date.now() - tap.t < 8000 ? tap : null);

  const fxLayer = () => document.getElementById("fx") || document.body;
  const center = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

  // a few particles arc from one point into another, then the target pulses
  function fly(from, toEl, html, cls, n, onLand) {
    const to = center(toEl);
    for (let i = 0; i < n; i++) {
      const p = document.createElement("div");
      p.className = `fx-fly ${cls}`;
      p.innerHTML = html;
      p.style.left = `${from.x}px`; p.style.top = `${from.y}px`;
      fxLayer().appendChild(p);
      const dx = to.x - from.x, dy = to.y - from.y, spread = (Math.random() - 0.5) * 140, lift = -60 - Math.random() * 90;
      const st = { t: 0 };
      gsap.to(st, {
        t: 1, duration: 0.75 + Math.random() * 0.25, delay: i * 0.06, ease: "power2.in",
        onUpdate() {
          const t = st.t, bend = Math.sin(Math.PI * t);
          gsap.set(p, { x: dx * t + spread * bend, y: dy * t + lift * bend, scale: 1.15 - t * 0.45, opacity: t < 0.08 ? t / 0.08 : 1 });
        },
        onComplete() {
          p.remove();
          if (i === n - 1) onLand?.();
          gsap.fromTo(toEl, { scale: 1.25 }, { scale: 1, duration: 0.35, ease: "back.out(3)", overwrite: true });
        },
      });
    }
  }

  function countTo(el, from, to, fmt, dur = 0.9, delay = 0) {
    if (!el) return;
    const st = { v: from };
    el.textContent = fmt(from);
    gsap.to(st, { v: to, duration: dur, delay, ease: "power2.out", onUpdate: () => (el.textContent = fmt(Math.round(st.v))), onComplete: () => (el.textContent = fmt(to)) });
  }

  /* ---------- top bar ---------- */
  function hud(prev, next) {
    if (reduce || !prev) return;
    const coinBox = document.querySelector(".hud-right .stat"), coinNum = coinBox?.querySelector("b");
    const bar = document.querySelector(".xpbar i"), sub = document.querySelector(".hud-sub");
    const origin = tapOrigin();
    if (coinNum && next.coins !== prev.coins) {
      const gain = next.coins > prev.coins, delta = Math.abs(next.coins - prev.coins);
      const go = () => countTo(coinNum, prev.coins, next.coins, (v) => v.toLocaleString(), 0.8);
      coinNum.textContent = prev.coins.toLocaleString();
      if (gain && origin) fly(origin, coinBox.querySelector(".coin") || coinBox, "🪙", "coin", Math.min(8, Math.max(3, Math.ceil(delta / 20))), go);
      else { go(); gsap.fromTo(coinBox, { x: gain ? 0 : -4 }, { x: 0, duration: 0.4, ease: gain ? "none" : "elastic.out(1, .3)" }); }
      if (!gain) floatText(coinBox, `−${delta}`, "#e5705f");
    }
    if (bar && next.xp !== prev.xp) {
      const gain = next.xp > prev.xp, w = bar.style.width;
      const startW = next.level !== prev.level ? (gain ? 0 : 100) : prev.into * 100;
      const go = () => {
        gsap.fromTo(bar, { width: `${startW}%` }, { width: w, duration: 1, ease: "power2.out" });
        if (sub) { sub.classList.add("glow"); setTimeout(() => sub.classList.remove("glow"), 1100); }
      };
      bar.style.width = `${startW}%`;
      if (gain && origin) fly(origin, bar.parentElement, "", "spark", 6, go); else go();
    }
  }
  function floatText(el, text, color) {
    const c = center(el), t = document.createElement("div");
    t.className = "fx-float"; t.textContent = text; t.style.cssText = `left:${c.x}px;top:${c.y + 18}px;color:${color}`;
    fxLayer().appendChild(t);
    gsap.fromTo(t, { y: 0, opacity: 1 }, { y: 26, opacity: 0, duration: 1.1, ease: "power1.out", onComplete: () => t.remove() });
  }

  /* ---------- world page ---------- */
  let snap = { world: null, nodes: new Map(), roads: new Set(), rings: new Map() };
  const statusOf = (g) => (g.getAttribute("class").match(/\bst-(\w+)/) || [])[1];
  const isDone = (s) => s === "done" || s === "rusty";
  const isLocked = (s) => s === "locked" || s === "sealed";
  function world(id, view) {
    const svg = view.querySelector(".worldmap");
    if (!svg) return;
    const nodes = new Map(), roads = new Set(), rings = new Map();
    svg.querySelectorAll("g.node[data-id]").forEach((g) => nodes.set(g.dataset.id, statusOf(g)));
    svg.querySelectorAll("[data-road].done").forEach((r) => roads.add(r.dataset.road));
    svg.querySelectorAll("g.node[data-id] .tring").forEach((r) => rings.set(r.closest("g.node").dataset.id, r.getAttribute("stroke-dasharray")));
    const same = snap.world === id, before = snap;
    snap = { world: id, nodes, roads, rings };
    if (!same || reduce) return;
    let delay = 0;
    // topic progress rings fill instead of jumping
    for (const [nid, dash] of rings) {
      const old = before.rings.get(nid);
      if (old && old !== dash) {
        const el = svg.querySelector(`g.node[data-id="${CSS.escape(nid)}"] .tring`);
        gsap.fromTo(el, { attr: { "stroke-dasharray": old } }, { attr: { "stroke-dasharray": dash }, duration: 0.9, ease: "power2.out" });
      }
    }
    // finished: a burst of light and a pop
    for (const [nid, s] of nodes) {
      const was = before.nodes.get(nid);
      if (!was || was === s) continue;
      const g = svg.querySelector(`g.node[data-id="${CSS.escape(nid)}"]`);
      if (isDone(s) && !isDone(was)) { burst(svg, g, delay); delay += 0.15; }
    }
    // roads that just turned gold draw themselves in, one after another
    svg.querySelectorAll("[data-road].done").forEach((r) => {
      if (before.roads.has(r.dataset.road)) return;
      const len = r.getTotalLength?.() || 0;
      if (!len) return;
      gsap.fromTo(r, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, duration: 0.8, delay: delay + 0.1, ease: "power2.inOut", clearProps: "strokeDasharray,strokeDashoffset" });
      delay += 0.2;
    });
    // unlocked: springs up out of the ground
    for (const [nid, s] of nodes) {
      const was = before.nodes.get(nid);
      if (!was || !isLocked(was) || isLocked(s)) continue;
      const g = svg.querySelector(`g.node[data-id="${CSS.escape(nid)}"]`);
      const kids = g.querySelectorAll(".shape, .inner, .tring-bg, .tring, .glow");
      gsap.fromTo(kids, { scale: 0.2, opacity: 0, transformOrigin: "50% 50%" }, { scale: 1, opacity: 1, duration: 0.8, delay: delay + 0.35, ease: "back.out(2.6)", stagger: 0.03 });
      ring(svg, g, "#74a9ff", delay + 0.35);
      delay += 0.12;
    }
  }
  const NS = "http://www.w3.org/2000/svg";
  const posOf = (g) => { const m = g.transform.baseVal.consolidate()?.matrix; return m ? { x: m.e, y: m.f } : { x: 0, y: 0 }; };
  function ring(svg, g, color, delay) {
    const { x, y } = posOf(g), c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", 20);
    c.setAttribute("class", "fx-ring"); c.style.stroke = color;
    svg.appendChild(c);
    gsap.fromTo(c, { attr: { r: 20 }, opacity: 0.9 }, { attr: { r: 75 }, opacity: 0, duration: 0.9, delay, ease: "expo.out", onComplete: () => c.remove() });
  }
  function burst(svg, g, delay) {
    const { x, y } = posOf(g);
    ring(svg, g, "#f7d98b", delay);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.3, l = document.createElementNS(NS, "line");
      l.setAttribute("class", "fx-spark");
      svg.appendChild(l);
      const st = { t: 0 };
      gsap.to(st, {
        t: 1, duration: 0.7, delay, ease: "expo.out",
        onUpdate() {
          const r0 = 30 + st.t * 40, r1 = r0 + 14 * (1 - st.t) + 2;
          l.setAttribute("x1", x + Math.cos(a) * r0); l.setAttribute("y1", y + Math.sin(a) * r0);
          l.setAttribute("x2", x + Math.cos(a) * r1); l.setAttribute("y2", y + Math.sin(a) * r1);
          l.style.opacity = 1 - st.t;
        },
        onComplete: () => l.remove(),
      });
    }
    const kids = g.querySelectorAll(".shape, .inner");
    gsap.fromTo(kids, { scale: 1.35, transformOrigin: "50% 50%" }, { scale: 1, duration: 0.7, delay, ease: "elastic.out(1, .35)" });
  }

  /* ---------- AI test result ---------- */
  function testResult(card, { score, passed, kind }) {
    const scoreBox = card.querySelector(".st-score"), num = scoreBox?.querySelector("b");
    if (!scoreBox) return;
    const stamp = document.createElement("div");
    stamp.className = `st-stamp ${passed ? "good" : "bad"}`;
    stamp.textContent = passed ? (kind === "boss" ? "Boss defeated" : "Passed") : "Failed";
    scoreBox.appendChild(stamp);
    if (reduce) return;
    const qs = card.querySelectorAll(".st-q"), btns = card.querySelectorAll(".center");
    const tl = gsap.timeline();
    tl.from(scoreBox, { scale: 0.7, opacity: 0, duration: 0.4, ease: "back.out(2)" })
      .add(() => countTo(num, 0, score, (v) => `${v}%`, 1.1), 0.15)
      .fromTo(stamp, { scale: 3.2, opacity: 0, rotate: -28 }, { scale: 1, opacity: 1, rotate: -12, duration: 0.35, ease: "power4.in" }, 1.25)
      .add(() => gsap.fromTo(card, { x: -7 }, { x: 0, duration: 0.5, ease: "elastic.out(1.2, .25)" }), 1.6)
      .from(btns, { opacity: 0, y: 12, duration: 0.35 }, 1.6)
      .from(qs, { opacity: 0, x: (i) => (i % 2 ? 40 : -40), duration: 0.45, stagger: 0.09, ease: "power3.out" }, 1.7);
    if (passed && kind === "boss") tl.add(() => banner(), 1.6);
  }
  function banner() {
    const el = document.createElement("div");
    el.className = "fx-boss";
    el.innerHTML = `<i class="fx-boss-rays"></i><b>Boss Defeated</b><small>The world bows to you</small>`;
    fxLayer().appendChild(el);
    gsap.timeline({ onComplete: () => el.remove() })
      .fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.25 })
      .fromTo(el.querySelector("b"), { scale: 2.4, letterSpacing: "0.5em", filter: "blur(8px)" }, { scale: 1, letterSpacing: "0.12em", filter: "blur(0px)", duration: 0.7, ease: "expo.out" }, 0)
      .fromTo(el.querySelector("small"), { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.4 }, 0.4)
      .to(el, { opacity: 0, duration: 0.6 }, "+=1.3");
  }

  window.FX = { hud, world, testResult };
})();
