// 一次性 Service Worker kill-switch。
//
// 历史背景：本项目在 6edabe33 引入 PWA（public/sw.js + manifest + 注册代码），
// 后在 0ef6854c / 3e2174d9 移除 PWA 时直接删掉了 sw.js。已经安装过旧 SW 的
// 浏览器会定期请求 /sw.js 做更新检查，结果拿到 SPA fallback 返回的 HTML
// （MIME 是 text/html），校验失败 → 旧 SW 永不注销、永不清缓存，继续拦截
// 导航并返回旧版资源，表现为“部署成功了但自定义域名一直是旧页面”。
//
// 这个文件的作用只有一个：被旧 SW 的更新检查取到后，清空全部旧缓存、注销
// 自己、刷新所有窗口，让老访客回到正常网络路径。部署并稳定运行一到两周后
// 可以删除——那时旧 SW 已经不存在，删除不会再产生 HTML fallback 问题。
self.addEventListener('install', () => {
    // 旧 SW 还控制着页面时不要排队等待，直接进入 activate。
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            // 1) 接管所有客户端，保证下面的 navigate 能作用到当前页面。
            try {
                await self.clients.claim();
            } catch {
                /* 忽略：部分旧浏览器不支持 claim */
            }

            // 2) 删掉旧 SW 留下的所有 Cache Storage。
            try {
                const keys = await caches.keys();
                await Promise.all(keys.map((key) => caches.delete(key)));
            } catch {
                /* 忽略：没有 cache 权限时直接跳过 */
            }

            // 3) 注销自己：此后该 origin 不再有 SW 拦截请求。
            try {
                await self.registration.unregister();
            } catch {
                /* 忽略 */
            }

            // 4) 刷新所有已打开的窗口，让它们走网络拿到最新 HTML。
            try {
                const clientList = await self.clients.matchAll({
                    type: 'window',
                    includeUncontrolled: true,
                });
                for (const client of clientList) {
                    if ('navigate' in client && client.url) {
                        client.navigate(client.url).catch(() => {});
                    }
                }
            } catch {
                /* 忽略 */
            }
        })()
    );
});
