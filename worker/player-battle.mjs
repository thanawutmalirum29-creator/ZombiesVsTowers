import { DurableObject } from 'cloudflare:workers';

// The game-owned binding is the only entry point. No separate public URL,
// administration route, credential store or alternate account state exists.
export class PlayerBattleService extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.runtime = env; this.context = ctx; this.app = null; }
  async fetch(request) {
    if (!this.app) {
      this.app = import('../server/playerBattleService.js').then(({ createPlayerBattleService }) => createPlayerBattleService());
    }
    return (await this.app).fetch(request, this.runtime, this.context);
  }
}
