import { config } from 'zod/v4/core';

// Browser CSP blocks the eval probe Zod runs when constructing the first object schema.
if ('document' in globalThis) config({ jitless: true });
