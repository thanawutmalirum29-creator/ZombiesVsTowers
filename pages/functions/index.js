import { serveGamePage } from '../../server/festivalPage.js';

export function onRequest({ request, env }) {
  return serveGamePage(request, env.ASSETS);
}
