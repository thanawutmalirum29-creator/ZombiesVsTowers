import { createApp } from './index.js';
import { getConfig } from './config.js';
import { errorResponse, requireValue } from './errors.js';
import { assertPlayerBattleServiceRequest } from './playerBattleDispatch.js';

// This is the same authenticated application, inside a private DO invocation
// with its own CPU budget. D1 remains the sole account/receipt authority.
// The option belongs to server construction and cannot be sent by a browser.
export function createPlayerBattleService(options = {}) {
  const observe = options.observe || (record => {
    // Fixed route/status/count/timing fields only; no account, cookie, body,
    // token, SQL text or provider data is emitted for release measurements.
    try { console.log(JSON.stringify({ kind: 'player_battle_service_v1', ...record })); }
    catch { /* Telemetry cannot change an already committed player result. */ }
  });
  const app = createApp({ ...options, observe, internalBattleService: true });
  return {
    async fetch(request, env, context = {}) {
      try {
        const config = getConfig(env, request);
        assertPlayerBattleServiceRequest(request, config);
        requireValue(config.playerBattleExecutionMode === 'durable-object', 'PLAYER_BATTLE_SERVICE_UNAVAILABLE',
          'บริการตรวจต่อสู้ยังไม่พร้อม กรุณาลองรายการเดิมภายหลัง', 503);
        return await app.fetch(request, env, context);
      } catch (error) { return errorResponse(error); }
    },
  };
}
