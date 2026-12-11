import { DurableObject } from 'cloudflare:workers';
// Exported only by the staging entry point. No HTTP endpoint or public token
// can invoke this class; the authenticated front owns the private binding.
export class PlayerReplayHelper extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.staging = env.ENVIRONMENT === 'staging'; }
  async fetch(request) {
    if (!this.staging) return new Response(null, { status: 503 });
    const { handlePlayerReplay } = await import('../server/playerReplayHelper.js');
    return handlePlayerReplay(request);
  }
}
