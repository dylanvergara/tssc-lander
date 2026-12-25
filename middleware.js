import { NextResponse } from 'next/server';
import { WEBINARS, getCurrentWebinar, registerPath } from './lib/webinar';

// Past and unknown webinar slugs are not pages. When a live training is set,
// send both the register and confirmation URLs to the current register page so
// old email and social links still land on it. When no webinar is active,
// those URLs 404. Live slugs are served as usual.
export function middleware(request) {
  const { pathname } = request.nextUrl;
  const match = pathname.match(/^\/webinar\/(?:register|confirmation)\/([^/]+)\/?$/);
  if (!match) return NextResponse.next();

  const slug = decodeURIComponent(match[1]);
  if (WEBINARS[slug]) return NextResponse.next();

  if (!getCurrentWebinar()) {
    return new NextResponse('Not found', { status: 404 });
  }

  const url = request.nextUrl.clone();
  url.pathname = registerPath();
  return NextResponse.redirect(url, 307);
}

export const config = {
  // :path* is the matcher form Next compiles into a real path segment.
  // A bare :slug is swallowed by the optional data-route suffix and never matches.
  matcher: ['/webinar/register/:path*', '/webinar/confirmation/:path*'],
};
