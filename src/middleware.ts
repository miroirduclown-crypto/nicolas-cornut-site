import type { MiddlewareHandler } from 'astro';
import { verifyAccessJwt } from './lib/access';

// Politique de sécurité du contenu (CSP) — autorise uniquement les sources légitimes
const CSP = [
  "default-src 'self'",
  // Scripts : le site a des scripts inline (header, formulaire) → 'unsafe-inline' nécessaire
  "script-src 'self' 'unsafe-inline'",
  // Styles inline + Google Fonts
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  // Images : self + data URIs + images distantes (logos, pochettes podcast)
  "img-src 'self' data: https:",
  // iFrames autorisées : lecteur Spotify + formulaire Brevo
  "frame-src https://open.spotify.com https://9b68bf88.sibforms.com",
  // Requêtes sortantes : self (endpoints) + Brevo (au cas où)
  "connect-src 'self' https://api.brevo.com",
  // Empêche l'intégration du site dans une iframe tierce (anti-clickjacking)
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self' https://9b68bf88.sibforms.com https://forms.gle",
].join('; ');

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

const CANONICAL_ORIGIN = 'https://www.nicolas-cornut.com';

// Back office : protégé par Cloudflare Access + vérification du jeton ici
function isProtected(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return p === '/admin' || p.startsWith('/admin/') || p.startsWith('/api/');
}

function withSecurityHeaders(response: Response): Response {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!response.headers.has(k)) response.headers.set(k, v);
  }
  return response;
}

export const onRequest: MiddlewareHandler = async (ctx, next) => {
  const { url, request } = ctx;

  // L'adresse technique *.workers.dev contourne Cloudflare Access → renvoi vers le vrai domaine
  if (url.hostname.endsWith('.workers.dev')) {
    return withSecurityHeaders(new Response(null, { status: 301, headers: { Location: CANONICAL_ORIGIN + url.pathname + url.search } }));
  }

  const protectedPath = isProtected(url.pathname);
  if (protectedPath && !import.meta.env.DEV && !(await verifyAccessJwt(request))) {
    return withSecurityHeaders(new Response('Accès refusé.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
  }

  const response = await next();
  if (protectedPath) {
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return withSecurityHeaders(response);
};
