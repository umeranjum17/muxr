// Counts visits with the project's own Umami server: page views, referrer, UTM
// tags and the install, download and GitHub buttons. No URL fragment and no
// query except utm_* ever leaves the browser. Pages that carry secrets (/pair)
// do not load this file.
(() => {
    const { server, website } = document.currentScript.dataset;
    // Only the public site is counted, so lab and test runs add nothing.
    if (!['trymuxr.com', 'www.trymuxr.com'].includes(location.hostname)) return;

    const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
    window.muxrBeforeSend = (type, payload) => {
        const url = new URL(payload.url, location.origin);
        url.search = new URLSearchParams([...url.searchParams].filter(([name]) => UTM.includes(name)));
        url.hash = '';
        return { ...payload, url: url.href, referrer: (payload.referrer ?? '').split(/[?#]/)[0] };
    };

    // Added from here, so the server's script never runs without the filter above.
    const tracker = document.createElement('script');
    tracker.src = `${server}/script.js`;
    tracker.dataset.websiteId = website;
    tracker.dataset.beforeSend = 'muxrBeforeSend';
    document.head.append(tracker);

    // The names are the muxr web event plan's; its goals match these strings only.
    const button = (link) => {
        if (link.host === 'github.com' && /^\/umeranjum17\/muxr(\/|$)/.test(link.pathname)) return 'github_clicked';
        if (link.host === 'testflight.apple.com') return 'ios_testflight';
        if (link.host !== location.host) return undefined;
        if (link.hash === '#install') return 'install_clicked';
        if (link.pathname === '/downloads') return 'downloads_opened';
        return /^\/downloads\/[a-z]+\/android$/.test(link.pathname) ? 'android_apk' : undefined;
    };
    // The click is only observed: the link works the same if the server is down.
    const count = (event) => {
        const link = event.target.closest?.('a[href]');
        const name = link && button(link);
        if (name) window.umami?.track(name, { to: link.host + link.pathname });
    };
    addEventListener('click', count, true);
    addEventListener('auxclick', (event) => { if (event.button === 1) count(event); }, true);
})();
