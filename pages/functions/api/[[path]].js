// Pages Git integration builds from /pages. CLI deploys from the repository
// root use the identical gateway; neither entry has a direct database binding.
export { onRequest } from '../../../functions/api/[[path]].js';
