/**
 * A timed refresh that costs one request. `router.refresh()` also throws away Next's prefetch cache, so every visible
 * link is fetched again (90 to 180 requests a minute on an idle page). A server action that calls `refresh()` from
 * next/cache re-renders the page and leaves prefetched links alone.
 */
const GIVE_UP_MS = 20_000;

export function createQuietRefresh(action: () => Promise<unknown>, fallback: () => void): () => void {
  let running = false;
  let again = false;
  const run = () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      running = false;
      if (again) {
        again = false;
        run();
      }
    };
    // An action cut off by a navigation never settles.
    const timer = setTimeout(finish, GIVE_UP_MS);
    action().then(finish, (error: unknown) => {
      // fetch rejects with TypeError when the network is down: wait for the next tick. Anything else (the site was
      // updated, the sign-in ran out) is for the router to sort out, as before.
      if (!(error instanceof TypeError)) fallback();
      finish();
    });
  };
  return run;
}
