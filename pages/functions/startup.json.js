import { serveStartupMetadata } from '../../server/festivalPage.js';
export function onRequest({ request }) { return serveStartupMetadata(request); }
