/*! coi-serviceworker v0.1.7 - Guido Zuidhof and contributors, licensed under MIT */
// Utökad för Talmoln: förutom COOP/COEP-headers sparar workern appens egna filer
// så att den startar utan nät (nätet först, cache som reserv). Bara en service
// worker kan styra sidan, därför ligger cachningen här och inte i en egen sw.js.
let coepCredentialless = false;
if (typeof window === 'undefined') {
    const CACHE = "talmoln-v1";
    const SHELL = [
        "./", "index.html", "style.css", "app.js", "asr-worker.js", "chunker.js", "topics.js", "pcm-worklet.js",
        "coi-serviceworker.js", "manifest.webmanifest",
        "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
        "fonts/atkinson-hyperlegible-latin-400-normal.woff2", "fonts/atkinson-hyperlegible-latin-700-normal.woff2",
    ];

    // Lägger till de headers som gör sidan cross-origin isolated.
    function withCoiHeaders(response) {
        const newHeaders = new Headers(response.headers);
        newHeaders.set("Cross-Origin-Embedder-Policy",
            coepCredentialless ? "credentialless" : "require-corp"
        );
        if (!coepCredentialless) {
            newHeaders.set("Cross-Origin-Resource-Policy", "cross-origin");
        }
        newHeaders.set("Cross-Origin-Opener-Policy", "same-origin");
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders,
        });
    }

    // Egna filer cachas; API-anrop och CDN går till andra origins och cachas aldrig.
    function cacheable(request) {
        return request.method === "GET" && new URL(request.url).origin === self.location.origin &&
            !request.headers.has("range");
    }

    self.addEventListener("install", (event) => {
        event.waitUntil(
            caches.open(CACHE)
                // cache: 'reload' förbi webbläsarens HTTP-cache, så att inte gamla filer sparas.
                .then((cache) => Promise.all(SHELL.map((url) =>
                    fetch(new Request(url, { cache: "reload" }))
                        .then((res) => res.ok && cache.put(url, withCoiHeaders(res))))))
                .catch(() => {})
                .then(() => self.skipWaiting())
        );
    });
    self.addEventListener("activate", (event) => event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k.startsWith("talmoln-") && k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    ));

    self.addEventListener("message", (ev) => {
        if (!ev.data) {
            return;
        } else if (ev.data.type === "deregister") {
            self.registration
                .unregister()
                .then(() => {
                    return self.clients.matchAll();
                })
                .then(clients => {
                    clients.forEach((client) => client.navigate(client.url));
                });
        } else if (ev.data.type === "coepCredentialless") {
            coepCredentialless = ev.data.value;
        }
    });

    self.addEventListener("fetch", function (event) {
        const r = event.request;
        if (r.cache === "only-if-cached" && r.mode !== "same-origin") {
            return;
        }

        const request = (coepCredentialless && r.mode === "no-cors")
            ? new Request(r, {
                credentials: "omit",
            })
            : r;
        const useCache = cacheable(r);
        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (response.status === 0) {
                        return response;
                    }

                    const result = withCoiHeaders(response);
                    if (useCache && response.status === 200) {
                        const copy = result.clone();
                        caches.open(CACHE).then((cache) => cache.put(r, copy));
                    }
                    return result;
                })
                .catch(async (e) => {
                    // Utan nät: svara ur cachen, och med startsidan för navigeringar.
                    const hit = useCache && (await caches.match(r, { ignoreSearch: true }) ||
                        (r.mode === "navigate" && await caches.match("./")));
                    if (hit) return hit;
                    console.error(e);
                    return Response.error();
                })
        );
    });

} else {
    (() => {
        // You can customize the behavior of this script through a global `coi` variable.
        const coi = {
            shouldRegister: () => true,
            shouldDeregister: () => false,
            coepCredentialless: () => !(window.chrome || window.netscape),
            doReload: () => window.location.reload(),
            quiet: false,
            ...window.coi
        };

        const n = navigator;

        if (n.serviceWorker && n.serviceWorker.controller) {
            n.serviceWorker.controller.postMessage({
                type: "coepCredentialless",
                value: coi.coepCredentialless(),
            });

            if (coi.shouldDeregister()) {
                n.serviceWorker.controller.postMessage({ type: "deregister" });
            }
        }

        // If we're already coi: do nothing. Perhaps it's due to this script doing its job, or COOP/COEP are
        // already set from the origin server. Also if the browser has no notion of crossOriginIsolated, just give up here.
        if (window.crossOriginIsolated !== false || !coi.shouldRegister()) return;

        if (!window.isSecureContext) {
            !coi.quiet && console.log("COOP/COEP Service Worker not registered, a secure context is required.");
            return;
        }

        // In some environments (e.g. Chrome incognito mode) this won't be available
        if (n.serviceWorker) {
            n.serviceWorker.register(window.document.currentScript.src).then(
                (registration) => {
                    !coi.quiet && console.log("COOP/COEP Service Worker registered", registration.scope);

                    registration.addEventListener("updatefound", () => {
                        !coi.quiet && console.log("Reloading page to make use of updated COOP/COEP Service Worker.");
                        coi.doReload();
                    });

                    // If the registration is active, but it's not controlling the page
                    if (registration.active && !n.serviceWorker.controller) {
                        !coi.quiet && console.log("Reloading page to make use of COOP/COEP Service Worker.");
                        coi.doReload();
                    }
                },
                (err) => {
                    !coi.quiet && console.error("COOP/COEP Service Worker failed to register:", err);
                }
            );
        }
    })();
}
