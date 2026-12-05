export default {
  fetch(request, env, context) {
    if (env.GRADHARBOUR_STAGE_ACCESS_REQUIRED !== 'true' || env.GRADHARBOUR_MODE !== 'pilot' || env.GRADHARBOUR_SUBMISSIONS_ENABLED !== 'false') {
      return new Response('GradHarbour Ireland test site is being configured.', {status: 503, headers: {'cache-control':'no-store','x-robots-tag':'noindex, nofollow'}});
    }
    return hostedPilot.fetch(request, env, context);
  }
};
