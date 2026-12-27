/** The project's own Umami server: the one outside origin a page may talk to. */
const SERVER = 'https://umami.178-104-81-27.sslip.io';
const WEBSITE_ID = '14369a2a-7ffa-4127-88db-0bc430503fee';

/** What a counted page loads. docs/web/analytics.js decides what leaves the browser. */
export const ANALYTICS_TAG = `<script src="/analytics.js" defer data-server="${SERVER}" data-website="${WEBSITE_ID}"></script>`;

/** A counted page may also run the server's script and send to it. Nothing else is widened. */
export function contentSecurityPolicy(counted: boolean): string {
    const own = counted ? `'self' ${SERVER}` : "'self'";
    return `default-src 'none'; script-src ${own}; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src ${own}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'`;
}
