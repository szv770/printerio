// Same as the "alias" in wrangler.jsonc, for node --test.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@printio/shared") return { url: new URL("../src/shared-bridge.ts", import.meta.url).href, shortCircuit: true };
    return next(specifier, context);
  },
});
