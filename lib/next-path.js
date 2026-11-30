// Only paths inside the client portal can be a place to return to after signing in.
export const safeNext = (n) => (typeof n === 'string' && /^\/client-submission\/youtube\/p\/[a-zA-Z0-9-]+(\/script)?$/.test(n) ? n : null);
