// Service worker: shows the Pomodoro "time's up" notification sent by the Worker's every-minute check.
// The push carries no data; the text is fetched from /api/push/message (it only says which phase ended).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let msg = { title: "⏰ Study Quest", body: "Your timer has finished." };
    try {
      const r = await fetch("/api/push/message", { cache: "no-store" });
      if (r.ok) msg = await r.json();
    } catch { /* offline: use the default text */ }
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const visible = wins.some((w) => w.visibilityState === "visible");
    await self.registration.showNotification(msg.title, {
      body: msg.body,
      tag: "pomodoro",
      renotify: true,
      silent: visible, // the open page already chimes
      vibrate: [250, 120, 250],
      data: { url: "/#quests" },
    });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) if ("focus" in w) return w.focus();
    return self.clients.openWindow(e.notification.data?.url || "/");
  })());
});
