// Only paths inside the client portal can be a place to return to after signing in.
export const safeNext = (n) => (typeof n === 'string' && /^\/client-submission\/youtube\/p\/[a-zA-Z0-9-]+(\/script)?$/.test(n) ? n : null);

// After an admin signs in, they may return only to the Claude connector's approval page.
export const safeAdminNext = (n) => (typeof n === 'string' && /^\/oauth\/authorize\?[^\s<>"]*$/.test(n) && !n.includes('//') ? n : null);
