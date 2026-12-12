import { assertInput, compactPrepared, expandProposal, responseBinding, safeReplayFailure } from './playerReplay.js';
import { SYNTHETIC_OWNER, readBounded, encode } from './playerReplayProtocol.js';

// Pure computation only. No environment, D1, KV, durable storage, network,
// credentials, account session or committed receipt is accessible to this API.
// The same-service class does have platform env bindings; it never passes them
// here. That coding boundary is not described as a capability sandbox.
export async function handlePlayerReplay(request) {
  if (request.method !== 'POST' || request.url !== 'https://player-replay.internal/replay') return new Response(null, { status: 404 });
  let binding;
  try {
    const { value: input, digest: inputDigest } = await readBounded(request);
    assertInput(input); binding = responseBinding(input, inputDigest);
    // Lazy module initialization avoids loading the kernel in the front Worker.
    const core = await import('./battle.js');
    const context = { playerId: input.playerId, ownerSessionId: SYNTHETIC_OWNER,
      playerRevision: input.playerRevision, battleId: input.battleId, now: input.now, account: input.account };
    // Default production core entropy is crypto.getRandomValues: independent
    // combat seed, private loot draws, and persisted settlement tickets.
    const prepared = input.action === 'start' ? await core.prepareVerifiedBattle({ ...context, options: input.options,
      rewardBoost: input.rewardBoost })
      : await core.advanceVerifiedBattle({ ...input.session, ownerSessionId: SYNTHETIC_OWNER }, input.checkpoint, context);
    const proposal = compactPrepared(prepared, input);
    // Validate before emitting, then front validates again against its own D1
    // input. A malformed binding response can never become a DB proposal.
    await expandProposal(proposal, input);
    const { bytes } = await encode({ ...binding, proposal });
    return new Response(bytes, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (!binding) return new Response(null, { status: 422 });
    return Response.json({ ...binding, error: { code: safeReplayFailure(error) } }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
