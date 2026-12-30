// Scrape Studio inside GradHarbour: the place where it will run (docs/SCRAPE-STUDIO.md). Reading long lists of jobs takes more processor time than a
// Worker gets on the Free plan, so the reading runs in one Durable Object: Cloudflare gives each of its steps 30 seconds. This version does nothing yet.
// It goes live first and alone, because a Worker cannot be rolled back to a version from before a new class (docs/RELEASE.md).
class ScrapeStudio {
  constructor(state, env) {
    this.store = state.storage;
    this.env = env;
  }

  async fetch() {
    return new Response(null, { status: 204 });
  }

  async alarm() { /* nothing to do yet */ }
}
