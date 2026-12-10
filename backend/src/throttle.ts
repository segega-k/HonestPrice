/** Rate limits (per client IP). The default applies to every route except those marked @SkipThrottle(). */
export const DEFAULT_THROTTLE = { ttl: 60_000, limit: 120 };

/** Stricter limit for expensive routes: POST /estimate (ML call) and GET /geo/search (Nominatim, 1 req/s). */
export const STRICT_THROTTLE = { default: { ttl: 60_000, limit: 30 } };

/** Higher limit for GET /geo/buildings: the map requests ~10-20 tiles per view and tiles are cached. */
export const BUILDINGS_THROTTLE = { default: { ttl: 60_000, limit: 600 } };
